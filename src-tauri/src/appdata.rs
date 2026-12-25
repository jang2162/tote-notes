//! This device's own files, outside every workspace (spec 「워크스페이스와 데이터 모델」): the device
//! ID, settings, and which workspace windows to reopen. Where they live is decided here and
//! nowhere else.

use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::global_shortcuts;
use crate::persist::{read_json_file, set_aside, write_json, JsonFile};
use crate::shortcuts;
use crate::workspace::id::is_id;

#[derive(Clone, Debug, PartialEq)]
pub struct AppPaths {
    pub data_dir: PathBuf,
    pub default_workspace_root: PathBuf,
    /// The default root until 0.1.0, as `settings.json` would name it (`~/Tote`, debug
    /// `~/Tote-dev`): `pin_legacy_root` keeps it for the person who has workspaces there. `None`
    /// under `TOTE_DATA_DIR`, whose root never moved.
    pub legacy_workspace_root: Option<PathBuf>,
}

impl AppPaths {
    /// `TOTE_DATA_DIR` moves everything for one run — workspaces included — so tests and smoke
    /// checks never touch real notes. Debug builds use `tote-dev` and `~/.tote-dev` so a
    /// development run never touches the notes of an installed tote. A `TOTE_DATA_DIR` that is empty or
    /// relative gives `None` instead of falling back: it would land in the working folder, or in
    /// the development folder the override exists to avoid.
    pub fn resolve() -> Option<AppPaths> {
        AppPaths::from_parts(
            std::env::var_os("TOTE_DATA_DIR").map(PathBuf::from),
            dirs::data_dir(),
            dirs::home_dir(),
            cfg!(debug_assertions),
        )
    }

    pub fn from_parts(
        override_dir: Option<PathBuf>,
        os_data_dir: Option<PathBuf>,
        home: Option<PathBuf>,
        debug: bool,
    ) -> Option<AppPaths> {
        if let Some(dir) = override_dir {
            if !dir.is_absolute() {
                return None;
            }
            return Some(AppPaths {
                default_workspace_root: dir.join("workspaces"),
                data_dir: dir,
                legacy_workspace_root: None,
            });
        }
        let suffix = if debug { "-dev" } else { "" };
        Some(AppPaths {
            data_dir: os_data_dir?.join(format!("tote{suffix}")),
            default_workspace_root: home?.join(format!(".tote{suffix}")),
            legacy_workspace_root: Some(PathBuf::from(format!("~/Tote{suffix}"))),
        })
    }

    pub fn machine_file(&self) -> PathBuf {
        self.data_dir.join("machine.json")
    }

    pub fn settings_file(&self) -> PathBuf {
        self.data_dir.join("settings.json")
    }

    /// Extensions the person installed, one folder per `<id>@<version>` (spec 「설치와 로딩」).
    pub fn extensions_dir(&self) -> PathBuf {
        self.data_dir.join("extensions")
    }

    pub fn launch_file(&self) -> PathBuf {
        self.data_dir.join("state.json")
    }

    pub fn buffers_dir(&self) -> PathBuf {
        self.data_dir.join("buffers")
    }

    /// Text piped into `tote -`, parked until the app turns it into a memo.
    pub fn inbox_dir(&self) -> PathBuf {
        self.data_dir.join("inbox")
    }

    /// Workspace snapshots, one folder per workspace ID (spec 「백업」).
    pub fn backups_dir(&self) -> PathBuf {
        self.data_dir.join("backups")
    }

    /// Timing marks of a measurement run (`TOTE_PERF=1`, src/perf.rs).
    pub fn perf_log(&self) -> PathBuf {
        self.data_dir.join("perf.jsonl")
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Machine {
    pub version: u32,
    pub device_id: String,
    pub device_name: String,
}

impl Machine {
    /// The device ID is made once and kept: sessions and external-file tabs are keyed by it, so a
    /// new ID makes this device forget its tabs in every workspace.
    pub fn load_or_create(
        path: &Path,
        device_name: impl FnOnce() -> String,
    ) -> io::Result<Machine> {
        Machine::load_or_create_with_aside(path, device_name).map(|(machine, _)| machine)
    }

    /// `load_or_create`, with where a file that did not parse went (`read_json_file`): the ID made
    /// in its place is a new one, so the caller has the tabs forgotten to tell the person about.
    /// A device ID that is not a UUID — never one tote made, and it names a file
    /// (`session::session_file`) — is taken as a file that did not parse.
    pub fn load_or_create_with_aside(
        path: &Path,
        device_name: impl FnOnce() -> String,
    ) -> io::Result<(Machine, Option<PathBuf>)> {
        let aside = match read_json_file::<Machine>(path)? {
            JsonFile::Read(machine) if is_id(&machine.device_id) => return Ok((machine, None)),
            JsonFile::Read(_) => Some(set_aside(path)?),
            JsonFile::Missing => None,
            JsonFile::SetAside(aside) => Some(aside),
        };
        let machine = Machine {
            version: 1,
            device_id: uuid::Uuid::new_v4().to_string(),
            device_name: device_name(),
        };
        write_json(path, &machine)?;
        Ok((machine, aside))
    }
}

/// The name people know this Mac by (System Settings › General › Sharing), else the host name.
pub fn device_name() -> String {
    #[cfg(target_os = "macos")]
    if let Some(name) = command_output("scutil", &["--get", "ComputerName"]) {
        return name;
    }
    command_output("hostname", &[]).unwrap_or_else(|| "unknown".into())
}

fn command_output(program: &str, args: &[&str]) -> Option<String> {
    let out = std::process::Command::new(program)
        .args(args)
        .output()
        .ok()?;
    let text = String::from_utf8(out.stdout).ok()?.trim().to_string();
    (out.status.success() && !text.is_empty()).then_some(text)
}

/// `settings.json`. A newer build's file still opens, and what it wrote stays in the file through a
/// save from this one (`Unknown`).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace_root: Option<PathBuf>,
    #[serde(default, deserialize_with = "lenient")]
    pub theme: ThemeSettings,
    #[serde(default, deserialize_with = "lenient")]
    pub extensions: ExtensionSettings,
    #[serde(default, deserialize_with = "lenient")]
    pub editor: EditorSettings,
    #[serde(default, deserialize_with = "lenient")]
    pub updates: UpdateSettings,
    #[serde(default, deserialize_with = "lenient")]
    pub sidebar: SidebarSettings,
    #[serde(default, deserialize_with = "lenient")]
    pub trash: TrashSettings,
    /// Command id → the shortcut it has instead of its default, `None` for none (src/shortcuts.rs).
    #[serde(
        default,
        deserialize_with = "shortcut_overrides",
        skip_serializing_if = "BTreeMap::is_empty"
    )]
    pub shortcuts: BTreeMap<String, Option<String>>,
    /// Global command id → the shortcut it has instead of its default, `None` for none
    /// (src/global_shortcuts.rs). Entries that clash with an app command's key are dropped once
    /// both maps are read (`load_with_aside`).
    #[serde(
        default,
        deserialize_with = "global_shortcut_overrides",
        skip_serializing_if = "BTreeMap::is_empty"
    )]
    pub global_shortcuts: BTreeMap<String, Option<String>>,
    #[serde(default, deserialize_with = "lenient")]
    pub tray: TraySettings,
    #[serde(flatten)]
    pub unknown: Unknown,
}

/// The menu bar icon (src/app/tray.rs): off unless the person turns it on, so an update alone does
/// not put one in the menu bar.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TraySettings {
    #[serde(deserialize_with = "lenient")]
    pub visible: bool,
    #[serde(flatten)]
    pub unknown: Unknown,
}

/// The fields of a settings object this build does not know — a newer build's — held as written
/// and written again, the way `ThemeSettings::light` is: a save here would otherwise take them from
/// the file. Each object keeps its own, so `editor.ligatures` survives as `sync` does.
pub type Unknown = BTreeMap<String, serde_json::Value>;

/// A field whose value has the wrong shape (a hand-edit typo) falls back to its default instead of
/// failing the whole file, which `read_json` would set aside — taking `workspaceRoot` with it.
pub(crate) fn lenient<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    D: serde::Deserializer<'de>,
    T: serde::de::DeserializeOwned + Default,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(serde_json::from_value(value).unwrap_or_default())
}

/// The saved shortcut overrides, each entry judged on its own: one that is not a string or `null`,
/// or that `shortcuts::sanitize` drops, goes and the rest stay. Kept in memory as read, a bad
/// entry would ride along in every patch the settings screen makes and get each one refused. A
/// keypad key an older build recorded is read as its main-row twin first (`shortcuts::from_keypad`).
fn shortcut_overrides<'de, D>(deserializer: D) -> Result<BTreeMap<String, Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let entries: BTreeMap<String, serde_json::Value> = lenient(deserializer)?;
    let saved = entries
        .into_iter()
        .filter_map(|(id, keys)| match keys {
            serde_json::Value::Null => Some((id, None)),
            serde_json::Value::String(keys) => Some((id, Some(keys))),
            _ => None,
        })
        .collect();
    Ok(shortcuts::sanitize(&shortcuts::from_keypad(&saved)))
}

/// The saved global shortcut overrides, each entry judged on its own as `shortcut_overrides` judges
/// the app's, against no app overrides yet: `load_with_aside` judges them again once both are read.
fn global_shortcut_overrides<'de, D>(
    deserializer: D,
) -> Result<BTreeMap<String, Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let entries: BTreeMap<String, serde_json::Value> = lenient(deserializer)?;
    let saved = entries
        .into_iter()
        .filter_map(|(id, keys)| match keys {
            serde_json::Value::Null => Some((id, None)),
            serde_json::Value::String(keys) => Some((id, Some(keys))),
            _ => None,
        })
        .collect();
    Ok(global_shortcuts::sanitize(&saved, &BTreeMap::new()))
}

/// Which theme the app draws with (spec 「테마」): a mode's bundled default, or one theme picked.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct ThemeSettings {
    #[serde(default, deserialize_with = "lenient")]
    pub mode: ThemeChoice,
    /// The theme an older build let each appearance pick. Nothing reads them;
    /// they are kept as written, so a save does not take them from the file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub light: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dark: Option<serde_json::Value>,
    #[serde(flatten)]
    pub unknown: Unknown,
}

/// Whether the app follows the OS appearance or keeps one (`ThemeMode` in src/backend/types.ts).
/// Light or dark, the app's native appearance is forced to match (src/app/appearance.rs).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThemeMode {
    #[default]
    Auto,
    Light,
    Dark,
}

/// What the 「테마」 picker holds (`ThemeChoice` in src/backend/types.ts): a mode, or one theme of
/// the registry drawn whatever the OS appearance (theme picker spec 「데이터·저장」). A picked theme
/// the registry no longer has draws as auto, and stays saved for when its extension is back.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ThemeChoice {
    Mode(ThemeMode),
    Theme(ThemeRef),
}

impl Default for ThemeChoice {
    fn default() -> Self {
        Self::Mode(ThemeMode::Auto)
    }
}

/// A theme by its extension's id and its own label: a manifest's themes have no id of their own.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ThemeRef {
    pub extension: String,
    pub label: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionSettings {
    /// IDs of user-installed extensions switched off; bundled ones cannot be.
    #[serde(default, deserialize_with = "lenient")]
    pub disabled: Vec<String>,
    /// Which side wins when two extensions claim one file extension (spec 「설치와 로딩」).
    #[serde(default, deserialize_with = "lenient")]
    pub precedence: Precedence,
    #[serde(flatten)]
    pub unknown: Unknown,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct EditorSettings {
    #[serde(deserialize_with = "lenient_on")]
    pub line_numbers: bool,
    /// Within `FONT_SIZES`, however it was written.
    #[serde(deserialize_with = "font_size")]
    pub font_size: u8,
    /// A CSS font family; empty is the bundled default.
    #[serde(deserialize_with = "lenient")]
    pub font_family: String,
    /// Soft wrap, which a line over the wrap limit turns off in its tab whatever this says
    /// (`WRAP_LIMIT` in src/app/docs.ts).
    #[serde(deserialize_with = "lenient_on")]
    pub wrap: bool,
    #[serde(deserialize_with = "lenient")]
    pub indent: Indent,
    /// The character count in the status bar; off by default so an update leaves the bar as it was.
    #[serde(deserialize_with = "lenient")]
    pub char_count: bool,
    /// The fold markers beside the line numbers; the fold keys work either way.
    #[serde(deserialize_with = "lenient_on")]
    pub fold_gutter: bool,
    #[serde(flatten)]
    pub unknown: Unknown,
}

/// What Tab and the automatic indentation put in (`EditorIndent` in src/backend/types.ts). Two
/// spaces is what CodeMirror did before there was a setting.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Indent {
    #[default]
    #[serde(rename = "spaces-2")]
    Spaces2,
    #[serde(rename = "spaces-4")]
    Spaces4,
    Tab,
}

/// The update check at launch (src/app/update.rs); off, tote sends nothing to github.com unless
/// the person picks 「업데이트 확인…」.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct UpdateSettings {
    #[serde(deserialize_with = "lenient_on")]
    pub auto_check: bool,
    /// Which releases every check looks at, the menu's too.
    #[serde(deserialize_with = "lenient")]
    pub channel: UpdateChannel,
    #[serde(flatten)]
    pub unknown: Unknown,
}

impl Default for UpdateSettings {
    fn default() -> Self {
        UpdateSettings {
            auto_check: true,
            channel: UpdateChannel::Stable,
            unknown: Unknown::new(),
        }
    }
}

/// Which releases an update may be (`UpdateChannel` in src/backend/types.ts). A value this build
/// does not know reads as stable: nobody gets a preview they did not pick.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UpdateChannel {
    #[default]
    Stable,
    /// `vX.Y.Z-preview.N` as well: the highest version of the two kinds.
    Preview,
}

/// The sidebar's memo list (spec 2026-10-30): one order for every window and workspace.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SidebarSettings {
    /// A second line under each memo's name with the start of its text.
    #[serde(deserialize_with = "lenient_on")]
    pub preview: bool,
    #[serde(deserialize_with = "lenient")]
    pub sort: SortOrder,
    #[serde(flatten)]
    pub unknown: Unknown,
}

impl Default for SidebarSettings {
    fn default() -> Self {
        SidebarSettings {
            preview: true,
            sort: SortOrder::default(),
            unknown: Unknown::new(),
        }
    }
}

/// The trash's automatic emptying (memo trash spec 「자동 비우기」): one setting for every workspace.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TrashSettings {
    /// Memos trashed more than this many days ago go for good; `None` keeps them. Written as
    /// `null` when off, since a missing value is the default.
    #[serde(deserialize_with = "retention_days")]
    pub retention_days: Option<u32>,
    #[serde(flatten)]
    pub unknown: Unknown,
}

const DEFAULT_RETENTION_DAYS: u32 = 60;
const MAX_RETENTION_DAYS: u32 = 3650;

impl Default for TrashSettings {
    fn default() -> Self {
        TrashSettings {
            retention_days: Some(DEFAULT_RETENTION_DAYS),
            unknown: Unknown::new(),
        }
    }
}

/// `null` is off; a number is held to 1–3650, nothing (0 or less) being off; anything else is the
/// default.
fn retention_days<'de, D>(deserializer: D) -> Result<Option<u32>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(match serde_json::Value::deserialize(deserializer)? {
        serde_json::Value::Null => None,
        value => value
            .as_f64()
            .map_or(Some(DEFAULT_RETENTION_DAYS), clamp_retention_days),
    })
}

/// A patch's days, held to the range the way a hand-edited file's are; `null` is off. Not a
/// number is refused.
fn patch_retention_days<'de, D>(deserializer: D) -> Result<Option<Option<u32>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Option::<f64>::deserialize(deserializer).map(|days| Some(days.and_then(clamp_retention_days)))
}

fn clamp_retention_days(days: f64) -> Option<u32> {
    let days = days.round();
    (days >= 1.0).then(|| days.min(f64::from(MAX_RETENTION_DAYS)) as u32)
}

/// The memo list's order (`MemoSort` in src/backend/types.ts).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SortOrder {
    #[default]
    ModifiedDesc,
    ModifiedAsc,
    ViewedDesc,
    ViewedAsc,
    NameAsc,
    NameDesc,
}

const DEFAULT_FONT_SIZE: u8 = 14;
const FONT_SIZES: std::ops::RangeInclusive<u8> = 11..=24;

impl Default for EditorSettings {
    fn default() -> Self {
        EditorSettings {
            line_numbers: true,
            font_size: DEFAULT_FONT_SIZE,
            font_family: String::new(),
            wrap: true,
            indent: Indent::default(),
            char_count: false,
            fold_gutter: true,
            unknown: Unknown::new(),
        }
    }
}

/// `lenient` for a switch that is on by default.
fn lenient_on<'de, D>(deserializer: D) -> Result<bool, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(serde_json::Value::deserialize(deserializer)?
        .as_bool()
        .unwrap_or(true))
}

/// A number out of range goes to the nearer end; anything but a number is the default.
fn font_size<'de, D>(deserializer: D) -> Result<u8, D::Error>
where
    D: serde::Deserializer<'de>,
{
    Ok(serde_json::Value::deserialize(deserializer)?
        .as_f64()
        .map_or(DEFAULT_FONT_SIZE, clamp_font_size))
}

/// A patch's size, held to the range the way a hand-edited file's is. Not a number is refused.
fn patch_font_size<'de, D>(deserializer: D) -> Result<Option<u8>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    f64::deserialize(deserializer).map(|size| Some(clamp_font_size(size)))
}

fn clamp_font_size(size: f64) -> u8 {
    let (min, max) = (*FONT_SIZES.start(), *FONT_SIZES.end());
    size.round().clamp(f64::from(min), f64::from(max)) as u8
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Precedence {
    #[default]
    User,
    Bundled,
}

/// A change to some settings fields, as one settings screen makes it. Only the fields it names
/// are written, so two windows changing different fields at once keep both changes; writing
/// whole settings would put back whatever the other window had just changed.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    #[serde(default, deserialize_with = "double_option")]
    pub workspace_root: Option<Option<PathBuf>>,
    #[serde(default)]
    pub theme_mode: Option<ThemeChoice>,
    #[serde(default)]
    pub precedence: Option<Precedence>,
    #[serde(default)]
    pub editor_line_numbers: Option<bool>,
    #[serde(default, deserialize_with = "patch_font_size")]
    pub editor_font_size: Option<u8>,
    #[serde(default)]
    pub editor_font_family: Option<String>,
    #[serde(default)]
    pub editor_wrap: Option<bool>,
    #[serde(default)]
    pub editor_indent: Option<Indent>,
    #[serde(default)]
    pub editor_char_count: Option<bool>,
    #[serde(default)]
    pub editor_fold_gutter: Option<bool>,
    #[serde(default)]
    pub updates_auto_check: Option<bool>,
    #[serde(default)]
    pub updates_channel: Option<UpdateChannel>,
    #[serde(default)]
    pub sidebar_preview: Option<bool>,
    #[serde(default)]
    pub sidebar_sort: Option<SortOrder>,
    /// `null` turns the automatic emptying off.
    #[serde(default, deserialize_with = "patch_retention_days")]
    pub trash_retention_days: Option<Option<u32>>,
    /// The whole map: what is not in it goes back to its default.
    #[serde(default)]
    pub shortcuts: Option<BTreeMap<String, Option<String>>>,
    /// The saved map `shortcuts` was made from. A patch whose `shortcuts` came from a table
    /// another window has changed since is refused, whatever else it names.
    #[serde(default)]
    pub shortcuts_expected: Option<BTreeMap<String, Option<String>>>,
    /// The whole global map: what is not in it goes back to its default.
    #[serde(default)]
    pub global_shortcuts: Option<BTreeMap<String, Option<String>>>,
    #[serde(default)]
    pub tray_visible: Option<bool>,
}

/// What `apply` says when `shortcuts_expected` is not the saved map; the settings screen tells
/// it from the other refusals by this text.
pub const SHORTCUTS_CHANGED: &str = "shortcuts changed";

/// A key that is present, `null` included, becomes `Some`; a missing key stays `None` through
/// `#[serde(default)]`. That is what tells "clear it" from "leave it".
fn double_option<'de, D, T>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}

impl SettingsPatch {
    /// Refuses the whole patch, changing nothing, when its shortcuts break a rule
    /// (`shortcuts::validate`) or were made from a map that is no longer the saved one.
    pub fn apply(&self, settings: &mut Settings) -> Result<(), String> {
        if let Some(expected) = &self.shortcuts_expected {
            if shortcuts::without_defaults(expected)
                != shortcuts::without_defaults(&settings.shortcuts)
            {
                return Err(SHORTCUTS_CHANGED.into());
            }
        }
        if let Some(overrides) = &self.shortcuts {
            shortcuts::validate(overrides)?;
        }
        if self.shortcuts.is_some() || self.global_shortcuts.is_some() {
            global_shortcuts::validate(
                self.global_shortcuts
                    .as_ref()
                    .unwrap_or(&settings.global_shortcuts),
                self.shortcuts.as_ref().unwrap_or(&settings.shortcuts),
            )?;
        }
        if let Some(root) = &self.workspace_root {
            settings.workspace_root = root.clone();
        }
        if let Some(mode) = &self.theme_mode {
            settings.theme.mode = mode.clone();
        }
        if let Some(precedence) = self.precedence {
            settings.extensions.precedence = precedence;
        }
        if let Some(on) = self.editor_line_numbers {
            settings.editor.line_numbers = on;
        }
        if let Some(size) = self.editor_font_size {
            settings.editor.font_size = size.clamp(*FONT_SIZES.start(), *FONT_SIZES.end());
        }
        if let Some(family) = &self.editor_font_family {
            settings.editor.font_family = family.clone();
        }
        if let Some(on) = self.editor_wrap {
            settings.editor.wrap = on;
        }
        if let Some(indent) = self.editor_indent {
            settings.editor.indent = indent;
        }
        if let Some(on) = self.editor_char_count {
            settings.editor.char_count = on;
        }
        if let Some(on) = self.editor_fold_gutter {
            settings.editor.fold_gutter = on;
        }
        if let Some(on) = self.updates_auto_check {
            settings.updates.auto_check = on;
        }
        if let Some(channel) = self.updates_channel {
            settings.updates.channel = channel;
        }
        if let Some(on) = self.sidebar_preview {
            settings.sidebar.preview = on;
        }
        if let Some(sort) = self.sidebar_sort {
            settings.sidebar.sort = sort;
        }
        if let Some(days) = self.trash_retention_days {
            settings.trash.retention_days = days;
        }
        if let Some(overrides) = &self.shortcuts {
            settings.shortcuts = overrides.clone();
        }
        if let Some(overrides) = &self.global_shortcuts {
            settings.global_shortcuts = overrides.clone();
        }
        if let Some(on) = self.tray_visible {
            settings.tray.visible = on;
        }
        Ok(())
    }
}

impl Settings {
    pub fn load(path: &Path) -> io::Result<Settings> {
        Settings::load_with_aside(path).map(|(settings, _)| settings)
    }

    /// `load`, with where a file that did not parse went (`read_json_file`): the defaults in its
    /// place move the workspace root, so the caller has that to tell the person about.
    pub fn load_with_aside(path: &Path) -> io::Result<(Settings, Option<PathBuf>)> {
        Ok(match read_json_file::<Settings>(path)? {
            JsonFile::Read(mut settings) => {
                // A global key an app command has: the app command's stays (global shortcuts spec
                // 「데이터·저장」).
                settings.global_shortcuts =
                    global_shortcuts::sanitize(&settings.global_shortcuts, &settings.shortcuts);
                (settings, None)
            }
            JsonFile::Missing => (Settings::default(), None),
            JsonFile::SetAside(aside) => (Settings::default(), Some(aside)),
        })
    }

    pub fn save(&self, path: &Path) -> io::Result<()> {
        write_json(path, self)
    }

    pub fn workspace_root(&self, paths: &AppPaths) -> PathBuf {
        self.workspace_root_with_home(paths, dirs::home_dir().as_deref())
    }

    /// The configured root with a leading `~` expanded (people edit this file by hand). A relative
    /// path is taken from home: the app's working folder is usually `/`, so `Notes` would
    /// otherwise become `/Notes`. Without a known home the path is returned as it is.
    pub fn workspace_root_with_home(&self, paths: &AppPaths, home: Option<&Path>) -> PathBuf {
        // An empty path would make `home.join("")` the home folder itself the workspace root.
        let Some(root) = self
            .workspace_root
            .as_ref()
            .filter(|r| !r.as_os_str().is_empty())
        else {
            return paths.default_workspace_root.clone();
        };
        match (root.strip_prefix("~"), home) {
            (Ok(rest), Some(home)) => home.join(rest),
            (Err(_), Some(home)) if root.is_relative() => home.join(root),
            _ => root.clone(),
        }
    }
}

const RECENT_LIMIT: usize = 20;

/// `state.json`: what to reopen at the next launch and which workspace was used last.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchState {
    /// Workspace windows open when tote last quit, in the order they were opened: one entry per
    /// window, so a workspace shown in two windows is listed twice.
    #[serde(default)]
    pub open_windows: Vec<PathBuf>,
    /// Workspaces by last use, most recent first.
    #[serde(default)]
    pub recent: Vec<PathBuf>,
    /// `pin_legacy_root` has run: once, so a root the person clears afterwards stays the default.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub legacy_root_checked: bool,
}

/// `path` as a person writes it in `settings.json`: under home as `~/…`.
pub fn shown_from_home(path: &Path, home: Option<&Path>) -> String {
    match home.and_then(|home| path.strip_prefix(home).ok()) {
        Some(rest) if rest.as_os_str().is_empty() => "~".into(),
        Some(rest) => format!("~/{}", rest.display()),
        None => path.display().to_string(),
    }
}

/// Until 0.1.0 an unset `workspaceRoot` meant `~/Tote`; now it means `~/.tote`. On the first launch
/// that knows this, settings that leave the root unset while the old folder holds a workspace (and
/// the new one none) get the old root written in, so the person's memos stay where tote looks.
/// Returns whether `settings` changed; `launch` is marked checked either way, and the caller keeps
/// the mark only once the settings are saved.
pub fn pin_legacy_root(
    settings: &mut Settings,
    launch: &mut LaunchState,
    paths: &AppPaths,
    home: Option<&Path>,
) -> bool {
    if launch.legacy_root_checked {
        return false;
    }
    launch.legacy_root_checked = true;
    let Some(legacy) = legacy_root_to_pin(settings, paths, home) else {
        return false;
    };
    settings.workspace_root = Some(legacy);
    true
}

/// The old root `pin_legacy_root` writes into `settings`, if any, deciding only: the `tote`
/// command, which must not write the settings, uses it to look where the app will once launched.
pub fn legacy_root_to_pin(
    settings: &Settings,
    paths: &AppPaths,
    home: Option<&Path>,
) -> Option<PathBuf> {
    let unset = settings
        .workspace_root
        .as_ref()
        .is_none_or(|root| root.as_os_str().is_empty());
    let legacy = paths.legacy_workspace_root.clone().filter(|_| unset)?;
    let old = Settings {
        workspace_root: Some(legacy.clone()),
        ..Settings::default()
    };
    let holds = |root: &Path| !crate::workspace::Workspace::list(root).is_empty();
    (may_hold_workspaces(&old.workspace_root_with_home(paths, home))
        && !holds(&paths.default_workspace_root))
    .then_some(legacy)
}

/// Whether the old root has workspaces, or is there (as a link too) but cannot be read this time
/// — a volume not yet mounted, a read the system refuses. Those cannot be ruled out, and the root
/// was the old default anyway, so writing it in only keeps what tote did before. The same goes
/// for a workspace in a root that reads.
fn may_hold_workspaces(root: &Path) -> bool {
    if std::fs::symlink_metadata(root).is_err() {
        return false;
    }
    match std::fs::read_dir(root) {
        Ok(entries) => {
            !crate::workspace::Workspace::list(root).is_empty()
                || entries
                    .filter_map(Result::ok)
                    .filter(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
                    .any(|entry| cannot_be_read_now(&entry.path()))
        }
        Err(err) => err.kind() != io::ErrorKind::NotADirectory,
    }
}

/// An entry of a root that reads, which may be a workspace not readable this time: a link whose
/// target is gone, or one whose `workspace.json` the system will not look up. A file, or a folder
/// without one, is not.
fn cannot_be_read_now(entry: &Path) -> bool {
    if std::fs::metadata(entry).is_err() {
        return true;
    }
    let file = entry
        .join(crate::workspace::TOTE_DIR)
        .join("workspace.json");
    std::fs::metadata(file).is_err_and(|err| {
        !matches!(
            err.kind(),
            io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
        )
    })
}

impl LaunchState {
    pub fn load(path: &Path) -> io::Result<LaunchState> {
        LaunchState::load_with_aside(path).map(|(launch, _)| launch)
    }

    /// `load`, with where a file that did not parse went (`read_json_file`): the windows it listed
    /// do not come back, so the caller has that to tell the person about.
    pub fn load_with_aside(path: &Path) -> io::Result<(LaunchState, Option<PathBuf>)> {
        Ok(match read_json_file(path)? {
            JsonFile::Read(launch) => (launch, None),
            JsonFile::Missing => (LaunchState::default(), None),
            JsonFile::SetAside(aside) => (LaunchState::default(), Some(aside)),
        })
    }

    pub fn save(&self, path: &Path) -> io::Result<()> {
        write_json(path, self)
    }

    pub fn touch(&mut self, workspace: &Path) {
        self.recent.retain(|p| p != workspace);
        self.recent.insert(0, workspace.to_path_buf());
        self.recent.truncate(RECENT_LIMIT);
    }

    /// A window on `workspace` opened.
    pub fn add_open(&mut self, workspace: &Path) {
        self.open_windows.push(workspace.to_path_buf());
    }

    /// A window on `workspace` closed: one entry goes, the workspace's other windows stay.
    pub fn remove_open(&mut self, workspace: &Path) {
        if let Some(at) = self.open_windows.iter().position(|p| p == workspace) {
            self.open_windows.remove(at);
        }
    }

    /// A window switched from the workspace `from` to `to`: the first entry of `from` becomes `to`
    /// where it stands, so the windows keep their order.
    pub fn switch_open(&mut self, from: &Path, to: &Path) {
        if let Some(entry) = self.open_windows.iter_mut().find(|p| *p == from) {
            *entry = to.to_path_buf();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn an_override_dir_holds_everything() {
        let paths = AppPaths::from_parts(
            Some("/tmp/t".into()),
            Some("/os".into()),
            Some("/home".into()),
            false,
        )
        .unwrap();
        assert_eq!(paths.data_dir, PathBuf::from("/tmp/t"));
        assert_eq!(
            paths.default_workspace_root,
            PathBuf::from("/tmp/t/workspaces")
        );
        assert_eq!(paths.launch_file(), PathBuf::from("/tmp/t/state.json"));
        assert_eq!(paths.machine_file(), PathBuf::from("/tmp/t/machine.json"));
        assert_eq!(paths.settings_file(), PathBuf::from("/tmp/t/settings.json"));
        assert_eq!(paths.buffers_dir(), PathBuf::from("/tmp/t/buffers"));
        assert_eq!(paths.extensions_dir(), PathBuf::from("/tmp/t/extensions"));
        assert_eq!(paths.inbox_dir(), PathBuf::from("/tmp/t/inbox"));
        assert_eq!(paths.backups_dir(), PathBuf::from("/tmp/t/backups"));
    }

    #[test]
    fn an_override_dir_must_be_absolute() {
        for bad in ["", "rel/dir"] {
            let paths = AppPaths::from_parts(
                Some(bad.into()),
                Some("/os".into()),
                Some("/home".into()),
                false,
            );
            assert_eq!(paths, None, "{bad:?} should be refused");
        }
    }

    #[test]
    fn debug_builds_keep_their_own_folders() {
        let os = Some(PathBuf::from("/os"));
        let home = Some(PathBuf::from("/home"));
        let release = AppPaths::from_parts(None, os.clone(), home.clone(), false).unwrap();
        let debug = AppPaths::from_parts(None, os, home, true).unwrap();
        assert_eq!(release.data_dir, PathBuf::from("/os/tote"));
        assert_eq!(release.default_workspace_root, PathBuf::from("/home/.tote"));
        assert_eq!(debug.data_dir, PathBuf::from("/os/tote-dev"));
        assert_eq!(
            debug.default_workspace_root,
            PathBuf::from("/home/.tote-dev")
        );
        assert_eq!(release.legacy_workspace_root, Some("~/Tote".into()));
        assert_eq!(debug.legacy_workspace_root, Some("~/Tote-dev".into()));
        let overridden =
            AppPaths::from_parts(Some("/t".into()), None, Some("/home".into()), false).unwrap();
        assert_eq!(overridden.legacy_workspace_root, None);
    }

    /// The paths of a release whose home is `home`.
    fn release_under(home: &Path) -> AppPaths {
        AppPaths::from_parts(None, Some(home.join("os")), Some(home.to_path_buf()), false).unwrap()
    }

    fn workspace_in(root: &Path, name: &str) {
        crate::workspace::Workspace::create(root, name).unwrap();
    }

    #[test]
    fn a_path_under_home_is_shown_with_a_tilde() {
        let home = Some(Path::new("/Users/me"));
        assert_eq!(
            shown_from_home(Path::new("/Users/me/.tote"), home),
            "~/.tote"
        );
        assert_eq!(shown_from_home(Path::new("/Users/me"), home), "~");
        assert_eq!(
            shown_from_home(Path::new("/Users/mein/x"), home),
            "/Users/mein/x"
        );
        assert_eq!(
            shown_from_home(Path::new("/data/workspaces"), None),
            "/data/workspaces"
        );
    }

    #[test]
    fn workspaces_under_the_old_default_root_stay_where_tote_looks() {
        let home = tempfile::tempdir().unwrap();
        let paths = release_under(home.path());
        workspace_in(&home.path().join("Tote"), "메모");
        let (mut settings, mut launch) = (Settings::default(), LaunchState::default());
        assert!(pin_legacy_root(
            &mut settings,
            &mut launch,
            &paths,
            Some(home.path())
        ));
        assert_eq!(settings.workspace_root, Some("~/Tote".into()));
        assert_eq!(
            settings.workspace_root_with_home(&paths, Some(home.path())),
            home.path().join("Tote")
        );
        assert!(launch.legacy_root_checked);
        // Once: a root the person clears afterwards is the new default from then on.
        settings.workspace_root = None;
        assert!(!pin_legacy_root(
            &mut settings,
            &mut launch,
            &paths,
            Some(home.path())
        ));
        assert_eq!(settings.workspace_root, None);
    }

    #[test]
    fn the_old_root_is_left_alone_when_it_holds_no_workspace_or_a_root_is_set() {
        let home = tempfile::tempdir().unwrap();
        let paths = release_under(home.path());
        let check = |settings: &mut Settings| {
            let mut launch = LaunchState::default();
            let changed = pin_legacy_root(settings, &mut launch, &paths, Some(home.path()));
            assert!(launch.legacy_root_checked);
            changed
        };
        // No ~/Tote, or one with only other folders and files in it.
        assert!(!check(&mut Settings::default()));
        fs::create_dir_all(home.path().join("Tote/사진")).unwrap();
        fs::write(home.path().join("Tote/a.md"), "x").unwrap();
        assert!(!check(&mut Settings::default()));
        workspace_in(&home.path().join("Tote"), "메모");
        // A root the person wrote, the new default included, is theirs.
        for root in ["~/.tote", "/elsewhere"] {
            let mut settings = Settings {
                workspace_root: Some(root.into()),
                ..Default::default()
            };
            assert!(!check(&mut settings));
            assert_eq!(settings.workspace_root, Some(root.into()));
        }
        // The new default already has workspaces: it is in use, the old one is not shown over it.
        workspace_in(&home.path().join(".tote"), "메모");
        assert!(!check(&mut Settings::default()));
    }

    /// `~/Tote` is there but cannot be read this time: an unmounted volume behind a link, or a
    /// folder the system refuses. Its workspaces cannot be ruled out, so it is kept, as before.
    #[test]
    fn an_old_root_that_cannot_be_read_now_is_kept() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let home = tempfile::tempdir().unwrap();
        let paths = release_under(home.path());
        let old = home.path().join("Tote");
        symlink("/Volumes/not-mounted-now/Tote", &old).unwrap();
        let (mut settings, mut launch) = (Settings::default(), LaunchState::default());
        assert!(pin_legacy_root(
            &mut settings,
            &mut launch,
            &paths,
            Some(home.path())
        ));
        assert_eq!(settings.workspace_root, Some("~/Tote".into()));

        fs::remove_file(&old).unwrap();
        workspace_in(&old, "메모");
        fs::set_permissions(&old, fs::Permissions::from_mode(0o000)).unwrap();
        let (mut settings, mut launch) = (Settings::default(), LaunchState::default());
        let changed = pin_legacy_root(&mut settings, &mut launch, &paths, Some(home.path()));
        fs::set_permissions(&old, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(changed);
        // The root in use is the old one, so the first window's `메모` is not made under the new
        // default — which would leave the old root unpinned for good once it reads again.
        assert_eq!(
            settings.workspace_root_with_home(&paths, Some(home.path())),
            old
        );
        assert!(!paths.default_workspace_root.exists());

        // A file named `Tote` is not a root anyone used.
        fs::remove_dir_all(&old).unwrap();
        fs::write(&old, "x").unwrap();
        let (mut settings, mut launch) = (Settings::default(), LaunchState::default());
        assert!(!pin_legacy_root(
            &mut settings,
            &mut launch,
            &paths,
            Some(home.path())
        ));
    }

    /// `~/Tote` reads, but a workspace in it does not: one the system refuses, or a link to a
    /// volume not mounted. The same as the root itself not reading — it cannot be ruled out.
    #[test]
    fn an_old_root_whose_workspace_cannot_be_read_now_is_kept() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let home = tempfile::tempdir().unwrap();
        let paths = release_under(home.path());
        let old = home.path().join("Tote");
        let check = || {
            let (mut settings, mut launch) = (Settings::default(), LaunchState::default());
            pin_legacy_root(&mut settings, &mut launch, &paths, Some(home.path()))
        };
        workspace_in(&old, "메모");
        let memo = old.join("메모");
        fs::set_permissions(&memo, fs::Permissions::from_mode(0o000)).unwrap();
        let changed = check();
        fs::set_permissions(&memo, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(changed);

        fs::remove_dir_all(&memo).unwrap();
        symlink("/Volumes/not-mounted-now/업무", old.join("업무")).unwrap();
        assert!(check());

        // A folder that reads and has no `.tote` is one the person keeps there, not a workspace;
        // nor is anything dotted, which tote never lists.
        fs::remove_file(old.join("업무")).unwrap();
        symlink("/Volumes/not-mounted-now/숨김", old.join(".숨김")).unwrap();
        fs::create_dir(old.join("사진")).unwrap();
        fs::create_dir_all(old.join("문서/.tote")).unwrap();
        fs::write(old.join("a.md"), "x").unwrap();
        assert!(!check());
    }

    #[test]
    fn an_empty_root_counts_as_unset_and_the_override_root_never_moves() {
        let home = tempfile::tempdir().unwrap();
        workspace_in(&home.path().join("Tote"), "메모");
        let mut settings = Settings {
            workspace_root: Some("".into()),
            ..Default::default()
        };
        let paths = release_under(home.path());
        let mut launch = LaunchState::default();
        assert!(pin_legacy_root(
            &mut settings,
            &mut launch,
            &paths,
            Some(home.path())
        ));
        let overridden = AppPaths::from_parts(
            Some(home.path().join("t")),
            None,
            Some(home.path().into()),
            false,
        )
        .unwrap();
        let (mut settings, mut launch) = (Settings::default(), LaunchState::default());
        assert!(!pin_legacy_root(
            &mut settings,
            &mut launch,
            &overridden,
            Some(home.path())
        ));
    }

    #[test]
    fn the_device_id_is_created_once() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("machine.json");
        let first = Machine::load_or_create(&file, || "맥북".into()).unwrap();
        let second = Machine::load_or_create(&file, || "다른 이름".into()).unwrap();
        assert_eq!(first, second);
        assert_eq!(first.device_name, "맥북");
        assert!(uuid::Uuid::parse_str(&first.device_id).is_ok());
    }

    #[test]
    fn a_device_id_tote_made_is_kept_as_it_is() {
        // Every build has made it with `Uuid::new_v4().to_string()`: lowercase and hyphenated.
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("machine.json");
        let made = uuid::Uuid::new_v4().to_string();
        for id in [made.clone(), made.to_uppercase()] {
            let text =
                serde_json::json!({"version": 1, "deviceId": id, "deviceName": "맥북"}).to_string();
            fs::write(&file, &text).unwrap();
            let (machine, aside) =
                Machine::load_or_create_with_aside(&file, || "다른 이름".into()).unwrap();
            assert_eq!((machine.device_id.as_str(), aside), (id.as_str(), None));
            assert_eq!(fs::read_to_string(&file).unwrap(), text);
        }
    }

    #[test]
    fn a_device_id_that_is_not_an_id_is_made_anew_as_for_a_broken_file() {
        // It becomes a file name (`.tote/sessions/<device id>.json`).
        for bad in ["../../x", "../x", "a/b", "", ".", "..", "not-a-uuid"] {
            let dir = tempfile::tempdir().unwrap();
            let file = dir.path().join("machine.json");
            let text = serde_json::json!({"version": 1, "deviceId": bad, "deviceName": "맥북"})
                .to_string();
            fs::write(&file, &text).unwrap();
            let (machine, aside) =
                Machine::load_or_create_with_aside(&file, || "새 이름".into()).unwrap();
            assert!(crate::workspace::id::is_id(&machine.device_id), "{bad:?}");
            assert_eq!(machine.device_name, "새 이름");
            let aside = aside.unwrap_or_else(|| panic!("{bad:?} was not set aside"));
            assert_eq!(fs::read_to_string(aside).unwrap(), text);
            // Made once: the next launch reads it.
            let again = Machine::load_or_create_with_aside(&file, || "또".into()).unwrap();
            assert_eq!(again, (machine, None));
        }
    }

    #[test]
    fn an_unreadable_machine_file_is_set_aside_and_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("machine.json");
        fs::write(&file, "{ not json").unwrap();
        let machine = Machine::load_or_create(&file, || "맥북".into()).unwrap();
        assert!(uuid::Uuid::parse_str(&machine.device_id).is_ok());
        let aside = fs::read_dir(dir.path())
            .unwrap()
            .filter_map(Result::ok)
            .filter(|e| {
                e.file_name()
                    .to_string_lossy()
                    .starts_with("machine.json.corrupt-")
            })
            .count();
        assert_eq!(aside, 1);
    }

    #[test]
    fn the_workspace_root_defaults_and_expands_home() {
        let paths = AppPaths::from_parts(Some("/data".into()), None, None, false).unwrap();
        let home = Some(Path::new("/home"));
        assert_eq!(
            Settings::default().workspace_root_with_home(&paths, home),
            PathBuf::from("/data/workspaces")
        );
        let settings = Settings {
            workspace_root: Some("~/노트".into()),
            ..Default::default()
        };
        assert_eq!(
            settings.workspace_root_with_home(&paths, home),
            PathBuf::from("/home/노트")
        );
    }

    #[test]
    fn a_relative_workspace_root_is_under_home() {
        let paths = AppPaths::from_parts(Some("/data".into()), None, None, false).unwrap();
        let settings = Settings {
            workspace_root: Some("Notes".into()),
            ..Default::default()
        };
        assert_eq!(
            settings.workspace_root_with_home(&paths, Some(Path::new("/home"))),
            PathBuf::from("/home/Notes")
        );
        assert_eq!(
            settings.workspace_root_with_home(&paths, None),
            PathBuf::from("Notes")
        );
        let empty = Settings {
            workspace_root: Some("".into()),
            ..Default::default()
        };
        assert_eq!(
            empty.workspace_root_with_home(&paths, Some(Path::new("/home"))),
            paths.default_workspace_root
        );
    }

    #[test]
    fn settings_are_read_from_camel_case_json() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("settings.json");
        fs::write(&file, r#"{ "workspaceRoot": "/x", "unknown": "later" }"#).unwrap();
        assert_eq!(
            Settings::load(&file).unwrap().workspace_root,
            Some(PathBuf::from("/x"))
        );
    }

    #[test]
    fn fields_a_newer_build_wrote_survive_a_save() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("settings.json");
        let written = serde_json::json!({
            "workspaceRoot": "/x",
            "sync": {"account": "me", "folders": [1, 2]},
            "telemetry": false,
            "theme": {"mode": "dark", "accent": "teal"},
            "editor": {"fontSize": 16, "ligatures": true},
            "updates": {"autoCheck": false, "mirror": "eu"},
            "sidebar": {"preview": false, "width": 280},
            "trash": {"retentionDays": 30, "confirm": false},
            "extensions": {"disabled": ["a.b"], "precedence": "bundled", "pinned": ["c.d"]},
        });
        fs::write(&file, written.to_string()).unwrap();
        let mut settings = Settings::load(&file).unwrap();
        // What this build knows reads as before.
        assert_eq!(settings.workspace_root, Some("/x".into()));
        assert_eq!(settings.theme.mode, ThemeChoice::Mode(ThemeMode::Dark));
        assert_eq!(settings.editor.font_size, 16);
        assert!(!settings.updates.auto_check);
        assert!(!settings.sidebar.preview);
        assert_eq!(settings.trash.retention_days, Some(30));
        assert_eq!(settings.extensions.disabled, ["a.b"]);
        assert_eq!(settings.extensions.precedence, Precedence::Bundled);
        // A save from the settings screen: one field changes, the unknown ones stay as written.
        let patch: SettingsPatch = serde_json::from_str(r#"{"editorFontSize": 18}"#).unwrap();
        patch.apply(&mut settings).unwrap();
        settings.save(&file).unwrap();
        let saved: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(saved["sync"], written["sync"]);
        assert_eq!(saved["telemetry"], written["telemetry"]);
        assert_eq!(saved["theme"]["accent"], "teal");
        assert_eq!(saved["editor"]["ligatures"], true);
        assert_eq!(saved["editor"]["fontSize"], 18);
        assert_eq!(saved["updates"]["mirror"], "eu");
        assert_eq!(saved["sidebar"]["width"], 280);
        assert_eq!(saved["trash"]["confirm"], false);
        assert_eq!(
            saved["extensions"]["pinned"],
            written["extensions"]["pinned"]
        );
        // And through another load and save.
        Settings::load(&file).unwrap().save(&file).unwrap();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&fs::read_to_string(&file).unwrap()).unwrap(),
            saved
        );
        // A known field cleared does not come back as an unknown one.
        let mut settings = Settings::load(&file).unwrap();
        settings.workspace_root = None;
        settings.save(&file).unwrap();
        assert_eq!(Settings::load(&file).unwrap().workspace_root, None);
        // Settings with nothing unknown write nothing extra.
        assert_eq!(
            serde_json::to_value(Settings::default()).unwrap(),
            serde_json::json!({
                "theme": {"mode": "auto"},
                "extensions": {"disabled": [], "precedence": "user"},
                "editor": {
                    "lineNumbers": true,
                    "fontSize": 14,
                    "fontFamily": "",
                    "wrap": true,
                    "indent": "spaces-2",
                    "charCount": false,
                    "foldGutter": true,
                },
                "updates": {"autoCheck": true, "channel": "stable"},
                "sidebar": {"preview": true, "sort": "modified-desc"},
                "trash": {"retentionDays": 60},
                "tray": {"visible": false},
            })
        );
    }

    #[test]
    fn settings_round_trip_theme_and_extension_fields() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("settings.json");
        let settings = Settings {
            workspace_root: None,
            theme: ThemeSettings {
                mode: ThemeChoice::Mode(ThemeMode::Light),
                light: Some(serde_json::json!({"extension": "tote.themes", "label": "Light+"})),
                dark: None,
                unknown: Unknown::new(),
            },
            extensions: ExtensionSettings {
                disabled: vec!["someone.ext".into()],
                precedence: Precedence::Bundled,
                unknown: Unknown::new(),
            },
            editor: EditorSettings {
                line_numbers: false,
                font_size: 16,
                font_family: "D2Coding".into(),
                wrap: false,
                indent: Indent::Tab,
                char_count: true,
                fold_gutter: false,
                unknown: Unknown::new(),
            },
            updates: UpdateSettings {
                auto_check: false,
                channel: UpdateChannel::Preview,
                unknown: Unknown::new(),
            },
            sidebar: SidebarSettings::default(),
            trash: TrashSettings {
                retention_days: Some(90),
                unknown: Unknown::new(),
            },
            shortcuts: BTreeMap::from([
                ("rename".into(), Some("CmdOrCtrl+K".into())),
                ("new-memo".into(), None),
            ]),
            global_shortcuts: BTreeMap::from([("quick-note".into(), None)]),
            tray: TraySettings {
                visible: true,
                unknown: Unknown::new(),
            },
            unknown: Unknown::new(),
        };
        settings.save(&file).unwrap();
        let text = fs::read_to_string(&file).unwrap();
        assert!(text.contains("\"precedence\": \"bundled\""));
        assert!(text.contains("\"lineNumbers\": false"));
        assert!(text.contains("\"new-memo\": null"));
        assert!(!text.contains("\"dark\""));
        assert!(!text.contains("workspaceRoot"));
        assert_eq!(Settings::load(&file).unwrap(), settings);
        assert_eq!(
            Settings::load(&dir.path().join("none.json")).unwrap(),
            Settings::default()
        );
        assert_eq!(Settings::default().extensions.precedence, Precedence::User);
        Settings::default().save(&file).unwrap();
        assert!(!fs::read_to_string(&file).unwrap().contains("shortcuts"));
    }

    #[test]
    fn editor_settings_default_to_line_numbers_on_14_and_the_default_font() {
        let expected = EditorSettings {
            line_numbers: true,
            font_size: 14,
            font_family: String::new(),
            wrap: true,
            indent: Indent::Spaces2,
            char_count: false,
            fold_gutter: true,
            unknown: Unknown::new(),
        };
        let settings = serde_json::from_str::<Settings>("{}").unwrap();
        assert_eq!(settings.editor, expected);
        assert_eq!(settings.shortcuts, BTreeMap::new());
        let settings = serde_json::from_str::<Settings>(r#"{"editor": {}}"#).unwrap();
        assert_eq!(settings.editor, expected);
        // Each field on its own: a wrong one does not take the others with it.
        let settings = serde_json::from_str::<Settings>(
            r#"{"editor": {"lineNumbers": "no", "fontFamily": 3, "fontSize": 18}}"#,
        )
        .unwrap();
        assert_eq!(
            settings.editor,
            EditorSettings {
                font_size: 18,
                ..expected
            }
        );
    }

    #[test]
    fn the_editor_basics_default_to_what_the_editor_did_before_them() {
        let editor = serde_json::from_str::<Settings>("{}").unwrap().editor;
        assert!(editor.wrap);
        assert_eq!(editor.indent, Indent::Spaces2);
        assert!(!editor.char_count);
        assert!(editor.fold_gutter);
        // A wrong value is that field's default, and leaves the others as written.
        let editor = serde_json::from_str::<Settings>(
            r#"{"editor": {"wrap": 0, "indent": "tabs", "charCount": "yes", "foldGutter": null, "fontSize": 18}}"#,
        )
        .unwrap()
        .editor;
        assert!(editor.wrap);
        assert_eq!(editor.indent, Indent::Spaces2);
        assert!(!editor.char_count);
        assert!(editor.fold_gutter);
        assert_eq!(editor.font_size, 18);
        let editor = serde_json::from_str::<Settings>(
            r#"{"editor": {"wrap": false, "indent": "tab", "charCount": true, "foldGutter": false}}"#,
        )
        .unwrap()
        .editor;
        assert!(!editor.wrap);
        assert_eq!(editor.indent, Indent::Tab);
        assert!(editor.char_count);
        assert!(!editor.fold_gutter);
        assert_eq!(
            serde_json::to_value(Indent::Spaces4).unwrap(),
            serde_json::json!("spaces-4")
        );
    }

    #[test]
    fn a_patch_sets_the_editor_basics_and_refuses_an_unknown_indent() {
        let mut settings = Settings::default();
        let patch: SettingsPatch = serde_json::from_str(
            r#"{"editorWrap": false, "editorIndent": "spaces-4", "editorCharCount": true, "editorFoldGutter": false}"#,
        )
        .unwrap();
        patch.apply(&mut settings).unwrap();
        assert!(!settings.editor.wrap);
        assert_eq!(settings.editor.indent, Indent::Spaces4);
        assert!(settings.editor.char_count);
        assert!(!settings.editor.fold_gutter);
        // A patch that names none of them leaves them.
        let patch: SettingsPatch = serde_json::from_str(r#"{"editorFontSize": 12}"#).unwrap();
        patch.apply(&mut settings).unwrap();
        assert!(!settings.editor.wrap);
        assert_eq!(settings.editor.indent, Indent::Spaces4);
        assert!(serde_json::from_str::<SettingsPatch>(r#"{"editorIndent": "tabs"}"#).is_err());
    }

    #[test]
    fn trash_retention_defaults_to_60_and_clamps() {
        let read = |trash: &str| {
            serde_json::from_str::<Settings>(&format!(r#"{{"workspaceRoot": "/x"{trash}}}"#))
                .unwrap()
        };
        assert_eq!(read("").trash.retention_days, Some(60));
        assert_eq!(Settings::default().trash.retention_days, Some(60));
        for (days, expected) in [
            ("0", None),
            ("5000", Some(3650)),
            ("null", None),
            (r#""x""#, Some(60)),
            ("-3", None),
            ("1", Some(1)),
            ("90", Some(90)),
            ("29.6", Some(30)),
        ] {
            let settings = read(&format!(r#", "trash": {{"retentionDays": {days}}}"#));
            assert_eq!(settings.trash.retention_days, expected, "{days}");
            assert_eq!(settings.workspace_root, Some("/x".into()), "{days}");
        }
        assert_eq!(read(r#", "trash": 5"#).trash.retention_days, Some(60));
        // Written as `null` when off: a missing value reads as the default.
        let off = Settings {
            trash: TrashSettings {
                retention_days: None,
                unknown: Unknown::new(),
            },
            ..Settings::default()
        };
        let json = serde_json::to_string(&off).unwrap();
        assert!(json.contains(r#""trash":{"retentionDays":null}"#), "{json}");
        assert_eq!(
            serde_json::from_str::<Settings>(&json)
                .unwrap()
                .trash
                .retention_days,
            None
        );
    }

    #[test]
    fn a_patch_sets_and_clears_retention() {
        let mut settings = Settings::default();
        let patch = |json: &str| serde_json::from_str::<SettingsPatch>(json).unwrap();
        patch(r#"{"trashRetentionDays": 30}"#)
            .apply(&mut settings)
            .unwrap();
        assert_eq!(settings.trash.retention_days, Some(30));
        // Another field leaves it alone.
        patch(r#"{"sidebarPreview": false}"#)
            .apply(&mut settings)
            .unwrap();
        assert_eq!(settings.trash.retention_days, Some(30));
        patch(r#"{"trashRetentionDays": null}"#)
            .apply(&mut settings)
            .unwrap();
        assert_eq!(settings.trash.retention_days, None);
        patch(r#"{"trashRetentionDays": 9999}"#)
            .apply(&mut settings)
            .unwrap();
        assert_eq!(settings.trash.retention_days, Some(3650));
        assert!(serde_json::from_str::<SettingsPatch>(r#"{"trashRetentionDays": "x"}"#).is_err());
    }

    #[test]
    fn a_font_size_out_of_range_is_clamped() {
        let read = |size: &str| {
            serde_json::from_str::<Settings>(&format!(
                r#"{{"workspaceRoot": "/x",
                    "theme": {{"dark": {{"extension": "a", "label": "b"}}}},
                    "editor": {{"lineNumbers": false, "fontSize": {size}}}}}"#
            ))
            .unwrap()
        };
        for (size, expected) in [
            ("40", 24),
            ("3", 11),
            ("\"big\"", 14),
            ("-5", 11),
            ("300", 24),
            ("16.6", 17),
            ("null", 14),
        ] {
            let settings = read(size);
            assert_eq!(settings.editor.font_size, expected, "{size}");
            assert!(!settings.editor.line_numbers);
            assert_eq!(settings.workspace_root, Some(PathBuf::from("/x")));
            assert_eq!(settings.theme.dark.as_ref().unwrap()["label"], "b");
        }
        let mut settings = Settings::default();
        for (size, expected) in [(40, 24), (3, 11), (20, 20)] {
            SettingsPatch {
                editor_font_size: Some(size),
                ..Default::default()
            }
            .apply(&mut settings)
            .unwrap();
            assert_eq!(settings.editor.font_size, expected);
        }
        let patch = serde_json::from_str::<SettingsPatch>(r#"{"editorFontSize": 300}"#).unwrap();
        assert_eq!(patch.editor_font_size, Some(24));
    }

    #[test]
    fn sidebar_sort_defaults_and_survives_a_bad_value() {
        let read = |text: &str| serde_json::from_str::<Settings>(text).unwrap();
        assert_eq!(read("{}").sidebar.sort, SortOrder::ModifiedDesc);
        assert_eq!(
            read(r#"{"sidebar": {"sort": "viewed-asc"}}"#).sidebar.sort,
            SortOrder::ViewedAsc
        );
        assert_eq!(
            read(r#"{"sidebar": {"sort": "name-desc"}}"#).sidebar.sort,
            SortOrder::NameDesc
        );
        let bad = read(r#"{"workspaceRoot": "/x", "sidebar": {"sort": "x"}}"#);
        assert_eq!(bad.sidebar.sort, SortOrder::ModifiedDesc);
        assert_eq!(bad.workspace_root, Some(PathBuf::from("/x")));
        let bad = read(r#"{"workspaceRoot": "/x", "sidebar": 3}"#);
        assert_eq!(bad.sidebar.sort, SortOrder::ModifiedDesc);
        assert_eq!(bad.workspace_root, Some(PathBuf::from("/x")));

        let mut settings = Settings::default();
        serde_json::from_str::<SettingsPatch>(r#"{"sidebarSort": "modified-asc"}"#)
            .unwrap()
            .apply(&mut settings)
            .unwrap();
        assert_eq!(settings.sidebar.sort, SortOrder::ModifiedAsc);
        let text = serde_json::to_string(&settings).unwrap();
        assert!(
            text.contains(r#""sidebar":{"preview":true,"sort":"modified-asc"}"#),
            "{text}"
        );
    }

    #[test]
    fn sidebar_preview_is_on_by_default_and_survives_a_bad_value() {
        let read = |text: &str| serde_json::from_str::<Settings>(text).unwrap();
        assert!(read("{}").sidebar.preview);
        assert!(read(r#"{"sidebar": {}}"#).sidebar.preview);
        assert!(!read(r#"{"sidebar": {"preview": false}}"#).sidebar.preview);
        let bad = read(r#"{"sidebar": {"preview": "no", "sort": "name-asc"}}"#);
        assert!(bad.sidebar.preview);
        assert_eq!(bad.sidebar.sort, SortOrder::NameAsc);

        let mut settings = Settings::default();
        serde_json::from_str::<SettingsPatch>(r#"{"sidebarPreview": false}"#)
            .unwrap()
            .apply(&mut settings)
            .unwrap();
        assert!(!settings.sidebar.preview);
        assert_eq!(settings.sidebar.sort, SortOrder::ModifiedDesc);
    }

    #[test]
    fn theme_mode_is_auto_by_default_and_survives_a_bad_value() {
        let read = |text: &str| serde_json::from_str::<Settings>(text).unwrap();
        assert_eq!(read("{}").theme.mode, ThemeChoice::Mode(ThemeMode::Auto));
        assert_eq!(
            read(r#"{"theme": {}}"#).theme.mode,
            ThemeChoice::Mode(ThemeMode::Auto)
        );
        assert_eq!(
            read(r#"{"theme": {"mode": "light"}}"#).theme.mode,
            ThemeChoice::Mode(ThemeMode::Light)
        );
        assert_eq!(
            read(r#"{"theme": {"mode": "dark"}}"#).theme.mode,
            ThemeChoice::Mode(ThemeMode::Dark)
        );
        // A bad mode goes alone: the slots and the rest of the file stay.
        let bad = read(
            r#"{"workspaceRoot": "/x",
                "theme": {"mode": "Dark", "dark": {"extension": "a", "label": "b"}}}"#,
        );
        assert_eq!(bad.theme.mode, ThemeChoice::Mode(ThemeMode::Auto));
        assert_eq!(bad.theme.dark.unwrap()["label"], "b");
        assert_eq!(bad.workspace_root, Some(PathBuf::from("/x")));
        assert_eq!(
            read(r#"{"theme": {"mode": 1}}"#).theme.mode,
            ThemeChoice::Mode(ThemeMode::Auto)
        );

        let mut settings = Settings::default();
        serde_json::from_str::<SettingsPatch>(r#"{"themeMode": "dark"}"#)
            .unwrap()
            .apply(&mut settings)
            .unwrap();
        assert_eq!(settings.theme.mode, ThemeChoice::Mode(ThemeMode::Dark));
        assert_eq!(settings.theme.light, None);
        let text = serde_json::to_string(&settings).unwrap();
        assert!(text.contains(r#""theme":{"mode":"dark"}"#), "{text}");
        // A patch that does not name it leaves it.
        serde_json::from_str::<SettingsPatch>(r#"{"sidebarPreview": false}"#)
            .unwrap()
            .apply(&mut settings)
            .unwrap();
        assert_eq!(settings.theme.mode, ThemeChoice::Mode(ThemeMode::Dark));
        assert!(serde_json::from_str::<SettingsPatch>(r#"{"themeMode": "dim"}"#).is_err());
    }

    #[test]
    fn a_theme_picked_by_name_is_kept_as_its_extension_and_label() {
        let read = |text: &str| serde_json::from_str::<Settings>(text).unwrap();
        let night = ThemeChoice::Theme(ThemeRef {
            extension: "someone.night".into(),
            label: "Night".into(),
        });
        let settings =
            read(r#"{"theme": {"mode": {"extension": "someone.night", "label": "Night"}}}"#);
        assert_eq!(settings.theme.mode, night);
        let text = serde_json::to_string(&settings).unwrap();
        assert!(
            text.contains(r#""theme":{"mode":{"extension":"someone.night","label":"Night"}}"#),
            "{text}"
        );
        // A reference missing a part, or with a part not text, goes back to auto alone.
        for bad in [
            r#"{"extension": "someone.night"}"#,
            r#"{"label": "Night"}"#,
            r#"{"extension": "someone.night", "label": 3}"#,
            r#"[]"#,
        ] {
            let settings = read(&format!(
                r#"{{"workspaceRoot": "/x", "theme": {{"mode": {bad}}}}}"#
            ));
            assert_eq!(settings.theme.mode, ThemeChoice::default(), "{bad}");
            assert_eq!(settings.workspace_root, Some(PathBuf::from("/x")), "{bad}");
        }

        // The mode's patch takes a theme too, and a mode again after it.
        let mut settings = Settings::default();
        serde_json::from_str::<SettingsPatch>(
            r#"{"themeMode": {"extension": "someone.night", "label": "Night"}}"#,
        )
        .unwrap()
        .apply(&mut settings)
        .unwrap();
        assert_eq!(settings.theme.mode, night);
        serde_json::from_str::<SettingsPatch>(r#"{"themeMode": "light"}"#)
            .unwrap()
            .apply(&mut settings)
            .unwrap();
        assert_eq!(settings.theme.mode, ThemeChoice::Mode(ThemeMode::Light));
        // `null` is no change.
        serde_json::from_str::<SettingsPatch>(r#"{"themeMode": null}"#)
            .unwrap()
            .apply(&mut settings)
            .unwrap();
        assert_eq!(settings.theme.mode, ThemeChoice::Mode(ThemeMode::Light));
        assert!(
            serde_json::from_str::<SettingsPatch>(r#"{"themeMode": {"extension": "a"}}"#).is_err()
        );
        assert!(serde_json::from_str::<SettingsPatch>(
            r#"{"themeMode": {"extension": "a", "label": null}}"#
        )
        .is_err());
    }

    #[test]
    fn theme_slots_are_kept_unread_through_a_patch_and_a_save() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("settings.json");
        // What an older build wrote, a hand-edited value included.
        fs::write(
            &file,
            r#"{"theme": {"mode": "auto",
                          "light": {"extension": "someone.day", "label": "Day"},
                          "dark": 3}}"#,
        )
        .unwrap();
        let mut settings = Settings::load(&file).unwrap();
        serde_json::from_str::<SettingsPatch>(r#"{"themeMode": "dark"}"#)
            .unwrap()
            .apply(&mut settings)
            .unwrap();
        // A slot patch is no longer a field: it changes nothing.
        serde_json::from_str::<SettingsPatch>(r#"{"themeLight": null, "themeDark": null}"#)
            .unwrap()
            .apply(&mut settings)
            .unwrap();
        settings.save(&file).unwrap();
        let saved = |file: &Path| {
            serde_json::from_str::<serde_json::Value>(&fs::read_to_string(file).unwrap()).unwrap()
                ["theme"]
                .clone()
        };
        assert_eq!(
            saved(&file),
            serde_json::json!({
                "mode": "dark",
                "light": {"extension": "someone.day", "label": "Day"},
                "dark": 3,
            })
        );
        // A file that never had them gets none.
        Settings::default().save(&file).unwrap();
        assert_eq!(saved(&file), serde_json::json!({"mode": "auto"}));
    }

    #[test]
    fn updates_auto_check_is_on_by_default_and_survives_a_bad_value() {
        let read = |text: &str| serde_json::from_str::<Settings>(text).unwrap();
        assert!(read("{}").updates.auto_check);
        assert!(
            !read(r#"{"updates": {"autoCheck": false}}"#)
                .updates
                .auto_check
        );
        let bad = read(r#"{"workspaceRoot": "/x", "updates": {"autoCheck": "no"}}"#);
        assert!(bad.updates.auto_check);
        assert_eq!(bad.workspace_root, Some(PathBuf::from("/x")));
        let bad = read(r#"{"workspaceRoot": "/x", "updates": 3}"#);
        assert!(bad.updates.auto_check);
        assert_eq!(bad.workspace_root, Some(PathBuf::from("/x")));

        let mut settings = Settings {
            workspace_root: Some("/x".into()),
            ..Default::default()
        };
        let patch =
            serde_json::from_str::<SettingsPatch>(r#"{"updatesAutoCheck": false}"#).unwrap();
        patch.apply(&mut settings).unwrap();
        assert!(!settings.updates.auto_check);
        assert_eq!(settings.workspace_root, Some(PathBuf::from("/x")));
        assert!(settings.editor.line_numbers);
        let written = serde_json::to_value(&settings).unwrap();
        assert_eq!(
            written["updates"],
            serde_json::json!({"autoCheck": false, "channel": "stable"})
        );
    }

    #[test]
    fn the_update_channel_is_stable_unless_preview_is_picked() {
        let read = |updates: &str| {
            let text = format!(r#"{{"workspaceRoot": "/x", "updates": {updates}}}"#);
            let settings = serde_json::from_str::<Settings>(&text).unwrap();
            assert_eq!(settings.workspace_root, Some(PathBuf::from("/x")));
            settings.updates
        };
        assert_eq!(read(r#"{}"#).channel, UpdateChannel::Stable);
        assert_eq!(
            read(r#"{"channel": "preview"}"#).channel,
            UpdateChannel::Preview
        );
        for unknown in [r#""beta""#, r#""Preview""#, "null", "3"] {
            let updates = read(&format!(r#"{{"autoCheck": false, "channel": {unknown}}}"#));
            assert_eq!(updates.channel, UpdateChannel::Stable, "{unknown}");
            // The value beside it stands.
            assert!(!updates.auto_check);
        }

        let mut settings = Settings::default();
        let patch = |json: &str| serde_json::from_str::<SettingsPatch>(json);
        patch(r#"{"updatesChannel": "preview"}"#)
            .unwrap()
            .apply(&mut settings)
            .unwrap();
        assert_eq!(settings.updates.channel, UpdateChannel::Preview);
        // Another field's patch leaves it.
        patch(r#"{"updatesAutoCheck": false}"#)
            .unwrap()
            .apply(&mut settings)
            .unwrap();
        assert_eq!(
            serde_json::to_value(&settings.updates).unwrap(),
            serde_json::json!({"autoCheck": false, "channel": "preview"})
        );
        // The page can only ask for one of the two.
        assert!(patch(r#"{"updatesChannel": "beta"}"#).is_err());
    }

    #[test]
    fn a_bad_shortcut_entry_is_dropped_on_read_and_the_rest_kept() {
        let settings = serde_json::from_str::<Settings>(
            r#"{"workspaceRoot": "/x", "editor": {"fontSize": 18},
                "shortcuts": {"new-memo": "CmdOrCtrl+Shift+M", "nope": "CmdOrCtrl+K",
                              "save": "Cmd+++", "rename": 3, "close-tab": null}}"#,
        )
        .unwrap();
        assert_eq!(
            settings.shortcuts,
            BTreeMap::from([
                (
                    "new-memo".to_string(),
                    Some("CmdOrCtrl+Shift+M".to_string())
                ),
                ("close-tab".to_string(), None),
            ])
        );
        assert_eq!(settings.workspace_root, Some(PathBuf::from("/x")));
        assert_eq!(settings.editor.font_size, 18);
        let settings = serde_json::from_str::<Settings>(r#"{"shortcuts": ["x"]}"#).unwrap();
        assert_eq!(settings.shortcuts, BTreeMap::new());
    }

    #[test]
    fn a_saved_keypad_shortcut_is_read_as_its_main_row_twin() {
        let settings = serde_json::from_str::<Settings>(
            r#"{"shortcuts": {"rename": "CmdOrCtrl+Numpad1", "new-memo": "CmdOrCtrl+NumpadAdd"}}"#,
        )
        .unwrap();
        assert_eq!(
            settings.shortcuts,
            BTreeMap::from([("rename".to_string(), Some("CmdOrCtrl+1".to_string()))])
        );
    }

    #[test]
    fn a_patch_with_an_unparsable_shortcut_is_refused_and_nothing_changes() {
        let mut settings = Settings {
            workspace_root: Some("/x".into()),
            shortcuts: BTreeMap::from([("rename".into(), Some("CmdOrCtrl+K".into()))]),
            ..Default::default()
        };
        let before = settings.clone();
        let patch = SettingsPatch {
            workspace_root: Some(Some("/y".into())),
            editor_line_numbers: Some(false),
            shortcuts: Some(BTreeMap::from([
                ("close-tab".into(), None),
                ("save".into(), Some("Cmd+++".into())),
            ])),
            ..Default::default()
        };
        let error = patch.apply(&mut settings).unwrap_err();
        assert!(error.contains("save"), "{error}");
        assert_eq!(settings, before);
    }

    #[test]
    fn a_shortcut_patch_made_from_a_stale_map_is_refused() {
        let saved = BTreeMap::from([("save".to_string(), Some("CmdOrCtrl+Shift+S".to_string()))]);
        let mut settings = Settings {
            shortcuts: saved.clone(),
            ..Default::default()
        };
        let stale = SettingsPatch {
            editor_line_numbers: Some(false),
            shortcuts: Some(BTreeMap::from([("rename".into(), None)])),
            shortcuts_expected: Some(BTreeMap::new()),
            ..Default::default()
        };
        assert_eq!(stale.apply(&mut settings).unwrap_err(), SHORTCUTS_CHANGED);
        assert_eq!(settings.shortcuts, saved);
        assert!(
            settings.editor.line_numbers,
            "the other fields are refused with it"
        );

        let fresh = SettingsPatch {
            shortcuts: Some(BTreeMap::from([("rename".into(), None)])),
            shortcuts_expected: Some(saved),
            ..Default::default()
        };
        fresh.apply(&mut settings).unwrap();
        assert_eq!(
            settings.shortcuts,
            BTreeMap::from([("rename".to_string(), None)])
        );
    }

    #[test]
    fn an_entry_equal_to_its_default_does_not_make_the_saved_map_stale() {
        let mut settings = Settings {
            shortcuts: BTreeMap::from([
                ("save".to_string(), Some("Cmd+S".to_string())),
                ("rename".to_string(), None),
                (
                    "new-memo".to_string(),
                    Some("CmdOrCtrl+Shift+M".to_string()),
                ),
            ]),
            ..Default::default()
        };
        let patch = SettingsPatch {
            shortcuts: Some(BTreeMap::from([("close-tab".into(), None)])),
            shortcuts_expected: Some(BTreeMap::from([(
                "new-memo".to_string(),
                Some("CmdOrCtrl+Shift+M".to_string()),
            )])),
            ..Default::default()
        };
        patch.apply(&mut settings).unwrap();
        assert_eq!(
            settings.shortcuts,
            BTreeMap::from([("close-tab".to_string(), None)])
        );
    }

    #[test]
    fn a_mistyped_new_field_falls_back_without_losing_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("settings.json");
        fs::write(&file, r#"{ "workspaceRoot": "/x", "theme": "dark" }"#).unwrap();
        let settings = Settings::load(&file).unwrap();
        assert_eq!(settings.workspace_root, Some(PathBuf::from("/x")));
        assert_eq!(settings.theme, ThemeSettings::default());
        fs::write(
            &file,
            r#"{ "workspaceRoot": "/x",
                 "theme": { "light": 3, "dark": { "extension": "a", "label": "b" } },
                 "extensions": { "disabled": ["e"], "precedence": "users" } }"#,
        )
        .unwrap();
        let settings = Settings::load(&file).unwrap();
        assert_eq!(settings.workspace_root, Some(PathBuf::from("/x")));
        // Kept as written, a value no build ever wrote included: nothing reads them.
        assert_eq!(settings.theme.light, Some(serde_json::json!(3)));
        assert_eq!(settings.theme.dark.unwrap()["label"], "b");
        assert_eq!(settings.extensions.disabled, vec!["e"]);
        assert_eq!(settings.extensions.precedence, Precedence::User);
    }

    #[test]
    fn a_patch_changes_only_the_fields_it_names() {
        let night = serde_json::json!({"extension": "someone.night", "label": "Night"});
        let mut settings = Settings {
            workspace_root: Some("/x".into()),
            theme: ThemeSettings {
                mode: ThemeChoice::Mode(ThemeMode::Dark),
                light: None,
                dark: Some(night.clone()),
                unknown: Unknown::new(),
            },
            extensions: ExtensionSettings {
                disabled: vec!["e".into()],
                precedence: Precedence::User,
                unknown: Unknown::new(),
            },
            editor: EditorSettings {
                line_numbers: false,
                font_size: 16,
                font_family: "D2Coding".into(),
                ..EditorSettings::default()
            },
            updates: UpdateSettings {
                auto_check: false,
                channel: UpdateChannel::Preview,
                unknown: Unknown::new(),
            },
            sidebar: SidebarSettings::default(),
            trash: TrashSettings {
                retention_days: Some(90),
                unknown: Unknown::new(),
            },
            shortcuts: BTreeMap::from([("rename".into(), Some("CmdOrCtrl+K".into()))]),
            global_shortcuts: BTreeMap::new(),
            tray: TraySettings::default(),
            unknown: Unknown::new(),
        };
        SettingsPatch {
            theme_mode: Some(ThemeChoice::Mode(ThemeMode::Light)),
            ..Default::default()
        }
        .apply(&mut settings)
        .unwrap();
        assert_eq!(settings.theme.mode, ThemeChoice::Mode(ThemeMode::Light));
        assert_eq!(settings.theme.light, None);
        assert_eq!(settings.workspace_root, Some(PathBuf::from("/x")));
        assert_eq!(settings.theme.dark, Some(night));
        assert_eq!(settings.extensions.disabled, vec!["e"]);
        assert_eq!(
            settings.editor,
            EditorSettings {
                line_numbers: false,
                font_size: 16,
                font_family: "D2Coding".into(),
                ..EditorSettings::default()
            }
        );
        assert_eq!(settings.shortcuts.len(), 1);
        SettingsPatch {
            workspace_root: Some(None),
            ..Default::default()
        }
        .apply(&mut settings)
        .unwrap();
        assert_eq!(settings.workspace_root, None);

        SettingsPatch {
            editor_line_numbers: Some(true),
            ..Default::default()
        }
        .apply(&mut settings)
        .unwrap();
        assert!(settings.editor.line_numbers);
        assert_eq!(settings.editor.font_size, 16);
        assert_eq!(settings.editor.font_family, "D2Coding");
        SettingsPatch {
            editor_font_size: Some(20),
            ..Default::default()
        }
        .apply(&mut settings)
        .unwrap();
        assert_eq!(settings.editor.font_size, 20);
        assert!(settings.editor.line_numbers);
        SettingsPatch {
            editor_font_family: Some("Menlo".into()),
            ..Default::default()
        }
        .apply(&mut settings)
        .unwrap();
        assert_eq!(settings.editor.font_family, "Menlo");
        assert_eq!(settings.editor.font_size, 20);
        assert_eq!(settings.shortcuts.len(), 1);
        // The map is replaced whole: `rename` is no longer in it.
        SettingsPatch {
            shortcuts: Some(BTreeMap::from([("new-memo".into(), None)])),
            ..Default::default()
        }
        .apply(&mut settings)
        .unwrap();
        assert_eq!(
            settings.shortcuts,
            BTreeMap::from([("new-memo".to_string(), None)])
        );
        assert_eq!(settings.editor.font_family, "Menlo");
        assert_eq!(settings.theme.dark.as_ref().unwrap()["label"], "Night");

        let null = serde_json::from_str::<SettingsPatch>(r#"{"workspaceRoot": null}"#).unwrap();
        assert_eq!(null.workspace_root, Some(None));
        let empty = serde_json::from_str::<SettingsPatch>("{}").unwrap();
        assert_eq!(empty.workspace_root, None);
    }

    #[test]
    fn recent_moves_to_the_front_without_duplicates_and_is_capped() {
        let mut launch = LaunchState::default();
        for i in 0..25 {
            launch.touch(Path::new(&format!("/w/{i}")));
        }
        launch.touch(Path::new("/w/10"));
        assert_eq!(launch.recent.len(), 20);
        assert_eq!(launch.recent[0], PathBuf::from("/w/10"));
        assert_eq!(
            launch
                .recent
                .iter()
                .filter(|p| **p == Path::new("/w/10"))
                .count(),
            1
        );
        assert_eq!(
            launch.recent.last().map(PathBuf::as_path),
            Some(Path::new("/w/5"))
        );
    }

    #[test]
    fn launch_state_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("state.json");
        let mut launch = LaunchState::default();
        launch.add_open(Path::new("/w/업무"));
        launch.add_open(Path::new("/w/업무"));
        launch.add_open(Path::new("/w/개인"));
        launch.remove_open(Path::new("/w/개인"));
        launch.save(&file).unwrap();
        let loaded = LaunchState::load(&file).unwrap();
        assert_eq!(
            loaded.open_windows,
            vec![PathBuf::from("/w/업무"), PathBuf::from("/w/업무")]
        );
        assert!(fs::read_to_string(&file).unwrap().contains("openWindows"));
    }

    #[test]
    fn open_windows_keep_a_workspace_once_per_window() {
        let mut launch = LaunchState::default();
        launch.add_open(Path::new("/w/P"));
        launch.add_open(Path::new("/w/P"));
        assert_eq!(
            launch.open_windows,
            vec![PathBuf::from("/w/P"), PathBuf::from("/w/P")]
        );
        launch.remove_open(Path::new("/w/P"));
        assert_eq!(launch.open_windows, vec![PathBuf::from("/w/P")]);
    }

    #[test]
    fn switch_open_replaces_one_entry_in_place() {
        let mut launch = LaunchState {
            recent: vec![],
            open_windows: vec!["/w/A".into(), "/w/B".into(), "/w/A".into()],
            ..Default::default()
        };
        launch.switch_open(Path::new("/w/A"), Path::new("/w/C"));
        assert_eq!(
            launch.open_windows,
            vec![
                PathBuf::from("/w/C"),
                PathBuf::from("/w/B"),
                PathBuf::from("/w/A")
            ]
        );
    }

    fn settings_from(json: &str) -> Settings {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("settings.json");
        fs::write(&file, json).unwrap();
        Settings::load(&file).unwrap()
    }

    #[test]
    fn the_menu_bar_icon_is_off_by_default_and_a_bad_value_is_off() {
        assert!(!Settings::default().tray.visible);
        assert!(!settings_from("{}").tray.visible);
        assert!(settings_from(r#"{"tray": {"visible": true}}"#).tray.visible);
        assert!(
            !settings_from(r#"{"tray": {"visible": "yes"}}"#)
                .tray
                .visible
        );
        assert!(!settings_from(r#"{"tray": 3}"#).tray.visible);
        // The rest of the file stays.
        let settings = settings_from(r#"{"tray": 3, "workspaceRoot": "/x"}"#);
        assert_eq!(settings.workspace_root, Some(PathBuf::from("/x")));
    }

    #[test]
    fn saved_global_shortcuts_are_read_entry_by_entry() {
        let global = |json: &str| settings_from(json).global_shortcuts;
        assert_eq!(global("{}"), BTreeMap::new());
        assert_eq!(
            global(r#"{"globalShortcuts": {"quick-note": "Ctrl+Alt+Shift+N"}}"#),
            BTreeMap::from([("quick-note".into(), Some("Ctrl+Alt+Shift+N".into()))])
        );
        assert_eq!(
            global(r#"{"globalShortcuts": {"quick-note": null}}"#),
            BTreeMap::from([("quick-note".into(), None)])
        );
        for bad in [
            r#"{"globalShortcuts": {"quick-note": 5}}"#,
            r#"{"globalShortcuts": {"quick-note": "Cmd+++"}}"#,
            r#"{"globalShortcuts": {"quick-note": "CmdOrCtrl+Q"}}"#,
            r#"{"globalShortcuts": {"nope": "Ctrl+Alt+K"}}"#,
            r#"{"globalShortcuts": "Ctrl+Alt+N"}"#,
        ] {
            assert_eq!(global(bad), BTreeMap::new(), "{bad}");
        }
    }

    /// Read from a file of a build that had no global shortcuts, or edited by hand: the app
    /// command's key stays, and the global entry goes.
    #[test]
    fn a_saved_global_key_an_app_command_has_is_dropped_as_the_file_is_read() {
        let settings = settings_from(
            r#"{"shortcuts": {"rename": "Ctrl+Alt+K"},
                "globalShortcuts": {"quick-note": "Ctrl+Alt+K"}}"#,
        );
        assert_eq!(
            settings.shortcuts,
            BTreeMap::from([("rename".into(), Some("Ctrl+Alt+K".into()))])
        );
        assert_eq!(settings.global_shortcuts, BTreeMap::new());
    }

    #[test]
    fn a_patch_saves_the_global_shortcuts_and_the_menu_bar_icon() {
        let mut settings = Settings::default();
        SettingsPatch {
            global_shortcuts: Some(BTreeMap::from([("quick-note".into(), None)])),
            tray_visible: Some(true),
            ..Default::default()
        }
        .apply(&mut settings)
        .unwrap();
        assert_eq!(
            settings.global_shortcuts,
            BTreeMap::from([("quick-note".into(), None)])
        );
        assert!(settings.tray.visible);
        let patch: SettingsPatch =
            serde_json::from_str(r#"{"globalShortcuts": {}, "trayVisible": false}"#).unwrap();
        patch.apply(&mut settings).unwrap();
        assert_eq!(settings.global_shortcuts, BTreeMap::new());
        assert!(!settings.tray.visible);
    }

    #[test]
    fn a_patch_with_a_global_key_that_cannot_stand_is_refused_whole() {
        let mut settings = Settings::default();
        for keys in ["CmdOrCtrl+N", "CmdOrCtrl+Q", "N", "Cmd+++"] {
            let error = SettingsPatch {
                global_shortcuts: Some(BTreeMap::from([("quick-note".into(), Some(keys.into()))])),
                tray_visible: Some(true),
                ..Default::default()
            }
            .apply(&mut settings)
            .unwrap_err();
            assert!(error.contains("quick-note"), "{keys}: {error}");
            assert_eq!(settings, Settings::default(), "{keys}");
        }
    }

    #[test]
    fn an_app_patch_cannot_take_a_saved_global_key_but_may_take_the_default_one() {
        let mut settings = Settings {
            global_shortcuts: BTreeMap::from([("quick-note".into(), Some("Ctrl+Alt+K".into()))]),
            ..Default::default()
        };
        let before = settings.clone();
        let error = SettingsPatch {
            shortcuts: Some(BTreeMap::from([(
                "rename".into(),
                Some("Ctrl+Alt+K".into()),
            )])),
            ..Default::default()
        }
        .apply(&mut settings)
        .unwrap_err();
        assert!(error.contains("quick-note"), "{error}");
        assert_eq!(settings, before);
        // Cleared in the same patch, it may.
        SettingsPatch {
            shortcuts: Some(BTreeMap::from([(
                "rename".into(),
                Some("Ctrl+Alt+K".into()),
            )])),
            global_shortcuts: Some(BTreeMap::from([("quick-note".into(), None)])),
            ..Default::default()
        }
        .apply(&mut settings)
        .unwrap();
        // The default ⌃⌥N gives way instead.
        let mut settings = Settings::default();
        SettingsPatch {
            shortcuts: Some(BTreeMap::from([(
                "rename".into(),
                Some("Ctrl+Alt+N".into()),
            )])),
            ..Default::default()
        }
        .apply(&mut settings)
        .unwrap();
        assert_eq!(settings.global_shortcuts, BTreeMap::new());
    }
}
