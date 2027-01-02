//! The app commands whose shortcuts people can change, the shortcuts they cannot, and the rules a
//! saved override has to pass (spec 「단축키 설정」). The menu and the settings screen both read
//! these tables, so there is one list of commands.

use std::collections::BTreeMap;

use muda::accelerator::{Accelerator, Code, Modifiers};
use serde::Serialize;

/// An app command: a menu bar item with an id, other than 설정….
#[derive(Debug, PartialEq, Eq)]
pub struct Command {
    pub id: &'static str,
    /// The menu item's name.
    pub label: &'static str,
    /// The submenu it is in.
    pub menu: &'static str,
    /// Its shortcut when nothing is saved, as a Tauri accelerator.
    pub default: Option<&'static str>,
    /// Whether its default gives way to a key saved for another command (see `resolve`), instead
    /// of beating it. For a command added, or whose default changed, after people had saved keys
    /// of their own.
    pub yields: bool,
}

const fn command(
    id: &'static str,
    label: &'static str,
    menu: &'static str,
    default: Option<&'static str>,
) -> Command {
    Command {
        id,
        label,
        menu,
        default,
        yields: false,
    }
}

/// A command whose default gives way to a key saved for another command.
const fn yielding(
    id: &'static str,
    label: &'static str,
    menu: &'static str,
    default: Option<&'static str>,
) -> Command {
    Command {
        yields: true,
        ..command(id, label, menu, default)
    }
}

/// In menu order. Whichever of two people's overrides comes later here is the one dropped.
pub const COMMANDS: &[Command] = &[
    command("check-updates", "업데이트 확인…", "Tote Notes", None),
    command("install-cli", "셸 명령 설치…", "Tote Notes", None),
    command("new-memo", "새 메모", "파일", Some("CmdOrCtrl+N")),
    command("new-window", "새 창", "파일", Some("Alt+CmdOrCtrl+N")),
    command("open-file", "파일 열기…", "파일", Some("CmdOrCtrl+O")),
    // Came after people could save keys: a ⌘P saved for another command stays its own.
    yielding("quick-open", "빠른 열기…", "파일", Some("CmdOrCtrl+P")),
    command("save", "저장", "파일", Some("CmdOrCtrl+S")),
    command("import", "워크스페이스로 가져오기", "파일", None),
    command("rename", "이름 바꾸기…", "파일", None),
    command("versions", "이전 버전…", "파일", None),
    command("reveal-backups", "백업 폴더 열기", "파일", None),
    command("close-tab", "탭 닫기", "파일", Some("CmdOrCtrl+W")),
    command("close-window", "창 닫기", "파일", Some("CmdOrCtrl+Shift+W")),
    command(
        "open-workspace",
        "워크스페이스 열기…",
        "파일",
        Some("CmdOrCtrl+Shift+O"),
    ),
    command(
        "new-workspace",
        "새 워크스페이스…",
        "파일",
        Some("CmdOrCtrl+Shift+N"),
    ),
    // The editor's own keys from the start; menu items only since 찾기 had no way in but them.
    yielding("find", "찾기…", "편집", Some("CmdOrCtrl+F")),
    yielding("replace", "바꾸기…", "편집", Some("Alt+CmdOrCtrl+F")),
    yielding(
        "toggle-sidebar",
        "사이드바 접기/펼치기",
        "보기",
        Some("CmdOrCtrl+B"),
    ),
    command(
        "search-workspace",
        "워크스페이스 검색",
        "보기",
        Some("CmdOrCtrl+Shift+F"),
    ),
    command(
        "split-pane",
        "오른쪽으로 분할",
        "보기",
        Some("CmdOrCtrl+\\"),
    ),
    command(
        "split-pane-down",
        "아래로 분할",
        "보기",
        Some("CmdOrCtrl+Shift+\\"),
    ),
    command(
        "focus-pane-left",
        "왼쪽 칸으로",
        "보기",
        Some("Alt+CmdOrCtrl+Left"),
    ),
    command(
        "focus-pane-right",
        "오른쪽 칸으로",
        "보기",
        Some("Alt+CmdOrCtrl+Right"),
    ),
    command(
        "focus-pane-up",
        "위쪽 칸으로",
        "보기",
        Some("Alt+CmdOrCtrl+Up"),
    ),
    command(
        "focus-pane-down",
        "아래쪽 칸으로",
        "보기",
        Some("Alt+CmdOrCtrl+Down"),
    ),
    command("next-tab", "다음 탭", "보기", Some("CmdOrCtrl+Shift+]")),
    command("prev-tab", "이전 탭", "보기", Some("CmdOrCtrl+Shift+[")),
    yielding(
        "toggle-preview",
        "미리보기 전환",
        "보기",
        Some("CmdOrCtrl+Shift+P"),
    ),
    // Came after people could save keys, as 빠른 열기 did. ⌥Z is VS Code's.
    yielding("toggle-wrap", "줄 바꿈", "보기", Some("Alt+Z")),
    command(
        "move-tab-to-new-window",
        "탭을 새 창으로 이동",
        "윈도우",
        None,
    ),
];

/// A shortcut no app command may take.
#[derive(Debug, PartialEq, Eq)]
pub struct Fixed {
    pub name: &'static str,
    pub accelerator: &'static str,
}

const fn fixed(name: &'static str, accelerator: &'static str) -> Fixed {
    Fixed { name, accelerator }
}

/// 설정…'s shortcut. The menu item has one like an app command's, which recording takes off too.
pub const SETTINGS_ACCELERATOR: &str = "CmdOrCtrl+,";

/// Tote Notes 종료's shortcut, kept like 설정…'s so the way out of the app is never lost from the
/// shortcuts. Recording takes it off too.
pub const QUIT_ACCELERATOR: &str = "CmdOrCtrl+Q";

/// 실행 취소's and 다시 실행's shortcuts. The menu items are the app's, not the system's, so that the
/// editor's own history answers them (src/app/menu.rs); their keys stay the system's.
pub const UNDO_ACCELERATOR: &str = "CmdOrCtrl+Z";
pub const REDO_ACCELERATOR: &str = "CmdOrCtrl+Shift+Z";

/// 설정… and Tote Notes 종료 stay where they are so the way back to this screen and the way out of the
/// app are never lost. The system Edit items and macOS's own window items cannot be rebound at all.
pub const FIXED: &[Fixed] = &[
    fixed("설정…", SETTINGS_ACCELERATOR),
    fixed("Tote Notes 종료", QUIT_ACCELERATOR),
    fixed("워크스페이스 1", "Ctrl+1"),
    fixed("워크스페이스 2", "Ctrl+2"),
    fixed("워크스페이스 3", "Ctrl+3"),
    fixed("워크스페이스 4", "Ctrl+4"),
    fixed("워크스페이스 5", "Ctrl+5"),
    fixed("워크스페이스 6", "Ctrl+6"),
    fixed("워크스페이스 7", "Ctrl+7"),
    fixed("워크스페이스 8", "Ctrl+8"),
    fixed("워크스페이스 9", "Ctrl+9"),
    fixed("실행 취소", UNDO_ACCELERATOR),
    fixed("다시 실행", REDO_ACCELERATOR),
    fixed("잘라내기", "CmdOrCtrl+X"),
    fixed("복사", "CmdOrCtrl+C"),
    fixed("붙여넣기", "CmdOrCtrl+V"),
    fixed("모두 선택", "CmdOrCtrl+A"),
    fixed("Tote Notes 가리기", "CmdOrCtrl+H"),
    fixed("기타 가리기", "Alt+CmdOrCtrl+H"),
    fixed("최소화", "CmdOrCtrl+M"),
    fixed("전체 화면 전환", "Ctrl+CmdOrCtrl+F"),
];

/// Read the way `MenuItem::set_accelerator` reads it. Tauri turns a string this fails on into no
/// shortcut without an error, so whatever is saved has to pass here first.
fn parse(accelerator: &str) -> Option<Accelerator> {
    accelerator.parse().ok()
}

/// Whether `a` and `b` are the same keys: `CmdOrCtrl`, `Cmd` and `Super` are one key on macOS.
/// A string that does not parse is the same as nothing.
pub fn same(a: &str, b: &str) -> bool {
    matches!((parse(a), parse(b)), (Some(a), Some(b)) if a == b)
}

/// Whether `keys` parses and the settings screen could have recorded it (`recordable`): the rule a
/// global shortcut is held to as well (src/global_shortcuts.rs).
pub fn recordable_keys(keys: &str) -> bool {
    parse(keys).is_some_and(|keys| recordable(&keys))
}

/// `map` without the entries that say what their command has anyway: its default, or no shortcut
/// for a command that has none. The settings screen never saves such an entry, but a file edited
/// by hand may hold one, and the two maps compared by `SettingsPatch::apply` must not differ by it.
pub fn without_defaults(
    map: &BTreeMap<String, Option<String>>,
) -> BTreeMap<String, Option<String>> {
    map.iter()
        .filter(|(id, keys)| {
            let Some(command) = COMMANDS.iter().find(|c| c.id == id.as_str()) else {
                return true;
            };
            match (keys.as_deref(), command.default) {
                (None, None) => false,
                (Some(keys), Some(default)) => !same(keys, default),
                _ => true,
            }
        })
        .map(|(id, keys)| (id.clone(), keys.clone()))
        .collect()
}

/// Whether the settings screen could have recorded it (spec 「화면」): ⌘, ⌃ or ⌥ with a key, or
/// F1–F12 with no modifier at all. A letter alone, or with only ⇧, would be taken from typing.
fn recordable(accelerator: &Accelerator) -> bool {
    // muda has no macOS menu key for IntlBackslash: the item would show no shortcut.
    if accelerator.key() == Code::IntlBackslash {
        return false;
    }
    // AppKit leaves the keypad flag out when it matches a key equivalent, so a keypad key's item
    // fires on a main-row key too (settings smoke B-8). The settings screen records such a key as
    // its main-row twin and never records ＋ and × (`KEYPAD_TWINS`, src/shortcuts/keys.ts); only
    // the keypad's Enter is a key of its own.
    if accelerator.key().to_string().starts_with("Numpad") && accelerator.key() != Code::NumpadEnter
    {
        return false;
    }
    let mods = accelerator.modifiers();
    // The parser reads `Cmd`, `Super` and `CmdOrCtrl` (on macOS) all as META.
    mods.intersects(Modifiers::META | Modifiers::CONTROL | Modifiers::ALT)
        || (mods.is_empty()
            && matches!(
                accelerator.key(),
                Code::F1
                    | Code::F2
                    | Code::F3
                    | Code::F4
                    | Code::F5
                    | Code::F6
                    | Code::F7
                    | Code::F8
                    | Code::F9
                    | Code::F10
                    | Code::F11
                    | Code::F12
            ))
}

/// The main-row key a macOS menu fires a keypad key's item on too (`KEYPAD_TWINS` in
/// src/shortcuts/keys.ts), as the settings screen writes it. The keypad's ＋, × and Enter have none.
fn main_row_twin(key: Code) -> Option<&'static str> {
    Some(match key {
        Code::Numpad0 => "0",
        Code::Numpad1 => "1",
        Code::Numpad2 => "2",
        Code::Numpad3 => "3",
        Code::Numpad4 => "4",
        Code::Numpad5 => "5",
        Code::Numpad6 => "6",
        Code::Numpad7 => "7",
        Code::Numpad8 => "8",
        Code::Numpad9 => "9",
        Code::NumpadSubtract => "-",
        Code::NumpadDecimal => ".",
        Code::NumpadDivide => "/",
        Code::NumpadEqual => "=",
        _ => return None,
    })
}

/// `saved` with each keypad key that has a main-row twin moved to the twin, the rest as it was.
/// The build before `main_row_twin` recorded `CmdOrCtrl+Numpad1`, whose item fires on ⌘1 anyway, so
/// the move keeps what the shortcut does. `sanitize` then drops what still cannot stand — the
/// keypad's ＋ and ×, which no name describes — and settles a clash the move makes.
pub fn from_keypad(saved: &BTreeMap<String, Option<String>>) -> BTreeMap<String, Option<String>> {
    saved
        .iter()
        .map(|(id, keys)| {
            let moved = keys.as_deref().and_then(|keys| {
                let twin = main_row_twin(parse(keys)?.key())?;
                // The key is after the last `+`, as muda splits it (`split_key_and_modifiers`).
                Some(match keys.trim().rsplit_once('+') {
                    Some((mods, _)) => format!("{mods}+{twin}"),
                    None => twin.to_string(),
                })
            });
            (id.clone(), moved.or_else(|| keys.clone()))
        })
        .collect()
}

/// The overrides of `saved` that can stand, each judged on its own: an unknown command, a string
/// that does not parse, one the settings screen could not have recorded (it records ⌘, ⌃ or ⌥
/// with a key, or F1–F12 alone), a fixed shortcut, or one another command ends up with is dropped
/// and the rest kept. Between a default and an override the override goes; between two overrides,
/// the one later in `COMMANDS`.
pub fn sanitize(saved: &BTreeMap<String, Option<String>>) -> BTreeMap<String, Option<String>> {
    let mut kept: BTreeMap<String, Option<String>> = saved
        .iter()
        .filter(|(id, keys)| {
            COMMANDS.iter().any(|command| command.id == id.as_str())
                && keys.as_deref().is_none_or(|keys| {
                    parse(keys).is_some_and(|keys| recordable(&keys))
                        && !FIXED.iter().any(|f| same(keys, f.accelerator))
                })
        })
        .map(|(id, keys)| (id.clone(), keys.clone()))
        .collect();
    // A dropped override gives its command the default back, which may clash with an override
    // kept so far: drop one at a time until nothing clashes.
    while let Some(id) = clashing(&kept) {
        kept.remove(id);
    }
    kept
}

/// The first override in `kept` that another command's shortcut takes precedence over: a default,
/// or an override earlier in `COMMANDS`.
fn clashing(kept: &BTreeMap<String, Option<String>>) -> Option<&'static str> {
    let shortcuts = resolve(kept);
    shortcuts.iter().enumerate().find_map(|(at, (command, _))| {
        let keys = kept.get(command.id)?.as_deref()?;
        let beaten = shortcuts
            .iter()
            .enumerate()
            .any(|(other_at, (other, other_keys))| {
                other_at != at
                    && other_keys.as_deref().is_some_and(|o| same(o, keys))
                    && (other_at < at || !kept.contains_key(other.id))
            });
        beaten.then_some(command.id)
    })
}

/// Whether `command`'s default gives way to a key saved for another command: it yields, has no
/// entry of its own in `kept` (an entry, empty or not, is the person's), and its default is a key
/// `kept` already has. A saved key is not dropped for a command that came after it.
fn gave_way(command: &Command, kept: &BTreeMap<String, Option<String>>) -> bool {
    command.yields
        && !kept.contains_key(command.id)
        && command
            .default
            .is_some_and(|default| kept.values().flatten().any(|keys| same(keys, default)))
}

fn resolve(kept: &BTreeMap<String, Option<String>>) -> Vec<(&'static Command, Option<String>)> {
    COMMANDS
        .iter()
        .map(|command| {
            let keys = match kept.get(command.id) {
                Some(keys) => keys.clone(),
                None if gave_way(command, kept) => None,
                None => command.default.map(str::to_string),
            };
            (command, keys)
        })
        .collect()
}

/// Every command with the shortcut it has: its saved override where that stands, else its default.
pub fn effective(
    saved: &BTreeMap<String, Option<String>>,
) -> Vec<(&'static Command, Option<String>)> {
    resolve(&sanitize(saved))
}

/// What the settings screen shows (`shortcut_table`): every command with its default and the
/// shortcut it has now, and the shortcuts no command may take.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutTable {
    pub commands: Vec<CommandRow>,
    pub fixed: Vec<FixedRow>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandRow {
    pub id: &'static str,
    pub label: &'static str,
    pub menu: &'static str,
    pub default: Option<&'static str>,
    pub current: Option<String>,
    /// Set for a command whose default gives way (`Command::yields`); left out otherwise.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub yields: bool,
    /// Set when this command's default is not in force because a saved key has it (`gave_way`):
    /// its `current` is empty without an entry in the saved map, which the page cannot tell from
    /// an entry of the person's. Left out otherwise.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub yielded: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FixedRow {
    pub name: &'static str,
    pub accelerator: &'static str,
}

/// The table for the overrides `saved`.
pub fn table(saved: &BTreeMap<String, Option<String>>) -> ShortcutTable {
    let kept = sanitize(saved);
    ShortcutTable {
        commands: resolve(&kept)
            .into_iter()
            .map(|(command, current)| CommandRow {
                id: command.id,
                label: command.label,
                menu: command.menu,
                default: command.default,
                current,
                yields: command.yields,
                yielded: gave_way(command, &kept),
            })
            .collect(),
        fixed: FIXED
            .iter()
            .map(|f| FixedRow {
                name: f.name,
                accelerator: f.accelerator,
            })
            .collect(),
    }
}

/// A patch's overrides, refused whole when any one of them breaks a rule `sanitize` drops for.
pub fn validate(map: &BTreeMap<String, Option<String>>) -> Result<(), String> {
    let kept = sanitize(map);
    match map.keys().find(|id| !kept.contains_key(*id)) {
        Some(id) => Err(format!("단축키를 저장할 수 없습니다: {id}")),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn overrides(entries: &[(&str, Option<&str>)]) -> BTreeMap<String, Option<String>> {
        entries
            .iter()
            .map(|(id, keys)| (id.to_string(), keys.map(str::to_string)))
            .collect()
    }

    fn shortcut_of(saved: &BTreeMap<String, Option<String>>, id: &str) -> Option<String> {
        effective(saved)
            .into_iter()
            .find(|(command, _)| command.id == id)
            .and_then(|(_, keys)| keys)
    }

    #[test]
    fn the_same_keys_written_differently_are_the_same() {
        assert!(same("CmdOrCtrl+Shift+N", "Shift+Cmd+N"));
        assert!(same("CmdOrCtrl+N", "Super+N"));
        assert!(same("Command+N", "cmdorctrl+n"));
        assert!(!same("CmdOrCtrl+N", "CmdOrCtrl+Shift+N"));
        // Off macOS `CmdOrCtrl` is Ctrl.
        #[cfg(target_os = "macos")]
        assert!(!same("Ctrl+N", "CmdOrCtrl+N"));
        assert!(!same("Cmd+++", "Cmd+++"));
    }

    #[test]
    fn one_bad_shortcut_entry_is_dropped_and_the_rest_kept() {
        let saved = BTreeMap::from([
            ("new-memo".into(), Some("CmdOrCtrl+Shift+M".into())),
            ("nope".into(), Some("CmdOrCtrl+K".into())),
            ("save".into(), Some("Cmd+++".into())),
            ("rename".into(), Some("CmdOrCtrl+C".into())),
            ("open-file".into(), Some("CmdOrCtrl+Shift+M".into())),
            ("close-tab".into(), None),
        ]);
        assert_eq!(
            sanitize(&saved),
            overrides(&[("new-memo", Some("CmdOrCtrl+Shift+M")), ("close-tab", None)])
        );
    }

    #[test]
    fn a_shortcut_typing_would_hit_is_dropped() {
        for keys in [
            "K", "Shift+K", "Shift+F5", "Enter", "Space", "Left", "Shift+Up", "1",
        ] {
            let saved = overrides(&[("rename", Some(keys))]);
            assert_eq!(sanitize(&saved), BTreeMap::new(), "{keys}");
            assert!(validate(&saved).unwrap_err().contains("rename"), "{keys}");
        }
        for keys in ["F5", "F12", "Alt+K", "Ctrl+Shift+K", "Cmd+Enter", "Alt+F5"] {
            let saved = overrides(&[("rename", Some(keys))]);
            assert_eq!(sanitize(&saved), saved, "{keys}");
            assert_eq!(validate(&saved), Ok(()), "{keys}");
        }
    }

    #[test]
    fn a_saved_shortcut_that_takes_another_commands_default_is_dropped() {
        let saved = overrides(&[("rename", Some("CmdOrCtrl+N"))]);
        assert_eq!(sanitize(&saved), BTreeMap::new());
        assert_eq!(shortcut_of(&saved, "new-memo"), Some("CmdOrCtrl+N".into()));
        assert_eq!(shortcut_of(&saved, "rename"), None);
        assert!(validate(&saved).unwrap_err().contains("rename"));
        // The default's command comes later in the menu: the default still wins.
        let saved = overrides(&[("close-window", Some("CmdOrCtrl+Shift+]"))]);
        assert_eq!(sanitize(&saved), BTreeMap::new());
        assert_eq!(
            shortcut_of(&saved, "next-tab"),
            Some("CmdOrCtrl+Shift+]".into())
        );
        assert_eq!(
            shortcut_of(&saved, "close-window"),
            Some("CmdOrCtrl+Shift+W".into())
        );
    }

    #[test]
    fn a_default_given_up_by_its_command_can_be_taken() {
        let saved = overrides(&[("new-memo", None), ("rename", Some("Cmd+N"))]);
        assert_eq!(sanitize(&saved), saved);
        assert_eq!(validate(&saved), Ok(()));
        assert_eq!(shortcut_of(&saved, "rename"), Some("Cmd+N".into()));
        assert_eq!(shortcut_of(&saved, "new-memo"), None);
    }

    #[test]
    fn a_dropped_override_gives_its_default_back_first() {
        // `save` cannot have ⌘C, so it keeps ⌘S — which `rename` then cannot have.
        let saved = overrides(&[
            ("save", Some("CmdOrCtrl+C")),
            ("rename", Some("CmdOrCtrl+S")),
        ]);
        assert_eq!(sanitize(&saved), BTreeMap::new());
        assert_eq!(shortcut_of(&saved, "save"), Some("CmdOrCtrl+S".into()));
    }

    #[test]
    fn the_settings_command_cannot_be_rebound() {
        let saved = overrides(&[("settings", Some("CmdOrCtrl+K"))]);
        assert_eq!(sanitize(&saved), BTreeMap::new());
        assert!(validate(&saved).unwrap_err().contains("settings"));
    }

    #[test]
    fn intl_backslash_is_not_recordable() {
        assert!(parse("CmdOrCtrl+IntlBackslash").is_some());
        assert!(!parse("CmdOrCtrl+IntlBackslash").is_some_and(|keys| recordable(&keys)));
        let saved = overrides(&[("rename", Some("CmdOrCtrl+IntlBackslash"))]);
        assert_eq!(sanitize(&saved), BTreeMap::new());
        assert!(validate(&saved).unwrap_err().contains("rename"));
    }

    /// Only the parse is held here: muda's macOS key function (`key_equivalent`) is crate-private.
    /// That the menu really takes them is for a check on screen.
    #[test]
    fn the_keypad_enter_insert_and_help_shortcuts_parse_and_are_recordable() {
        for keys in ["CmdOrCtrl+NumpadEnter", "Alt+Insert", "CmdOrCtrl+Help"] {
            assert!(parse(keys).is_some_and(|keys| recordable(&keys)), "{keys}");
            let saved = overrides(&[("rename", Some(keys))]);
            assert_eq!(validate(&saved), Ok(()), "{keys}");
            assert_eq!(sanitize(&saved), saved, "{keys}");
        }
    }

    /// A macOS menu fires their item on a main-row key too; the settings screen records the
    /// main-row key instead, or nothing, and a patch with one is refused. One read from a
    /// settings.json is moved to its twin first (`from_keypad`); ＋ and × have none and are dropped.
    #[test]
    fn the_other_keypad_keys_are_not_recordable() {
        for keys in [
            "CmdOrCtrl+Numpad1",
            "Alt+Numpad0",
            "CmdOrCtrl+NumpadAdd",
            "CmdOrCtrl+NumpadSubtract",
            "CmdOrCtrl+NumpadMultiply",
            "CmdOrCtrl+NumpadDivide",
            "CmdOrCtrl+NumpadDecimal",
            "CmdOrCtrl+NumpadEqual",
        ] {
            assert!(parse(keys).is_some(), "{keys}");
            assert!(!parse(keys).is_some_and(|keys| recordable(&keys)), "{keys}");
            let saved = overrides(&[("rename", Some(keys))]);
            assert_eq!(sanitize(&saved), BTreeMap::new(), "{keys}");
            assert!(validate(&saved).unwrap_err().contains("rename"), "{keys}");
        }
        // The main-row twin the screen records instead.
        let saved = overrides(&[("rename", Some("CmdOrCtrl+1"))]);
        assert_eq!(validate(&saved), Ok(()));
    }

    /// The build before the twins recorded the keypad key itself; its item fired on the main-row
    /// key anyway, so reading it as that key keeps what the shortcut does.
    #[test]
    fn a_saved_keypad_key_is_read_as_its_main_row_twin() {
        for (keys, twin) in [
            ("CmdOrCtrl+Numpad1", "CmdOrCtrl+1"),
            ("Alt+Shift+Numpad0", "Alt+Shift+0"),
            ("CmdOrCtrl+Numpad9", "CmdOrCtrl+9"),
            ("CmdOrCtrl+num5", "CmdOrCtrl+5"),
            ("CmdOrCtrl+NumpadSubtract", "CmdOrCtrl+-"),
            ("CmdOrCtrl+NumpadDecimal", "CmdOrCtrl+."),
            ("CmdOrCtrl+NumpadDivide", "CmdOrCtrl+/"),
            ("Ctrl+NumpadEqual", "Ctrl+="),
        ] {
            let moved = from_keypad(&overrides(&[("rename", Some(keys))]));
            assert_eq!(moved, overrides(&[("rename", Some(twin))]), "{keys}");
            assert!(same(moved["rename"].as_deref().unwrap(), twin), "{keys}");
            assert_eq!(sanitize(&moved), moved, "{keys}");
        }
        // No twin, or no keypad key: left as it was, for `sanitize` to judge.
        let saved = overrides(&[
            ("rename", Some("CmdOrCtrl+NumpadAdd")),
            ("save", Some("CmdOrCtrl+NumpadMultiply")),
            ("close-tab", Some("CmdOrCtrl+NumpadEnter")),
            ("new-memo", Some("CmdOrCtrl+K")),
            ("open-file", None),
            ("versions", Some("Cmd+++")),
        ]);
        assert_eq!(from_keypad(&saved), saved);
        assert_eq!(
            sanitize(&from_keypad(&saved)),
            overrides(&[
                ("close-tab", Some("CmdOrCtrl+NumpadEnter")),
                ("new-memo", Some("CmdOrCtrl+K")),
                ("open-file", None),
            ])
        );
    }

    /// Moved onto a key another command has, the moved override is settled as any clash is.
    #[test]
    fn a_keypad_key_moved_onto_a_taken_key_clashes_as_any_override() {
        // Between two overrides the one later in `COMMANDS` goes: 탭 닫기 after 이름 바꾸기….
        for saved in [
            overrides(&[
                ("rename", Some("CmdOrCtrl+1")),
                ("close-tab", Some("CmdOrCtrl+Numpad1")),
            ]),
            overrides(&[
                ("rename", Some("CmdOrCtrl+Numpad1")),
                ("close-tab", Some("CmdOrCtrl+1")),
            ]),
        ] {
            let kept = sanitize(&from_keypad(&saved));
            assert_eq!(kept.len(), 1, "{saved:?}");
            assert!(same(kept["rename"].as_deref().unwrap(), "CmdOrCtrl+1"));
            assert_eq!(
                shortcut_of(&kept, "close-tab").as_deref(),
                Some("CmdOrCtrl+W")
            );
        }
        // ⌃1 is 워크스페이스 1's, which no command may take.
        let saved = overrides(&[("rename", Some("Ctrl+Numpad1"))]);
        assert_eq!(sanitize(&from_keypad(&saved)), BTreeMap::new());
    }

    #[test]
    fn quit_is_fixed_and_cannot_be_rebound() {
        assert!(FIXED
            .iter()
            .any(|f| f.name == "Tote Notes 종료" && f.accelerator == "CmdOrCtrl+Q"));
        assert_eq!(QUIT_ACCELERATOR, "CmdOrCtrl+Q");
        assert!(COMMANDS.iter().all(|c| c.id != "quit"));
        // A settings.json from before: the entry is dropped as an unknown id.
        let saved = overrides(&[("quit", Some("CmdOrCtrl+Shift+Q"))]);
        assert_eq!(sanitize(&saved), BTreeMap::new());
        assert!(validate(&saved).unwrap_err().contains("quit"));
        // ⌘Q is not for another command to take.
        let saved = overrides(&[("rename", Some("CmdOrCtrl+Q"))]);
        assert_eq!(sanitize(&saved), BTreeMap::new());
        assert_eq!(shortcut_of(&saved, "rename"), None);
        assert!(validate(&saved).unwrap_err().contains("rename"));
    }

    #[test]
    fn a_patch_with_any_bad_entry_is_refused_naming_it() {
        assert_eq!(validate(&BTreeMap::new()), Ok(()));
        assert_eq!(
            validate(&overrides(&[
                ("rename", Some("CmdOrCtrl+K")),
                ("close-tab", None)
            ])),
            Ok(())
        );
        for (id, keys) in [
            ("save", Some("Cmd+++")),
            ("rename", Some("Ctrl+3")),
            ("nope", None),
        ] {
            let error = validate(&overrides(&[("close-tab", None), (id, keys)])).unwrap_err();
            assert!(error.contains(id), "{error}");
        }
    }

    #[test]
    fn effective_matches_todays_menu() {
        let expected: &[(&str, Option<&str>)] = &[
            ("check-updates", None),
            ("install-cli", None),
            ("new-memo", Some("CmdOrCtrl+N")),
            ("new-window", Some("Alt+CmdOrCtrl+N")),
            ("open-file", Some("CmdOrCtrl+O")),
            ("quick-open", Some("CmdOrCtrl+P")),
            ("save", Some("CmdOrCtrl+S")),
            ("import", None),
            ("rename", None),
            ("versions", None),
            ("reveal-backups", None),
            ("close-tab", Some("CmdOrCtrl+W")),
            ("close-window", Some("CmdOrCtrl+Shift+W")),
            ("open-workspace", Some("CmdOrCtrl+Shift+O")),
            ("new-workspace", Some("CmdOrCtrl+Shift+N")),
            ("find", Some("CmdOrCtrl+F")),
            ("replace", Some("Alt+CmdOrCtrl+F")),
            ("toggle-sidebar", Some("CmdOrCtrl+B")),
            ("search-workspace", Some("CmdOrCtrl+Shift+F")),
            ("split-pane", Some("CmdOrCtrl+\\")),
            ("split-pane-down", Some("CmdOrCtrl+Shift+\\")),
            ("focus-pane-left", Some("Alt+CmdOrCtrl+Left")),
            ("focus-pane-right", Some("Alt+CmdOrCtrl+Right")),
            ("focus-pane-up", Some("Alt+CmdOrCtrl+Up")),
            ("focus-pane-down", Some("Alt+CmdOrCtrl+Down")),
            ("next-tab", Some("CmdOrCtrl+Shift+]")),
            ("prev-tab", Some("CmdOrCtrl+Shift+[")),
            ("toggle-preview", Some("CmdOrCtrl+Shift+P")),
            ("toggle-wrap", Some("Alt+Z")),
            ("move-tab-to-new-window", None),
        ];
        let actual: Vec<(&str, Option<String>)> = effective(&BTreeMap::new())
            .into_iter()
            .map(|(command, keys)| (command.id, keys))
            .collect();
        let expected: Vec<(&str, Option<String>)> = expected
            .iter()
            .map(|(id, keys)| (*id, keys.map(str::to_string)))
            .collect();
        assert_eq!(actual, expected);
    }

    #[test]
    fn the_sidebar_toggle_is_cmd_b_in_the_view_menu() {
        let toggle = COMMANDS.iter().find(|c| c.id == "toggle-sidebar").unwrap();
        assert_eq!(toggle.label, "사이드바 접기/펼치기");
        assert_eq!(toggle.menu, "보기");
        assert_eq!(toggle.default, Some("CmdOrCtrl+B"));
        assert!(toggle.yields);
        assert_eq!(
            shortcut_of(&BTreeMap::new(), "toggle-sidebar"),
            Some("CmdOrCtrl+B".into())
        );
    }

    #[test]
    fn a_saved_cmd_b_keeps_its_command_and_the_sidebar_toggle_starts_with_none() {
        for id in ["rename", "new-memo"] {
            let saved = overrides(&[(id, Some("CmdOrCtrl+B"))]);
            assert_eq!(sanitize(&saved), saved, "{id}");
            assert_eq!(shortcut_of(&saved, id), Some("CmdOrCtrl+B".into()), "{id}");
            assert_eq!(shortcut_of(&saved, "toggle-sidebar"), None, "{id}");
            assert_eq!(validate(&saved), Ok(()), "{id}");
        }
    }

    #[test]
    fn a_saved_entry_of_the_sidebar_toggle_is_kept_beside_a_saved_cmd_b() {
        // No key of its own, or one: the entry is the person's and the default has nothing to give.
        for toggle in [None, Some("CmdOrCtrl+Shift+B")] {
            let saved = overrides(&[("toggle-sidebar", toggle), ("rename", Some("CmdOrCtrl+B"))]);
            assert_eq!(sanitize(&saved), saved, "{toggle:?}");
            assert_eq!(shortcut_of(&saved, "rename"), Some("CmdOrCtrl+B".into()));
            assert_eq!(
                shortcut_of(&saved, "toggle-sidebar"),
                toggle.map(str::to_string)
            );
            assert_eq!(validate(&saved), Ok(()));
        }
    }

    #[test]
    fn the_yield_reads_a_saved_key_by_its_keys_not_its_spelling() {
        for spelling in ["Cmd+B", "Super+B", "cmdorctrl+b"] {
            let saved = overrides(&[("rename", Some(spelling))]);
            assert_eq!(shortcut_of(&saved, "toggle-sidebar"), None, "{spelling}");
            assert_eq!(shortcut_of(&saved, "rename"), Some(spelling.into()));
        }
        // Another key is no reason to give way.
        let saved = overrides(&[("rename", Some("CmdOrCtrl+Shift+B"))]);
        assert_eq!(
            shortcut_of(&saved, "toggle-sidebar"),
            Some("CmdOrCtrl+B".into())
        );
    }

    #[test]
    fn the_table_says_which_command_gave_way_and_only_that_one() {
        let yielded = |saved: &BTreeMap<String, Option<String>>| -> Vec<String> {
            let json = serde_json::to_value(table(saved)).unwrap();
            json["commands"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|row| row.get("yielded").is_some())
                .map(|row| row["id"].as_str().unwrap().to_string())
                .collect()
        };
        assert!(yielded(&BTreeMap::new()).is_empty());
        assert_eq!(
            yielded(&overrides(&[("rename", Some("CmdOrCtrl+B"))])),
            ["toggle-sidebar"]
        );
        // An entry of its own, empty or not, is not giving way.
        for toggle in [None, Some("CmdOrCtrl+Shift+B")] {
            let saved = overrides(&[("toggle-sidebar", toggle), ("rename", Some("CmdOrCtrl+B"))]);
            assert!(yielded(&saved).is_empty(), "{toggle:?}");
        }
    }

    #[test]
    fn a_saved_shift_cmd_p_keeps_its_command_and_the_preview_toggle_starts_with_none() {
        for id in ["close-window", "rename"] {
            let saved = overrides(&[(id, Some("CmdOrCtrl+Shift+P"))]);
            assert_eq!(sanitize(&saved), saved, "{id}");
            assert_eq!(
                shortcut_of(&saved, id),
                Some("CmdOrCtrl+Shift+P".into()),
                "{id}"
            );
            assert_eq!(shortcut_of(&saved, "toggle-preview"), None, "{id}");
            assert_eq!(validate(&saved), Ok(()), "{id}");
            let json = serde_json::to_value(table(&saved)).unwrap();
            let gave_way: Vec<&str> = json["commands"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|row| row.get("yielded").is_some())
                .filter_map(|row| row["id"].as_str())
                .collect();
            assert_eq!(gave_way, ["toggle-preview"], "{id}");
        }
    }

    #[test]
    fn quick_open_is_cmd_p_in_the_file_menu_and_gives_its_default_way() {
        let quick = COMMANDS.iter().find(|c| c.id == "quick-open").unwrap();
        assert_eq!(quick.label, "빠른 열기…");
        assert_eq!(quick.menu, "파일");
        assert_eq!(quick.default, Some("CmdOrCtrl+P"));
        assert!(quick.yields);
        assert_eq!(
            shortcut_of(&BTreeMap::new(), "quick-open"),
            Some("CmdOrCtrl+P".into())
        );
    }

    /// A ⌘P saved for another command before this build had 빠른 열기… stays that command's.
    #[test]
    fn a_saved_cmd_p_keeps_its_command_and_quick_open_starts_with_none() {
        for id in ["rename", "toggle-preview"] {
            let saved = overrides(&[(id, Some("CmdOrCtrl+P"))]);
            assert_eq!(sanitize(&saved), saved, "{id}");
            assert_eq!(validate(&saved), Ok(()), "{id}");
            assert_eq!(shortcut_of(&saved, id), Some("CmdOrCtrl+P".into()), "{id}");
            assert_eq!(shortcut_of(&saved, "quick-open"), None, "{id}");
        }
        // Its own entry, or another key elsewhere: no reason to give way.
        let saved = overrides(&[("quick-open", Some("CmdOrCtrl+Shift+K"))]);
        assert_eq!(
            shortcut_of(&saved, "quick-open"),
            Some("CmdOrCtrl+Shift+K".into())
        );
        let saved = overrides(&[("rename", Some("CmdOrCtrl+Shift+P"))]);
        assert_eq!(
            shortcut_of(&saved, "quick-open"),
            Some("CmdOrCtrl+P".into())
        );
    }

    #[test]
    fn the_wrap_toggle_is_option_z_in_the_view_menu_and_gives_way_to_a_saved_key() {
        let wrap = COMMANDS.iter().find(|c| c.id == "toggle-wrap").unwrap();
        assert_eq!((wrap.label, wrap.menu), ("줄 바꿈", "보기"));
        assert_eq!(wrap.default, Some("Alt+Z"));
        assert!(wrap.yields);
        // No other default and no fixed key is ⌥Z.
        let effective = effective(&BTreeMap::new());
        let taken: Vec<&str> = effective
            .iter()
            .filter(|(_, keys)| keys.as_deref() == Some("Alt+Z"))
            .map(|(command, _)| command.id)
            .collect();
        assert_eq!(taken, ["toggle-wrap"]);
        assert!(FIXED.iter().all(|f| f.accelerator != "Alt+Z"));
        // Someone who saved ⌥Z for another command keeps it; 줄 바꿈 starts with no key.
        let saved = overrides(&[("rename", Some("Alt+Z"))]);
        assert_eq!(shortcut_of(&saved, "toggle-wrap"), None);
        assert_eq!(shortcut_of(&saved, "rename"), Some("Alt+Z".into()));
    }

    #[test]
    fn find_and_replace_keep_the_editors_keys_and_give_way_to_a_saved_one() {
        let named = |id: &str| COMMANDS.iter().find(|c| c.id == id).unwrap();
        let find = named("find");
        assert_eq!((find.label, find.menu), ("찾기…", "편집"));
        let replace = named("replace");
        assert_eq!((replace.label, replace.menu), ("바꾸기…", "편집"));
        // Someone who gave ⌘F to another command before 찾기 was one keeps it.
        let saved = overrides(&[("rename", Some("CmdOrCtrl+F"))]);
        assert_eq!(shortcut_of(&saved, "rename"), Some("CmdOrCtrl+F".into()));
        assert_eq!(shortcut_of(&saved, "find"), None);
    }

    #[test]
    fn only_the_commands_that_came_after_saved_keys_give_their_defaults_way() {
        let yielding: Vec<&str> = COMMANDS.iter().filter(|c| c.yields).map(|c| c.id).collect();
        assert_eq!(
            yielding,
            [
                "quick-open",
                "find",
                "replace",
                "toggle-sidebar",
                "toggle-preview",
                "toggle-wrap"
            ]
        );
    }

    #[test]
    fn the_table_marks_only_the_yielding_defaults() {
        let json = serde_json::to_value(table(&BTreeMap::new())).unwrap();
        let marked: Vec<(&str, &serde_json::Value)> = json["commands"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|row| Some((row["id"].as_str()?, row.get("yields")?)))
            .collect();
        let yes = serde_json::Value::Bool(true);
        assert_eq!(
            marked,
            [
                ("quick-open", &yes),
                ("find", &yes),
                ("replace", &yes),
                ("toggle-sidebar", &yes),
                ("toggle-preview", &yes),
                ("toggle-wrap", &yes)
            ]
        );
    }

    /// `src/backend/fake-shortcuts.test.ts` holds the fake backend's table against this file.
    /// `UPDATE_FIXTURES=1 cargo test` writes it anew.
    #[test]
    fn the_shortcut_table_fixture_is_current() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/shortcut-table.json");
        let current = serde_json::to_string_pretty(&table(&BTreeMap::new())).unwrap() + "\n";
        if std::env::var_os("UPDATE_FIXTURES").is_some() {
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, &current).unwrap();
        }
        let saved = std::fs::read_to_string(&path).unwrap_or_default();
        assert!(
            saved == current,
            "{} is stale: run `UPDATE_FIXTURES=1 cargo test` in src-tauri",
            path.display()
        );
    }

    #[test]
    fn every_built_in_shortcut_parses_is_recordable_and_none_is_taken_twice() {
        let all: Vec<&str> = COMMANDS
            .iter()
            .filter_map(|c| c.default)
            .chain(FIXED.iter().map(|f| f.accelerator))
            .collect();
        for (i, a) in all.iter().enumerate() {
            assert!(parse(a).is_some_and(|a| recordable(&a)), "{a}");
            for b in &all[i + 1..] {
                assert!(!same(a, b), "{a} and {b}");
            }
        }
        assert!(COMMANDS.iter().all(|c| c.id != "settings"));
    }
}
