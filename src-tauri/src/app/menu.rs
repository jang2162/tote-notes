//! The menu bar, and the pop-up menus the page asks for (a tab's, a memo row's, the memo list's
//! sort). Edit uses the system items for the clipboard — in a
//! WKWebView copy and paste only work through them — but its own for undo and redo: the system's
//! steps through WebKit's undo stack, which never holds the editor's own changes. Tab actions go
//! to the frontend of the focused window as `tote://menu`.

use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Mutex, MutexGuard};
use std::thread::ThreadId;

use serde::Deserialize;
use tauri::menu::{
    CheckMenuItem, CheckMenuItemBuilder, IsMenuItem, Menu, MenuBuilder, MenuEvent, MenuId,
    MenuItem, MenuItemBuilder, PredefinedMenuItem, Submenu, SubmenuBuilder,
};
use tauri::{AppHandle, Emitter, EventTarget, LogicalPosition, Manager, WebviewWindow, Wry};
use tauri_plugin_dialog::DialogExt;

use super::flush::FlushGoal;
use super::windows::{cascade, frame_of, monitor_rects, WindowPlan};
use super::{lifecycle, lock, update, windows, AppCore};

use crate::appdata::Settings;
use crate::cli::front::app_bundle;
use crate::cli::install::{install, status, CliStatus, Installed};
use crate::shortcuts::{
    self, Command, COMMANDS, QUIT_ACCELERATOR, REDO_ACCELERATOR, SETTINGS_ACCELERATOR,
    UNDO_ACCELERATOR,
};

/// What the ids of a pop-up menu's items start with: their events answer `show_popup_menu`
/// and never act as the menu bar's items of the same name.
const POPUP_MENU: &str = "popup-menu:";

fn item(
    app: &AppHandle,
    id: &str,
    text: &str,
    accelerator: Option<&str>,
) -> tauri::Result<MenuItem<Wry>> {
    let builder = MenuItemBuilder::with_id(id, text);
    match accelerator {
        Some(accelerator) => builder.accelerator(accelerator),
        None => builder,
    }
    .build(app)
}

/// The commands whose menu items are check items, ticked by a setting (`checks`).
const CHECK_ITEMS: &[&str] = &["toggle-wrap"];

/// Whether each check item is ticked under `settings`.
fn checks(settings: &Settings) -> Vec<(&'static str, bool)> {
    vec![("toggle-wrap", settings.editor.wrap)]
}

/// A plain item, or a check item for a command of `CHECK_ITEMS`.
fn command_item(
    app: &AppHandle,
    id: &str,
    text: &str,
    accelerator: Option<&str>,
) -> tauri::Result<MenuEntryItem> {
    if !CHECK_ITEMS.contains(&id) {
        return item(app, id, text, accelerator).map(MenuEntryItem::Plain);
    }
    let builder = CheckMenuItemBuilder::with_id(id, text);
    match accelerator {
        Some(accelerator) => builder.accelerator(accelerator),
        None => builder,
    }
    .build(app)
    .map(MenuEntryItem::Check)
}

/// An entry of a submenu.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Slot {
    /// An app command, by its id in `shortcuts::COMMANDS`: its name and shortcut come from there.
    Command(&'static str),
    /// An item with a name and a shortcut of its own that no setting changes: 설정…, tote 종료,
    /// 실행 취소, 다시 실행.
    Fixed {
        id: &'static str,
        text: &'static str,
        accelerator: &'static str,
    },
    Separator,
    About,
    Services,
    Hide,
    HideOthers,
    ShowAll,
    Cut,
    Copy,
    Paste,
    SelectAll,
    Fullscreen,
    Minimize,
    Maximize,
    BringAllToFront,
}

/// The id of 설정…, whose shortcut is fixed.
const SETTINGS: &str = "settings";

/// The id of Tote Notes 종료, whose shortcut is fixed.
const QUIT: &str = "quit";

const SETTINGS_ITEM: Slot = Slot::Fixed {
    id: SETTINGS,
    text: "설정…",
    accelerator: SETTINGS_ACCELERATOR,
};

const QUIT_ITEM: Slot = Slot::Fixed {
    id: QUIT,
    text: "Tote Notes 종료",
    accelerator: QUIT_ACCELERATOR,
};

/// The ids of 실행 취소 and 다시 실행: the page of the focused window steps the history of what has
/// the keys (src/editor/history-menu.ts).
const UNDO: &str = "undo";
const REDO: &str = "redo";

const UNDO_ITEM: Slot = Slot::Fixed {
    id: UNDO,
    text: "실행 취소",
    accelerator: UNDO_ACCELERATOR,
};

const REDO_ITEM: Slot = Slot::Fixed {
    id: REDO,
    text: "다시 실행",
    accelerator: REDO_ACCELERATOR,
};

/// The menu bar: each submenu's title and entries, the commands in `shortcuts::COMMANDS` order.
const MENUS: &[(&str, &[Slot])] = &[
    (
        "Tote Notes",
        &[
            Slot::About,
            Slot::Command("check-updates"),
            Slot::Separator,
            SETTINGS_ITEM,
            Slot::Separator,
            Slot::Command("install-cli"),
            Slot::Separator,
            Slot::Services,
            Slot::Separator,
            Slot::Hide,
            Slot::HideOthers,
            Slot::ShowAll,
            Slot::Separator,
            // Not the system Quit item: that one terminates at once, without writing pending edits.
            QUIT_ITEM,
        ],
    ),
    (
        "파일",
        &[
            Slot::Command("new-memo"),
            Slot::Command("new-window"),
            Slot::Command("open-file"),
            Slot::Command("quick-open"),
            Slot::Separator,
            Slot::Command("save"),
            Slot::Command("import"),
            Slot::Command("rename"),
            Slot::Separator,
            Slot::Command("versions"),
            Slot::Command("reveal-backups"),
            Slot::Separator,
            Slot::Command("close-tab"),
            Slot::Command("close-window"),
            Slot::Separator,
            Slot::Command("open-workspace"),
            Slot::Command("new-workspace"),
        ],
    ),
    (
        "편집",
        &[
            UNDO_ITEM,
            REDO_ITEM,
            Slot::Separator,
            Slot::Cut,
            Slot::Copy,
            Slot::Paste,
            Slot::SelectAll,
            Slot::Separator,
            Slot::Command("find"),
            Slot::Command("replace"),
        ],
    ),
    (
        "보기",
        &[
            Slot::Command("toggle-sidebar"),
            Slot::Separator,
            Slot::Command("search-workspace"),
            Slot::Separator,
            Slot::Command("split-pane"),
            Slot::Command("split-pane-down"),
            Slot::Command("focus-pane-left"),
            Slot::Command("focus-pane-right"),
            Slot::Command("focus-pane-up"),
            Slot::Command("focus-pane-down"),
            Slot::Separator,
            Slot::Command("next-tab"),
            Slot::Command("prev-tab"),
            Slot::Separator,
            Slot::Command("toggle-preview"),
            Slot::Command("toggle-wrap"),
            Slot::Separator,
            Slot::Fullscreen,
        ],
    ),
    (
        "윈도우",
        &[
            Slot::Minimize,
            Slot::Maximize,
            Slot::Separator,
            Slot::Command("move-tab-to-new-window"),
            Slot::Separator,
            Slot::BringAllToFront,
        ],
    ),
];

/// The id of the item `slot` makes whose shortcut `MenuShortcuts` keeps: every command, and the
/// fixed items.
fn shortcut_item(slot: &Slot) -> Option<&'static str> {
    match slot {
        Slot::Command(id) => Some(id),
        Slot::Fixed { id, .. } => Some(id),
        _ => None,
    }
}

/// The fixed items' ids and shortcuts, in menu order.
fn fixed_items() -> Vec<(&'static str, &'static str)> {
    MENUS
        .iter()
        .flat_map(|(_, slots)| slots.iter())
        .filter_map(|slot| match slot {
            Slot::Fixed {
                id, accelerator, ..
            } => Some((*id, *accelerator)),
            _ => None,
        })
        .collect()
}

/// The name of the item `slot` makes, for a slot `shortcut_item` names: a command's from
/// `shortcuts::COMMANDS`, a fixed item's own. A name it cannot find is a mistake in `MENUS`, as
/// in `build`, and panics.
fn shortcut_label(slot: &Slot) -> &'static str {
    match slot {
        Slot::Command(id) => {
            COMMANDS
                .iter()
                .find(|command| command.id == *id)
                .unwrap_or_else(|| panic!("MENUS names only commands of shortcuts::COMMANDS: {id}"))
                .label
        }
        Slot::Fixed { text, .. } => text,
        _ => unreachable!("only an item with a shortcut is named here"),
    }
}

/// An item whose shortcut `MenuShortcuts` keeps: its id, its name, and the title of the submenu it
/// is in.
struct ShortcutItem {
    id: &'static str,
    label: &'static str,
    menu: &'static str,
}

/// Every item whose shortcut `MenuShortcuts` keeps, in menu order: what `build` makes and the tests
/// stand in for.
fn shortcut_items() -> Vec<ShortcutItem> {
    MENUS
        .iter()
        .flat_map(|(menu, slots)| slots.iter().map(move |slot| (*menu, slot)))
        .filter_map(|(menu, slot)| {
            Some(ShortcutItem {
                id: shortcut_item(slot)?,
                label: shortcut_label(slot),
                menu,
            })
        })
        .collect()
}

/// Builds the menu bar with the default shortcuts and manages its items as `MenuShortcuts`. The
/// settings are not loaded yet: setup applies the saved shortcuts (src/lib.rs).
pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let keys = accelerators_while(false, &shortcuts::effective(&BTreeMap::new()));
    let items = shortcut_items()
        .into_iter()
        .map(|ShortcutItem { id, label, menu }| {
            let (_, keys) = keys
                .iter()
                .find(|(item, _)| *item == id)
                .expect("MENUS names only commands of shortcuts::COMMANDS, and the fixed items");
            let made = command_item(app, id, label, keys.as_deref())?;
            Ok((id, MenuEntry { menu, item: made }))
        })
        .collect::<tauri::Result<Vec<_>>>()?;
    let mut bar = MenuBuilder::new(app);
    for (title, slots) in MENUS {
        let mut menu = SubmenuBuilder::new(app, *title);
        for slot in *slots {
            if let Some(id) = shortcut_item(slot) {
                let (_, made) = items.iter().find(|(item, _)| *item == id).unwrap();
                menu = menu.item(made.item.as_item());
                continue;
            }
            // The system items' names are muda's, in English, unless given here. The ones macOS adds
            // by itself follow Info.plist.
            menu = match slot {
                Slot::Command(_) | Slot::Fixed { .. } => unreachable!("an item with a shortcut"),
                Slot::Separator => menu.separator(),
                Slot::About => menu.about_with_text("Tote Notes 정보", None),
                Slot::Services => menu.services_with_text("서비스"),
                Slot::Hide => menu.hide_with_text("Tote Notes 가리기"),
                Slot::HideOthers => menu.hide_others_with_text("기타 가리기"),
                Slot::ShowAll => menu.show_all_with_text("모두 보기"),
                Slot::Cut => menu.cut_with_text("잘라내기"),
                Slot::Copy => menu.copy_with_text("복사"),
                Slot::Paste => menu.paste_with_text("붙여넣기"),
                Slot::SelectAll => menu.select_all_with_text("모두 선택"),
                Slot::Fullscreen => menu.fullscreen_with_text("전체 화면 전환"),
                Slot::Minimize => menu.minimize_with_text("최소화"),
                Slot::Maximize => menu.maximize_with_text("확대/축소"),
                Slot::BringAllToFront => menu.bring_all_to_front_with_text("모두 앞으로 가져오기"),
            };
        }
        bar = bar.item(&menu.build()?);
    }
    app.manage(MenuShortcuts::new(items));
    bar.build()
}

/// A menu item's shortcut: a `MenuEntry`, or a recorder in the tests.
pub trait AcceleratorSlot {
    /// Puts `accelerator` on the item. `put` hands it only a string that parses.
    fn set(&self, accelerator: &str);
    /// Takes the item's shortcut off.
    fn clear(&self);
}

/// Gives `slot` shortcut `accelerator`, or none. Tauri turns a string that does not parse into no
/// shortcut, which muda then never takes off (src/app/key_equivalents.rs): such a string is cleared
/// here instead, so the item never keeps the key it had before.
fn put(slot: &impl AcceleratorSlot, accelerator: Option<&str>) {
    match accelerator {
        Some(keys) if keys.parse::<muda::accelerator::Accelerator>().is_ok() => slot.set(keys),
        Some(keys) => {
            eprintln!("tote: menu shortcut {keys:?} does not parse; the item gets none");
            slot.clear();
        }
        None => slot.clear(),
    }
}

/// A menu bar item with a shortcut, and the title of the submenu it is in: how
/// `key_equivalents::clear` finds it.
pub(crate) struct MenuEntry {
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    menu: &'static str,
    item: MenuEntryItem,
}

/// The item of a `MenuEntry`.
pub(crate) enum MenuEntryItem {
    Plain(MenuItem<Wry>),
    Check(CheckMenuItem<Wry>),
}

impl MenuEntryItem {
    fn as_item(&self) -> &dyn IsMenuItem<Wry> {
        match self {
            MenuEntryItem::Plain(item) => item,
            MenuEntryItem::Check(item) => item,
        }
    }

    fn id(&self) -> &MenuId {
        match self {
            MenuEntryItem::Plain(item) => item.id(),
            MenuEntryItem::Check(item) => item.id(),
        }
    }

    fn set_accelerator(&self, accelerator: Option<&str>) -> tauri::Result<()> {
        match self {
            MenuEntryItem::Plain(item) => item.set_accelerator(accelerator),
            MenuEntryItem::Check(item) => item.set_accelerator(accelerator),
        }
    }

    #[cfg(target_os = "macos")]
    fn text(&self) -> tauri::Result<String> {
        match self {
            MenuEntryItem::Plain(item) => item.text(),
            MenuEntryItem::Check(item) => item.text(),
        }
    }
}

impl AcceleratorSlot for MenuEntry {
    fn set(&self, accelerator: &str) {
        if let Err(err) = self.item.set_accelerator(Some(accelerator)) {
            eprintln!("tote: menu item {}: {err}", self.item.id().0);
        }
    }

    fn clear(&self) {
        // Keeps muda's own record of the shortcut in step; on macOS it leaves the key on the item.
        if let Err(err) = self.item.set_accelerator(None::<&str>) {
            eprintln!("tote: menu item {}: {err}", self.item.id().0);
        }
        #[cfg(target_os = "macos")]
        {
            let cleared = objc2::MainThreadMarker::new().is_some_and(|mtm| {
                self.item
                    .text()
                    .is_ok_and(|text| super::key_equivalents::clear(mtm, self.menu, &text))
            });
            if !cleared {
                eprintln!(
                    "tote: menu item {} in {}: shortcut not taken off",
                    self.item.id().0,
                    self.menu
                );
            }
        }
    }
}

/// The menu items with a shortcut: every app command and the fixed items. Their shortcuts follow
/// the saved settings, and come off while a window records a shortcut so the keys reach the
/// recorder instead of running a command (spec 「녹음 중에 명령이 실행되지 않게」).
///
/// Use it on the main thread only, where `build` made it: in setup, a window or page-load event,
/// or a closure handed over with `change_shortcuts` (a command or another thread). It sets the
/// items while holding its lock, and an item's setter waits for the main thread: called from
/// elsewhere it would wait for the main thread while the main thread waits for the lock. Debug
/// builds check the thread.
pub(crate) struct MenuShortcuts<I = MenuEntry> {
    state: Mutex<ShortcutState<I>>,
    thread: ThreadId,
}

struct ShortcutState<I> {
    items: Vec<(&'static str, I)>,
    /// The commands' shortcuts as last applied, to put back on resume.
    table: Vec<(&'static Command, Option<String>)>,
    /// The window recording a shortcut, while the shortcuts are off.
    suspended_by: Option<String>,
}

impl<I: AcceleratorSlot> MenuShortcuts<I> {
    /// `items` as `build` made them, with the default shortcuts.
    pub(crate) fn new(items: Vec<(&'static str, I)>) -> Self {
        Self {
            state: Mutex::new(ShortcutState {
                items,
                table: shortcuts::effective(&BTreeMap::new()),
                suspended_by: None,
            }),
            thread: std::thread::current().id(),
        }
    }

    fn state(&self) -> MutexGuard<'_, ShortcutState<I>> {
        debug_assert_eq!(
            std::thread::current().id(),
            self.thread,
            "MenuShortcuts used off the main thread"
        );
        lock(&self.state)
    }

    /// The commands' shortcuts are now `effective`. While they are off only the table changes;
    /// they come back with it.
    pub(crate) fn apply(&self, effective: &[(&'static Command, Option<String>)]) {
        let mut state = self.state();
        state.table = effective.to_vec();
        if state.suspended_by.is_none() {
            state.put();
        }
    }

    /// Window `label` records a shortcut: every item's comes off.
    pub(crate) fn suspend(&self, label: &str) {
        let mut state = self.state();
        state.suspended_by = Some(label.to_string());
        state.put();
    }

    /// Puts the shortcuts back, whichever window took them off. For the tests and a way out: the
    /// app puts them back with `resume_if`, by the window that took them off.
    #[cfg_attr(not(test), allow(dead_code))] // Nothing in the app needs it yet.
    pub(crate) fn resume(&self) {
        let mut state = self.state();
        if state.suspended_by.take().is_some() {
            state.put();
        }
    }

    /// Puts the shortcuts back if window `label` took them off: another window losing focus or
    /// closing leaves the recording window's alone.
    pub(crate) fn resume_if(&self, label: &str) {
        let mut state = self.state();
        if state.suspended_by.as_deref() == Some(label) {
            state.suspended_by = None;
            state.put();
        }
    }
}

impl<I: AcceleratorSlot> ShortcutState<I> {
    fn put(&self) {
        for (id, keys) in accelerators_while(self.suspended_by.is_some(), &self.table) {
            if let Some((_, item)) = self.items.iter().find(|(item, _)| *item == id) {
                put(item, keys.as_deref());
            }
        }
    }
}

/// The shortcut each item gets: its command's in `effective`, and the fixed items' own; none at all
/// while suspended.
fn accelerators_while(
    suspended: bool,
    effective: &[(&'static Command, Option<String>)],
) -> Vec<(&'static str, Option<String>)> {
    effective
        .iter()
        .map(|(command, keys)| (command.id, keys.clone()))
        .chain(
            fixed_items()
                .into_iter()
                .map(|(id, accelerator)| (id, Some(accelerator.to_string()))),
        )
        .map(|(id, keys)| (id, keys.filter(|_| !suspended)))
        .collect()
}

/// Runs `change` on the main thread, where `MenuShortcuts` has to be used. On the main thread it
/// runs at once.
pub(crate) fn change_shortcuts(
    app: &AppHandle,
    change: impl FnOnce(&MenuShortcuts) + Send + 'static,
) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(shortcuts) = handle.try_state::<MenuShortcuts>() {
            change(&shortcuts);
        }
    });
}

/// Puts the saved shortcuts on the menu. Reads the settings when it runs on the main thread, so of
/// two saves close together the one that runs last puts the newest map.
pub(crate) fn follow_settings(app: &AppHandle) {
    let handle = app.clone();
    change_shortcuts(app, move |menu| {
        let saved = handle.state::<AppCore>().settings().shortcuts;
        menu.apply(&shortcuts::effective(&saved));
    });
}

impl MenuShortcuts {
    /// Ticks check item `id`, or not.
    fn check(&self, id: &str, on: bool) {
        let state = self.state();
        if let Some((
            _,
            MenuEntry {
                item: MenuEntryItem::Check(item),
                ..
            },
        )) = state.items.iter().find(|(item, _)| *item == id)
        {
            if let Err(err) = item.set_checked(on) {
                eprintln!("tote: menu item {id}: {err}");
            }
        }
    }
}

/// Ticks the check items as the saved settings have them. macOS ticks or unticks an item as it is
/// picked, before the page has changed the setting (or when no page will): picking one puts its
/// tick back first, and the setting's change moves it.
pub(crate) fn follow_checks(app: &AppHandle) {
    let handle = app.clone();
    change_shortcuts(app, move |menu| {
        for (id, on) in checks(&handle.state::<AppCore>().settings()) {
            menu.check(id, on);
        }
    });
}

/// Where a menu event goes.
#[derive(Debug, PartialEq)]
enum Route<'a> {
    /// An item of a pop-up menu, by the id `show_popup_menu` was given.
    PopupMenu(&'a str),
    /// An item of the menu bar.
    App(&'a str),
}

fn route(id: &str) -> Route<'_> {
    match id.strip_prefix(POPUP_MENU) {
        Some(item) => Route::PopupMenu(item),
        None => Route::App(id),
    }
}

pub fn on_event(app: &AppHandle, event: MenuEvent) {
    if let Some(item) = super::tray::item_of(event.id().as_ref()) {
        return super::tray::on_menu(app, item);
    }
    match route(event.id().as_ref()) {
        Route::PopupMenu(item) => app.state::<PopupMenu>().record(item),
        Route::App(id) => run(app, id, target_window(app)),
    }
}

/// App command `id` run as if its menu item were picked with `window` in front: the editor hands
/// over a key the menu has too (`run_menu_command`), so the menu wins as the settings screen
/// warns. False for an id that is not an app command, which runs nothing.
pub fn run_command(app: &AppHandle, id: &str, window: WebviewWindow) -> bool {
    let Some(command) = app_command(id) else {
        return false;
    };
    run(app, command.id, Some(window));
    true
}

/// The app command `id` names: none for 설정…, tote 종료, a tab menu's items, or anything else.
fn app_command(id: &str) -> Option<&'static Command> {
    COMMANDS.iter().find(|command| command.id == id)
}

/// What menu bar item `id` does, in `window` (the focused one, or the last one used).
fn run(app: &AppHandle, id: &str, window: Option<WebviewWindow>) {
    if CHECK_ITEMS.contains(&id) {
        follow_checks(app);
    }
    match id {
        "quit" => lifecycle::begin(app, FlushGoal::Quit),
        "install-cli" => install_cli(app),
        "check-updates" => update::check_now(app, window.map(|w| w.label().to_string())),
        "new-window" => new_window(app, window),
        "close-window" => {
            if let Some(window) = window {
                let _ = window.close();
            }
        }
        UNDO | REDO => history(app, id),
        id => match window {
            Some(window) => {
                let _ = app.emit_to(
                    EventTarget::webview_window(window.label()),
                    "tote://menu",
                    id,
                );
            }
            // No window to act in: open one rather than drop the action silently.
            None => windows::open_latest(app),
        },
    }
}

/// 실행 취소, 다시 실행: the focused window's page steps a history. With no tote window in front
/// (a dialog's own window has the keys) the key window gets the system action, as the system item
/// gave it.
fn history(app: &AppHandle, id: &str) {
    let focused = app
        .webview_windows()
        .into_values()
        .find(|window| window.is_focused().unwrap_or(false));
    match focused {
        Some(window) => {
            let _ = app.emit_to(
                EventTarget::webview_window(window.label()),
                "tote://menu",
                id,
            );
        }
        None => system_history(id),
    }
}

#[cfg(target_os = "macos")]
fn system_history(id: &str) {
    let Some(mtm) = objc2::MainThreadMarker::new() else {
        return;
    };
    let action = if id == UNDO {
        objc2::sel!(undo:)
    } else {
        objc2::sel!(redo:)
    };
    // SAFETY: `undo:` and `redo:` take the sender, which may be nil, and return nothing.
    unsafe {
        objc2_app_kit::NSApplication::sharedApplication(mtm).sendAction_to_from(action, None, None)
    };
}

#[cfg(not(target_os = "macos"))]
fn system_history(_id: &str) {}

/// ⌥⌘N: another window on the workspace of the window it is pressed in, empty, a little off it.
fn new_window(app: &AppHandle, window: Option<WebviewWindow>) {
    let Some(window) = window else {
        return windows::open_latest(app);
    };
    let Some(path) = app.state::<AppCore>().path_of(window.label()) else {
        return;
    };
    let near = frame_of(&window).map(|f| cascade(f, &monitor_rects(app)));
    if let Err(err) = windows::open_window(app, &path, WindowPlan::Fresh { near }) {
        eprintln!("tote: {}: {}", path.display(), err.message);
    }
}

/// An item of a pop-up menu (`show_popup_menu`). With `checked` it is a check item, ticked or
/// not; without, a plain one, with `accelerator` beside its name when there is one. With
/// `separator` it is a dividing line, and `id` and `text` are not looked at. With `items` it is a
/// submenu named `text`, whose items answer with their own ids.
#[derive(Debug, Deserialize)]
pub struct PopupMenuItem {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub accelerator: Option<String>,
    #[serde(default)]
    pub checked: Option<bool>,
    #[serde(default)]
    pub separator: bool,
    #[serde(default)]
    pub items: Option<Vec<PopupMenuItem>>,
}

/// A point in the window, in logical pixels from its top left corner (the page's CSS pixels: the
/// page fills the window, title bar too): where a pop-up menu opened from the keys shows.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct MenuPoint {
    pub x: f64,
    pub y: f64,
}

impl MenuPoint {
    fn position(self) -> LogicalPosition<f64> {
        LogicalPosition::new(self.x, self.y)
    }
}

/// `text` as a menu item shows it: muda reads a lone `&` as a mnemonic mark and drops it on every
/// platform (`strip_mnemonic`), so a workspace named `R&D` showed as `RD`. `&&` shows one `&`.
fn menu_text(text: &str) -> String {
    text.replace('&', "&&")
}

/// The item picked in the pop-up menu on show. One at a time: macOS shows one context menu at once.
#[derive(Default)]
pub struct PopupMenu {
    pick: Mutex<Option<String>>,
}

impl PopupMenu {
    /// A menu is about to show: nothing is picked in it yet, whatever an earlier one left.
    fn begin(&self) {
        *lock(&self.pick) = None;
    }

    fn record(&self, item: &str) {
        *lock(&self.pick) = Some(item.to_string());
    }

    fn take(&self) -> Option<String> {
        lock(&self.pick).take()
    }
}

/// Shows `items` as a context menu in `window`, at `at` or else at the pointer, and returns the id
/// of the one picked, `None` when the menu closed without a pick. Blocks until the menu closes:
/// call it off the main thread.
pub fn show_popup_menu(
    app: &AppHandle,
    window: &WebviewWindow,
    items: &[PopupMenuItem],
    at: Option<MenuPoint>,
) -> tauri::Result<Option<String>> {
    let picks = app.state::<PopupMenu>();
    picks.begin();
    let built = popup_items(app, items)?;
    let refs: Vec<&dyn IsMenuItem<Wry>> = built.iter().map(Box::as_ref).collect();
    let menu = Menu::with_items(app, &refs)?;
    // Returns once the menu has closed.
    match at {
        Some(at) => window.popup_menu_at(&menu, at.position())?,
        None => window.popup_menu(&menu)?,
    }
    // The pick's event was queued on the event loop while the menu was open, ahead of this task:
    // once the task has run, `on_event` has recorded it.
    let (done, ran) = mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = done.send(());
    })?;
    let _ = ran.recv();
    Ok(picks.take())
}

/// The menu items of `items`, a submenu's built in turn.
fn popup_items(
    app: &AppHandle,
    items: &[PopupMenuItem],
) -> tauri::Result<Vec<Box<dyn IsMenuItem<Wry>>>> {
    let mut built: Vec<Box<dyn IsMenuItem<Wry>>> = Vec::new();
    for each in items {
        if each.separator {
            built.push(Box::new(PredefinedMenuItem::separator(app)?));
            continue;
        }
        if let Some(children) = &each.items {
            let children = popup_items(app, children)?;
            let refs: Vec<&dyn IsMenuItem<Wry>> = children.iter().map(Box::as_ref).collect();
            built.push(Box::new(Submenu::with_items(
                app,
                menu_text(&each.text),
                true,
                &refs,
            )?));
            continue;
        }
        let id = format!("{POPUP_MENU}{}", each.id);
        match each.checked {
            Some(checked) => built.push(Box::new(
                CheckMenuItemBuilder::with_id(id, menu_text(&each.text))
                    .checked(checked)
                    .build(app)?,
            )),
            None => {
                let keys = each.accelerator.as_deref();
                built.push(Box::new(item(app, &id, &menu_text(&each.text), keys)?))
            }
        }
    }
    Ok(built)
}

/// The window a menu item acts in: the focused one, else the one focused last — with every
/// window minimized none has focus, yet ⌘N still acts somewhere.
fn target_window(app: &AppHandle) -> Option<WebviewWindow> {
    let focused = app
        .webview_windows()
        .into_values()
        .find(|window| window.is_focused().unwrap_or(false));
    focused.or_else(|| {
        let label = app.state::<AppCore>().latest_window()?;
        app.get_webview_window(&label)
    })
}

fn install_cli(app: &AppHandle) {
    let message = match link_cli(app) {
        Ok(Installed::Preferred(at)) => {
            format!("{}에 설치했습니다. 터미널에서 tote를 사용할 수 있습니다.", at.display())
        }
        Ok(Installed::Fallback(at)) => format!(
            "{}에 설치했습니다.\n셸의 PATH에 이 폴더가 없으면 ~/.zshrc에 다음 줄을 추가하세요.\nexport PATH=\"$HOME/.local/bin:$PATH\"",
            at.display()
        ),
        Err(err) => format!("설치하지 못했습니다: {err}"),
    };
    app.dialog()
        .message(message)
        .title("셸 명령 설치")
        .show(|_| {});
}

/// 「셸 명령 설치」 without its message box, for the settings to say how it went.
pub fn link_cli(app: &AppHandle) -> io::Result<Installed> {
    let (script, home) = cli_script(app)?;
    install(&script, Path::new(PREFERRED_BIN), &home.join(FALLBACK_BIN))
}

/// Whether `tote` is installed, looking only. Outside an app bundle there is nothing it could be.
pub fn cli_status(app: &AppHandle) -> CliStatus {
    cli_script(app).map_or(CliStatus::Missing, |(script, home)| {
        status(&script, Path::new(PREFERRED_BIN), &home.join(FALLBACK_BIN))
    })
}

/// Where 「셸 명령 설치」 puts the link, and where under the home folder when it cannot.
const PREFERRED_BIN: &str = "/usr/local/bin";
const FALLBACK_BIN: &str = ".local/bin";

/// The script the link goes to, and the home folder.
fn cli_script(app: &AppHandle) -> io::Result<(PathBuf, PathBuf)> {
    let exe = std::env::current_exe()?;
    if app_bundle(&exe).is_none() {
        return Err(io::Error::other(
            "Tote Notes.app에서 실행할 때만 설치할 수 있습니다",
        ));
    }
    let script = app
        .path()
        .resource_dir()
        .map_err(io::Error::other)?
        .join("bin/tote");
    let home = dirs::home_dir().ok_or_else(|| io::Error::other("홈 폴더를 찾지 못했습니다"))?;
    Ok((script, home))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_popup_menu_item_is_read_with_or_without_its_shortcut() {
        let read = |json: &str| serde_json::from_str::<PopupMenuItem>(json).unwrap();
        let find = read(r#"{"id":"find","text":"찾기…","accelerator":"CmdOrCtrl+F"}"#);
        assert_eq!(find.accelerator.as_deref(), Some("CmdOrCtrl+F"));
        assert_eq!(
            read(r#"{"id":"rename","text":"이름 바꾸기…"}"#).accelerator,
            None
        );
    }

    #[test]
    fn a_popup_menu_item_does_not_reach_the_menu_bar_actions() {
        assert_eq!(
            route("popup-menu:move-tab-to-new-window"),
            Route::PopupMenu("move-tab-to-new-window")
        );
        assert_eq!(
            route("move-tab-to-new-window"),
            Route::App("move-tab-to-new-window")
        );
    }

    #[test]
    fn only_an_app_command_runs_from_the_editor() {
        assert_eq!(app_command("close-tab").map(|c| c.id), Some("close-tab"));
        assert_eq!(app_command("new-window").map(|c| c.id), Some("new-window"));
        for id in [
            "quit",
            "settings",
            "undo",
            "redo",
            "popup-menu:move-tab-to-new-window",
            "",
            "nope",
        ] {
            assert!(app_command(id).is_none(), "{id}");
        }
    }

    #[test]
    fn a_menu_point_reads_as_a_logical_position() {
        let at: MenuPoint = serde_json::from_str(r#"{"x":12,"y":40.5}"#).unwrap();
        assert_eq!(at.position(), LogicalPosition::new(12.0, 40.5));
    }

    /// muda's `strip_mnemonic` (0.20, `platform_impl/macos/util.rs`), which is not public: a lone
    /// `&` is dropped, `&&` is one `&`.
    fn shown(text: &str) -> String {
        let mut out = String::new();
        let mut chars = text.chars().peekable();
        while let Some(c) = chars.next() {
            if c != '&' {
                out.push(c);
            } else if chars.peek() == Some(&'&') {
                chars.next();
                out.push('&');
            }
        }
        out
    }

    #[test]
    fn an_ampersand_in_a_popup_item_shows_as_written() {
        assert_eq!(shown("R&D"), "RD");
        for text in ["R&D", "a&&b", "&", "끝 &", "&&&", "없음"] {
            assert_eq!(shown(&menu_text(text)), text);
        }
    }

    #[test]
    fn a_separator_item_reads_without_id_or_text() {
        let items: Vec<PopupMenuItem> = serde_json::from_str(
            r#"[{"id":"a","text":"가"},{"separator":true},{"id":"","text":"","separator":true}]"#,
        )
        .unwrap();
        assert!(!items[0].separator);
        assert!(items[1].separator && items[2].separator);
    }

    #[test]
    fn popup_items_read_without_checked() {
        let items: Vec<PopupMenuItem> = serde_json::from_str(
            r#"[{"id":"a","text":"가"},{"id":"b","text":"나","checked":true}]"#,
        )
        .unwrap();
        assert_eq!(items[0].checked, None);
        assert_eq!(items[1].checked, Some(true));
    }

    #[test]
    fn a_popup_item_with_items_is_a_submenu_whose_items_answer_with_their_ids() {
        let items: Vec<PopupMenuItem> = serde_json::from_str(
            r#"[{"id":"move-to","text":"다른 워크스페이스로 이동","items":[
                {"id":"move-to:/w/가","text":"가"},{"separator":true},{"id":"move-to:/w/나","text":"나"}
            ]},{"id":"reveal","text":"Finder에서 보기"}]"#,
        )
        .unwrap();
        let children = items[0].items.as_ref().unwrap();
        assert_eq!(children.len(), 3);
        assert_eq!(children[0].id, "move-to:/w/가");
        assert!(children[1].separator);
        assert!(items[1].items.is_none());
        // A pick in the submenu comes back as any pop-up pick does.
        assert_eq!(
            route("popup-menu:move-to:/w/가"),
            Route::PopupMenu("move-to:/w/가")
        );
    }

    #[test]
    fn a_popup_menu_closed_without_a_pick_answers_none() {
        let menu = PopupMenu::default();
        menu.begin();
        assert_eq!(menu.take(), None);
        menu.begin();
        menu.record("move-tab-to-new-window");
        assert_eq!(menu.take(), Some("move-tab-to-new-window".to_string()));
        assert_eq!(menu.take(), None);
    }

    #[test]
    fn a_pick_left_over_does_not_answer_the_next_popup_menu() {
        let menu = PopupMenu::default();
        // A pick that came after its menu's answer was taken.
        menu.record("move-tab-to-new-window");
        menu.begin();
        assert_eq!(menu.take(), None);
    }

    /// A menu item that keeps every shortcut it is given.
    #[derive(Default)]
    struct Recorder(Mutex<Vec<Option<String>>>);

    impl AcceleratorSlot for std::sync::Arc<Recorder> {
        fn set(&self, accelerator: &str) {
            lock(&self.0).push(Some(accelerator.to_string()));
        }

        fn clear(&self) {
            lock(&self.0).push(None);
        }
    }

    struct Menu {
        shortcuts: MenuShortcuts<std::sync::Arc<Recorder>>,
        items: Vec<(&'static str, std::sync::Arc<Recorder>)>,
    }

    impl Menu {
        fn new() -> Self {
            let items: Vec<_> = shortcut_items()
                .into_iter()
                .map(|item| (item.id, std::sync::Arc::new(Recorder::default())))
                .collect();
            let shortcuts = MenuShortcuts::new(items.clone());
            Self { shortcuts, items }
        }

        /// The shortcut item `id` has now: the last one it was given.
        fn shortcut(&self, id: &str) -> Option<String> {
            let (_, item) = self.items.iter().find(|(item, _)| *item == id).unwrap();
            lock(&item.0).last().cloned().flatten()
        }

        fn all(&self) -> Vec<Option<String>> {
            self.items.iter().map(|(id, _)| self.shortcut(id)).collect()
        }

        fn puts(&self) -> usize {
            self.items.iter().map(|(_, item)| lock(&item.0).len()).sum()
        }
    }

    fn saved(entries: &[(&str, Option<&str>)]) -> BTreeMap<String, Option<String>> {
        entries
            .iter()
            .map(|(id, keys)| (id.to_string(), keys.map(str::to_string)))
            .collect()
    }

    #[test]
    fn suspended_menus_carry_no_accelerators_and_resume_restores_them() {
        let table = shortcuts::effective(&BTreeMap::new());
        let on = accelerators_while(false, &table);
        assert_eq!(on.len(), COMMANDS.len() + 4);
        assert!(on.contains(&("new-memo", Some("CmdOrCtrl+N".into()))));
        assert!(on.contains(&("settings", Some("CmdOrCtrl+,".into()))));
        assert!(on.contains(&("quit", Some("CmdOrCtrl+Q".into()))));
        assert!(on.contains(&("undo", Some("CmdOrCtrl+Z".into()))));
        assert!(on.contains(&("rename", None)));
        let off = accelerators_while(true, &table);
        assert_eq!(off.len(), on.len());
        assert!(off.iter().all(|(_, keys)| keys.is_none()));

        let menu = Menu::new();
        menu.shortcuts.apply(&table);
        let before = menu.all();
        assert_eq!(menu.shortcut("new-memo"), Some("CmdOrCtrl+N".into()));
        assert_eq!(menu.shortcut("settings"), Some("CmdOrCtrl+,".into()));
        assert_eq!(menu.shortcut("quit"), Some("CmdOrCtrl+Q".into()));
        menu.shortcuts.suspend("ws-1");
        assert!(menu.all().iter().all(Option::is_none));
        menu.shortcuts.resume();
        assert_eq!(menu.all(), before);
        // By the window that took them off, as when it closes.
        menu.shortcuts.suspend("ws-1");
        menu.shortcuts.resume_if("ws-1");
        assert_eq!(menu.all(), before);
    }

    #[test]
    fn a_settings_change_while_suspended_takes_effect_on_resume() {
        let menu = Menu::new();
        menu.shortcuts
            .apply(&shortcuts::effective(&BTreeMap::new()));
        menu.shortcuts.suspend("ws-1");
        let puts = menu.puts();
        let changed = saved(&[("new-memo", Some("CmdOrCtrl+Shift+M")), ("rename", None)]);
        menu.shortcuts.apply(&shortcuts::effective(&changed));
        assert_eq!(menu.puts(), puts, "nothing is put back while suspended");
        assert!(menu.all().iter().all(Option::is_none));
        menu.shortcuts.resume_if("ws-1");
        assert_eq!(menu.shortcut("new-memo"), Some("CmdOrCtrl+Shift+M".into()));
        assert_eq!(menu.shortcut("rename"), None);
        assert_eq!(menu.shortcut("quit"), Some("CmdOrCtrl+Q".into()));
        assert_eq!(menu.shortcut("save"), Some("CmdOrCtrl+S".into()));
        assert_eq!(menu.shortcut("settings"), Some("CmdOrCtrl+,".into()));
    }

    #[test]
    fn only_the_window_that_suspended_can_resume_by_focus_or_close() {
        let menu = Menu::new();
        menu.shortcuts
            .apply(&shortcuts::effective(&BTreeMap::new()));
        let before = menu.all();
        // Not suspended: a window losing focus changes nothing.
        let puts = menu.puts();
        menu.shortcuts.resume_if("ws-2");
        menu.shortcuts.resume();
        assert_eq!(menu.puts(), puts);
        menu.shortcuts.suspend("ws-1");
        let puts = menu.puts();
        menu.shortcuts.resume_if("ws-2");
        assert_eq!(menu.puts(), puts);
        assert!(menu.all().iter().all(Option::is_none));
        menu.shortcuts.resume_if("ws-1");
        assert_eq!(menu.all(), before);
        // Another window starts recording: the first one's focus or close leaves it suspended.
        menu.shortcuts.suspend("ws-1");
        menu.shortcuts.suspend("ws-2");
        menu.shortcuts.resume_if("ws-1");
        assert!(menu.all().iter().all(Option::is_none));
        menu.shortcuts.resume_if("ws-2");
        assert_eq!(menu.all(), before);
    }

    #[test]
    fn quick_open_sits_under_open_file_in_the_file_menu() {
        let (_, slots) = MENUS.iter().find(|(title, _)| *title == "파일").unwrap();
        let at = slots
            .iter()
            .position(|slot| *slot == Slot::Command("open-file"))
            .unwrap();
        assert_eq!(slots[at + 1], Slot::Command("quick-open"));
        let item = shortcut_items()
            .into_iter()
            .find(|item| item.id == "quick-open")
            .unwrap();
        assert_eq!((item.label, item.menu), ("빠른 열기…", "파일"));
        let keys = accelerators_while(false, &shortcuts::effective(&BTreeMap::new()));
        assert!(keys.contains(&("quick-open", Some("CmdOrCtrl+P".into()))));
    }

    #[test]
    fn the_view_menu_starts_with_the_sidebar_toggle() {
        let (_, slots) = MENUS.iter().find(|(title, _)| *title == "보기").unwrap();
        assert_eq!(
            slots[..3],
            [
                Slot::Command("toggle-sidebar"),
                Slot::Separator,
                Slot::Command("search-workspace")
            ]
        );
    }

    #[test]
    fn the_wrap_toggle_is_a_check_item_under_the_preview_toggle_that_follows_the_setting() {
        let (_, slots) = MENUS.iter().find(|(title, _)| *title == "보기").unwrap();
        let at = slots
            .iter()
            .position(|slot| *slot == Slot::Command("toggle-preview"))
            .unwrap();
        assert_eq!(slots[at + 1], Slot::Command("toggle-wrap"));
        assert_eq!(CHECK_ITEMS, ["toggle-wrap"]);
        let mut settings = Settings::default();
        assert_eq!(checks(&settings), [("toggle-wrap", true)]);
        settings.editor.wrap = false;
        assert_eq!(checks(&settings), [("toggle-wrap", false)]);
        let keys = accelerators_while(false, &shortcuts::effective(&BTreeMap::new()));
        assert!(keys.contains(&("toggle-wrap", Some("Alt+Z".into()))));
    }

    #[test]
    fn the_table_lists_every_command_and_the_fixed_keys() {
        let in_menus: Vec<(&str, &str)> = MENUS
            .iter()
            .flat_map(|(title, slots)| {
                slots.iter().filter_map(move |slot| match slot {
                    Slot::Command(id) => Some((*id, *title)),
                    _ => None,
                })
            })
            .collect();
        let commands: Vec<(&str, &str)> = COMMANDS.iter().map(|c| (c.id, c.menu)).collect();
        assert_eq!(in_menus, commands);
        assert!(MENUS
            .iter()
            .any(|(_, slots)| slots.contains(&SETTINGS_ITEM)));

        let table = shortcuts::table(&saved(&[("rename", Some("CmdOrCtrl+K"))]));
        let ids: Vec<&str> = table.commands.iter().map(|row| row.id).collect();
        let command_ids: Vec<&str> = COMMANDS.iter().map(|c| c.id).collect();
        assert_eq!(ids, command_ids);
        let rename = table
            .commands
            .iter()
            .find(|row| row.id == "rename")
            .unwrap();
        assert_eq!(rename.label, "이름 바꾸기…");
        assert_eq!(rename.menu, "파일");
        assert_eq!(rename.default, None);
        assert_eq!(rename.current, Some("CmdOrCtrl+K".into()));
        let new_memo = table
            .commands
            .iter()
            .find(|row| row.id == "new-memo")
            .unwrap();
        assert_eq!(new_memo.default, Some("CmdOrCtrl+N"));
        assert_eq!(new_memo.current, Some("CmdOrCtrl+N".into()));
        let fixed: Vec<(&str, &str)> = table
            .fixed
            .iter()
            .map(|f| (f.name, f.accelerator))
            .collect();
        let expected: Vec<(&str, &str)> = shortcuts::FIXED
            .iter()
            .map(|f| (f.name, f.accelerator))
            .collect();
        assert_eq!(fixed, expected);
        let json = serde_json::to_value(&table).unwrap();
        assert_eq!(json["commands"][0]["default"], serde_json::Value::Null);
        assert_eq!(json["fixed"][0]["accelerator"], "CmdOrCtrl+,");
    }

    #[test]
    fn the_app_menu_offers_the_update_check_under_about() {
        let (title, slots) = MENUS[0];
        assert_eq!(title, "Tote Notes");
        assert_eq!(
            slots[..4],
            [
                Slot::About,
                Slot::Command("check-updates"),
                Slot::Separator,
                SETTINGS_ITEM,
            ]
        );
        let check = app_command("check-updates").unwrap();
        assert_eq!(check.label, "업데이트 확인…");
        // An app command: the settings screen can give it a key; it has none to begin with.
        assert_eq!(check.default, None);
    }

    #[test]
    fn the_quit_menu_item_keeps_its_name_and_shortcut() {
        let quit = MENUS
            .iter()
            .flat_map(|(_, slots)| slots.iter())
            .find(|slot| shortcut_item(slot) == Some("quit"))
            .unwrap();
        assert_eq!(shortcut_label(quit), "Tote Notes 종료");
        assert_eq!(
            fixed_items(),
            [
                ("settings", "CmdOrCtrl+,"),
                ("quit", "CmdOrCtrl+Q"),
                ("undo", "CmdOrCtrl+Z"),
                ("redo", "CmdOrCtrl+Shift+Z"),
            ]
        );

        let menu = Menu::new();
        menu.shortcuts
            .apply(&shortcuts::effective(&BTreeMap::new()));
        assert_eq!(menu.shortcut("quit"), Some("CmdOrCtrl+Q".into()));
        menu.shortcuts.suspend("ws-1");
        assert_eq!(menu.shortcut("quit"), None);
        assert_eq!(menu.shortcut("settings"), None);
        menu.shortcuts.resume_if("ws-1");
        assert_eq!(menu.shortcut("quit"), Some("CmdOrCtrl+Q".into()));
        assert_eq!(menu.shortcut("settings"), Some("CmdOrCtrl+,".into()));
    }

    #[test]
    fn undo_and_redo_are_the_apps_items_with_the_fixed_keys() {
        let edit: Vec<(&str, &str)> = shortcut_items()
            .iter()
            // 찾기…, 바꾸기… are commands, whose keys a setting changes.
            .filter(|item| item.menu == "편집" && app_command(item.id).is_none())
            .map(|item| (item.id, item.label))
            .collect();
        assert_eq!(edit, [("undo", "실행 취소"), ("redo", "다시 실행")]);
        // The settings screen's fixed list names them as the menu does, with the same keys.
        for (id, name) in edit {
            let accelerator = fixed_items()
                .into_iter()
                .find(|(item, _)| *item == id)
                .unwrap()
                .1;
            assert!(
                shortcuts::FIXED.contains(&shortcuts::Fixed { name, accelerator }),
                "{id}"
            );
        }
    }

    #[test]
    fn every_item_with_a_shortcut_has_a_name() {
        for item in shortcut_items() {
            assert!(!item.label.is_empty(), "{}", item.id);
        }
    }

    #[test]
    fn an_item_is_found_by_its_submenu_and_name() {
        // `key_equivalents::clear` takes the first item of that name in the submenu of that title.
        let mut seen: Vec<(&str, &str)> = Vec::new();
        for item in shortcut_items() {
            assert!(
                !seen.contains(&(item.menu, item.label)),
                "{} / {}",
                item.menu,
                item.label
            );
            seen.push((item.menu, item.label));
        }
        let titles: Vec<&str> = MENUS.iter().map(|(title, _)| *title).collect();
        let mut unique = titles.clone();
        unique.dedup();
        assert_eq!(titles, unique);
    }

    #[test]
    fn no_shortcut_and_one_that_does_not_parse_both_take_the_key_off() {
        let slot = std::sync::Arc::new(Recorder::default());
        put(&slot, Some("CmdOrCtrl+N"));
        put(&slot, None);
        put(&slot, Some("CmdOrCtrl+Nope"));
        put(&slot, Some("Alt+CmdOrCtrl+Shift+U"));
        assert_eq!(
            *lock(&slot.0),
            [
                Some("CmdOrCtrl+N".to_string()),
                None,
                None,
                Some("Alt+CmdOrCtrl+Shift+U".to_string()),
            ]
        );
    }

    #[test]
    fn every_item_the_table_puts_a_shortcut_on_is_kept() {
        let mut kept: Vec<&str> = shortcut_items().into_iter().map(|item| item.id).collect();
        assert!(kept.contains(&SETTINGS));
        assert!(kept.contains(&QUIT));
        let mut put: Vec<&str> = accelerators_while(false, &shortcuts::effective(&BTreeMap::new()))
            .into_iter()
            .map(|(id, _)| id)
            .collect();
        kept.sort_unstable();
        put.sort_unstable();
        assert_eq!(kept, put);
    }

    #[test]
    #[cfg(debug_assertions)]
    fn the_shortcuts_are_used_on_the_thread_that_built_them_only() {
        let menu = std::sync::Arc::new(Menu::new());
        let elsewhere = std::sync::Arc::clone(&menu);
        let call = std::thread::spawn(move || elsewhere.shortcuts.suspend("ws-1")).join();
        assert!(call.is_err());
    }
}
