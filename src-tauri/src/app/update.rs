//! Updates from the GitHub releases (spec 2026-10-25 「앱 안 업데이트」). Rust holds the whole of
//! it: the check, the download and the install go through `tauri-plugin-updater` here, so the
//! page needs no updater permission and its CSP stays shut to github.com. A found update shows as
//! a button in every window (`AppCore::announce_update`); the menu's check also asks in one window
//! (`AppCore::offer_update`). Nothing is downloaded until the person says so in the dialog
//! (`install_update`), and the restart writes every window first (`lifecycle::begin_restart`).
//!
//! The channel (`UpdateSettings::channel`) is read right before each check. Stable asks the address
//! in `tauri.conf.json`, GitHub's `releases/latest`, which passes over prereleases. Preview looks
//! through the list of releases for the highest version, a stable one included, and asks that
//! release's own `latest.json`.

use std::future::Future;
use std::io::ErrorKind;
use std::path::Path;
use std::process::Command;
use std::sync::Mutex;
use std::time::Duration;

use semver::Version;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, EventTarget, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_updater::{Error, Update, UpdaterExt};

use super::{lock, windows, AppCore, RestartBusy};
use crate::appdata::UpdateChannel;

/// After launch, so the check never slows the first window down.
pub const STARTUP_DELAY: Duration = Duration::from_secs(5);
/// The plugin waits for good by default; a hung request must not keep a manual check open.
pub const CHECK_TIMEOUT: Duration = Duration::from_secs(15);
/// A download that gets no byte for this long has stalled — a half-open connection after sleep or
/// a Wi-Fi change — and fails, so 「다시 시도」 shows where 「받는 중…」 would stay for good. It is
/// per read, not for the whole download (`Update.timeout` would be): a slow connection that keeps
/// sending is never cut, however long the ~12 MB takes. A minute rides out a network change that
/// comes back.
pub const STALL_TIMEOUT: Duration = Duration::from_secs(60);

/// Fails a request that reads nothing for `after`. The updater hands its client builder to this
/// for the check and for the download of what it found.
pub fn stall_limit(client: reqwest::ClientBuilder, after: Duration) -> reqwest::ClientBuilder {
    client.read_timeout(after)
}

/// Debug builds — `pnpm app:dev`, the `tote-dev` bundle, the `perf` profile — check only when
/// asked (`TOTE_UPDATE_CHECK=1`): a smoke run must not reach github.com, and an update would
/// put a release build where the development one was.
pub fn checks_allowed(debug: bool, test_override: bool) -> bool {
    !debug || test_override
}

fn allowed() -> bool {
    checks_allowed(
        cfg!(debug_assertions),
        std::env::var("TOTE_UPDATE_CHECK").is_ok_and(|value| value == "1"),
    )
}

#[derive(Debug, PartialEq, Eq)]
pub enum StartupCheck<U> {
    /// Turned off in the settings: no request was sent.
    Off,
    Found(U),
    None,
    Failed(String),
}

/// The check at launch: waits out `delay`, then reads `wanted` — the setting as it is then, so
/// one turned off meanwhile is kept too — and only then sends `check`.
pub async fn startup_check<C, Fut, U>(
    delay: impl Future<Output = ()>,
    wanted: impl Fn() -> bool,
    check: C,
) -> StartupCheck<U>
where
    C: FnOnce() -> Fut,
    Fut: Future<Output = Result<Option<U>, String>>,
{
    delay.await;
    if !wanted() {
        return StartupCheck::Off;
    }
    match check().await {
        Ok(Some(update)) => StartupCheck::Found(update),
        Ok(None) => StartupCheck::None,
        Err(err) => StartupCheck::Failed(err),
    }
}

/// What the window that asks is told (`PendingOpen::Update`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateOffer {
    pub version: String,
    pub current: String,
    pub notes: Option<String>,
    pub status: OfferStatus,
}

/// How far this run went with an update when one is offered: the window asks to download it, says
/// another window is downloading it, or asks only to restart.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum OfferStatus {
    Available,
    Installing,
    Installed,
}

impl UpdateOffer {
    fn of(update: &Update, status: OfferStatus) -> UpdateOffer {
        UpdateOffer {
            version: update.version.clone(),
            current: update.current_version.clone(),
            notes: update.body.clone().filter(|notes| !notes.trim().is_empty()),
            status,
        }
    }
}

/// The update found last, and how far its install went. `U` is the plugin's `Update`; the tests
/// stand in a plain value.
pub struct Updates<U = Update> {
    state: Mutex<State<U>>,
}

struct State<U> {
    found: Option<U>,
    /// A person asked for a check whose answer is not in yet.
    asked: bool,
    /// Being downloaded or written over the app.
    installing: bool,
    installed: bool,
    relaunch: bool,
    /// Counts the channel's changes: what a check begun before the latest one finds is dropped.
    round: u64,
    /// The update being installed is of a channel left since: one still downloading is not
    /// installed, and one whose install fails is not kept.
    left_behind: bool,
}

impl<U> Default for Updates<U> {
    fn default() -> Self {
        Updates {
            state: Mutex::new(State {
                found: None,
                asked: false,
                installing: false,
                installed: false,
                relaunch: false,
                round: 0,
                left_behind: false,
            }),
        }
    }
}

impl<U> State<U> {
    fn status(&self) -> OfferStatus {
        if self.installing {
            OfferStatus::Installing
        } else if self.installed {
            OfferStatus::Installed
        } else {
            OfferStatus::Available
        }
    }
}

impl<U: Clone> Updates<U> {
    /// A person asks for a check, from the menu or the settings: `false` while another one they
    /// asked for is out, whose answer is the answer to both. `answered` once it is in.
    pub fn ask(&self) -> bool {
        !std::mem::replace(&mut lock(&self.state).asked, true)
    }

    pub fn answered(&self) {
        lock(&self.state).asked = false;
    }

    /// Taken before the channel is read for a check, and handed back with what it found.
    pub fn round(&self) -> u64 {
        lock(&self.state).round
    }

    /// The channel changed: what was found on the one left is dropped, and so is what a check still
    /// out finds. `false` when there is nothing to take back yet, or ever: one being downloaded is
    /// dropped as its download ends (`run_install`), and one installed in this run is on the disk
    /// and stays.
    pub fn leave_channel(&self) -> bool {
        let mut state = lock(&self.state);
        state.round += 1;
        if state.installing || state.installed {
            state.left_behind = state.installing;
            return false;
        }
        state.found = None;
        true
    }

    /// Keeps `update`, found by a check of `round`, for `install_update`, and says what to offer:
    /// the update kept and how far it is; `None` when the channel changed since. Once one is being installed, or installed in this run, that one stays — a newer
    /// find is the restarted version's to find again — so the button and the dialog name the
    /// version this run downloads, not the newer one.
    pub fn found(&self, round: u64, update: U) -> Option<(U, OfferStatus)> {
        let mut state = lock(&self.state);
        if state.round != round {
            return None;
        }
        let kept = match &state.found {
            Some(kept) if state.installing || state.installed => kept.clone(),
            _ => {
                state.found = Some(update.clone());
                update
            }
        };
        Some((kept, state.status()))
    }

    /// The update kept, and how far it is now — for the button pressed in a window, which may be
    /// pressed after another window began downloading it or installed it.
    pub fn current(&self) -> Option<(U, OfferStatus)> {
        let state = lock(&self.state);
        state.found.clone().map(|update| (update, state.status()))
    }

    /// The update to install now; `None` when one is installed in this run already, so nothing is
    /// downloaded again. `Err` with the code the page is told: `other-update` when the one kept is
    /// not what the window `shown` to the person, `no-update` when none is kept — its channel was
    /// left — and `installing` when another window is at it.
    pub fn begin_install(&self, shown: impl Fn(&U) -> bool) -> Result<Option<U>, &'static str> {
        let mut state = lock(&self.state);
        let update = state.found.clone().ok_or("no-update")?;
        if !shown(&update) {
            return Err("other-update");
        }
        if state.installing {
            return Err("installing");
        }
        if state.installed {
            return Ok(None);
        }
        state.installing = true;
        Ok(Some(update))
    }

    /// The download is in: whether it may be written over the app. Not when its channel was left
    /// meanwhile; from here on a change of channel comes too late for it.
    fn may_write(&self) -> bool {
        !lock(&self.state).left_behind
    }

    /// The install ended. A failed one keeps the update, so 「다시 시도」 tries it again — unless
    /// its channel was left meanwhile: then it is dropped, and this is `false`.
    fn end_install(&self, installed: bool) -> bool {
        let mut state = lock(&self.state);
        state.installing = false;
        state.installed |= installed;
        let dropped = std::mem::take(&mut state.left_behind) && !installed;
        if dropped {
            state.found = None;
        }
        !dropped
    }

    /// An update was installed in this run: the next launch is the new version.
    pub fn installed(&self) -> bool {
        lock(&self.state).installed
    }

    /// The restart round wrote every window: once tote is out, `relaunch` starts the new version.
    pub fn relaunch_on_exit(&self) {
        lock(&self.state).relaunch = true;
    }

    pub fn relaunching(&self) -> bool {
        lock(&self.state).relaunch
    }
}

/// How an install ended.
#[derive(Debug, PartialEq, Eq)]
pub enum Install<E> {
    Done,
    /// It can be tried again.
    Failed(E),
    /// The channel was changed while it was downloaded: it was not installed, or could not be,
    /// and is not kept. With what went wrong, if anything did.
    Dropped(Option<E>),
}

/// Runs the install `begin_install` allowed: `download`, then `write` over the app — unless the
/// channel was changed meanwhile, when what was downloaded is let go of.
pub async fn run_install<U: Clone, B, E>(
    updates: &Updates<U>,
    download: impl Future<Output = Result<B, E>>,
    write: impl FnOnce(B) -> Result<(), E>,
) -> Install<E> {
    let written = match download.await {
        Ok(_) if !updates.may_write() => {
            updates.end_install(false);
            return Install::Dropped(None);
        }
        Ok(bytes) => write(bytes),
        Err(err) => Err(err),
    };
    let kept = updates.end_install(written.is_ok());
    match written {
        Ok(()) => Install::Done,
        Err(err) if kept => Install::Failed(err),
        Err(err) => Install::Dropped(Some(err)),
    }
}

/// What starts the installed version: the bundle's executable, which the update replaced in
/// place under the same name, with no arguments. tauri's own restart hands the new process this
/// launch's arguments, and a launch by the `tote` command carries its request there
/// (`--tote-request`, `cli::front`): the new version would import the file again, or say the
/// standard input it read is gone. Restarted, tote only restores its session. The environment is
/// this one's — `TOTE_DATA_DIR` included — as with tauri's.
pub fn relaunch_command(binary: &Path) -> Command {
    Command::new(binary)
}

/// Called at `RunEvent::Exit`: after the single-instance plugin removed its socket there (its
/// `on_event` runs before the app's), so the new process does not hand its launch to this one
/// and end.
pub fn relaunch(app: &AppHandle) {
    if !app.state::<Updates>().relaunching() {
        return;
    }
    let started = tauri::process::current_binary(&app.env())
        .and_then(|binary| relaunch_command(&binary).spawn());
    if let Err(err) = started {
        // The update is installed all the same: the next launch is the new version.
        eprintln!("tote: could not start the new version: {err}");
    }
}

/// The restart the page asks for after installing: only once an update is installed in this run
/// — a page's mistake must not restart tote for nothing — and only when no other round is open.
pub fn try_restart(
    installed: bool,
    begin: impl FnOnce() -> Result<(), RestartBusy>,
) -> Result<(), &'static str> {
    if !installed {
        return Err("not-installed");
    }
    begin().map_err(|RestartBusy| "busy")
}

/// Where a new version can be had by hand when the update cannot.
const RELEASES: &str = "https://github.com/jang2162/tote-notes/releases/latest";

/// Why a check failed.
#[derive(Debug)]
pub enum CheckError {
    Updater(Error),
    /// GitHub answers an address 60 times an hour without a login (the list of releases).
    RateLimited,
}

impl<E: Into<Error>> From<E> for CheckError {
    fn from(err: E) -> CheckError {
        CheckError::Updater(err.into())
    }
}

impl CheckError {
    fn words(&self) -> String {
        match self {
            CheckError::Updater(err) => failure_words(err),
            CheckError::RateLimited => {
                "GitHub의 요청 한도를 초과했습니다. 1시간 뒤에 다시 시도하세요.".into()
            }
        }
    }

    fn log(&self) -> String {
        match self {
            CheckError::Updater(err) => failure_log(err),
            CheckError::RateLimited => "GitHub's rate limit for the list of releases".into(),
        }
    }
}

/// Why a check or an install failed, and what to do about it. The plugin's own words are English
/// and name no remedy: they go to the log (`failure_log`).
pub fn failure_words(err: &Error) -> String {
    match err {
        Error::ReleaseNotFound => {
            format!("업데이트 정보를 찾지 못했습니다. {RELEASES}에서 직접 다운로드하세요.")
        }
        Error::TargetNotFound(_) | Error::TargetsNotFound(_) => {
            format!("이 Mac에 맞는 업데이트 파일이 없습니다. {RELEASES}에서 확인하세요.")
        }
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::SignedVersionMismatch { .. }
        | Error::MissingSignedVersion => {
            "업데이트 파일의 서명이 맞지 않아 설치하지 않았습니다.".into()
        }
        Error::Reqwest(_) | Error::Network(_) => {
            "다운로드하지 못했습니다. 네트워크 연결을 확인하고 다시 시도하세요.".into()
        }
        // Run from the DMG, or from 「다운로드」 where macOS runs it in a read-only copy.
        Error::Io(io) if io.kind() == ErrorKind::ReadOnlyFilesystem => {
            "앱이 읽기 전용 위치에 있습니다. Tote Notes를 응용 프로그램 폴더로 이동한 뒤 다시 여세요."
                .into()
        }
        // The plugin asks for an administrator first: this is that question turned down.
        Error::Io(io) if io.kind() == ErrorKind::PermissionDenied => {
            "앱을 교체할 권한이 없습니다. 다시 시도하고 관리자 암호를 입력하세요.".into()
        }
        Error::Io(io) if io.kind() == ErrorKind::StorageFull => {
            "디스크 공간이 부족합니다. 공간을 확보하고 다시 시도하세요.".into()
        }
        Error::PreviousAppNotRestored(kept) => format!(
            "기존 앱을 원래 위치로 복원하지 못했습니다. {}에 있는 앱을 응용 프로그램 폴더로 이동하세요.",
            kept.display()
        ),
        _ => format!(
            "다시 시도하세요. 계속 실패하면 {RELEASES}에서 직접 다운로드하세요."
        ),
    }
}

/// `failure_words` for an install, with what becomes of the running version.
pub fn install_failure_words(err: &Error) -> String {
    let words = failure_words(err);
    match err {
        Error::PreviousAppNotRestored(_) => words,
        _ => format!("{words} 현재 버전은 그대로 사용할 수 있습니다."),
    }
}

/// The plugin's own words for the log. A file error can name a path with the person's name in it:
/// only its kind is kept. The address of a download is signed in its query, which is left out.
pub fn failure_log(err: &Error) -> String {
    match err {
        Error::Io(io) => format!("file error: {}", io.kind()),
        Error::PreviousAppNotRestored(_) => "the previous app was not put back".into(),
        Error::Reqwest(failed) => match failed.url().and_then(|url| url.query()) {
            Some(query) => err.to_string().replace(query, "…"),
            None => err.to_string(),
        },
        _ => err.to_string(),
    }
}

/// The releases of this repository, newest first (GitHub REST API). Another address only in a build
/// made for a test (scripts/update-local-test.sh): nothing at run time changes it.
const RELEASES_API: &str = match option_env!("TOTE_UPDATE_RELEASES_API") {
    Some(url) => url,
    None => "https://api.github.com/repos/jang2162/tote-notes/releases?per_page=30",
};

/// What of a release the preview channel goes by.
#[derive(Debug, Deserialize)]
pub struct Release {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Debug, Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
}

/// The `latest.json` of the highest version among `releases`, stable ones included, so a preview
/// moves on to the stable version it became. Passed over: drafts, tags that are no version, and a
/// release with no `latest.json` (its files are still going up).
fn newest_manifest(releases: &[Release]) -> Option<&str> {
    releases
        .iter()
        .filter(|release| !release.draft)
        .filter_map(|release| {
            let version = Version::parse(release.tag_name.strip_prefix('v')?).ok()?;
            let manifest = release.assets.iter().find(|a| a.name == "latest.json")?;
            Some((version, manifest.browser_download_url.as_str()))
        })
        .max_by(|a, b| a.0.cmp(&b.0))
        .map(|(_, url)| url)
}

async fn releases(url: &str) -> Result<Vec<Release>, CheckError> {
    // The updater's own, which it sets before its first request; already set, it stays.
    let _ = rustls::crypto::ring::default_provider().install_default();
    let response = reqwest::Client::builder()
        .timeout(CHECK_TIMEOUT)
        // GitHub refuses a request without one.
        .user_agent("tote-notes")
        .build()?
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await?;
    match response.status().as_u16() {
        403 | 429 => return Err(CheckError::RateLimited),
        _ => response.error_for_status_ref()?,
    };
    Ok(serde_json::from_slice(&response.bytes().await?)?)
}

/// Sends the check for `channel`. A failure is said in words for a manual check; the one at launch
/// keeps quiet.
async fn check(app: &AppHandle, channel: UpdateChannel) -> Result<Option<Update>, CheckError> {
    let mut updater = app
        .updater_builder()
        .timeout(CHECK_TIMEOUT)
        .configure_client(|client| stall_limit(client, STALL_TIMEOUT));
    if channel == UpdateChannel::Preview {
        let releases = releases(RELEASES_API).await?;
        let Some(manifest) = newest_manifest(&releases) else {
            return Ok(None);
        };
        updater = updater.endpoints(vec![manifest.parse().map_err(Error::from)?])?;
    }
    Ok(updater.build()?.check().await?)
}

/// `check` on the channel as it is set now, with the round it was sent in. One the channel changed
/// under is sent again: whoever asked gets the answer of the channel picked.
async fn check_channel(app: &AppHandle) -> Result<Option<(Update, u64)>, CheckError> {
    let updates = app.state::<Updates>();
    loop {
        let round = updates.round();
        let channel = app.state::<AppCore>().settings().updates.channel;
        let found = check(app, channel).await;
        if updates.round() == round {
            return Ok(found?.map(|update| (update, round)));
        }
    }
}

/// Who found an update (`AppCore::found_update`): the check at launch only puts up the button;
/// the menu's check was asked for, so it also asks — in the window it was picked in, if any.
#[derive(Clone, Copy, Debug)]
pub enum Found<'a> {
    AtLaunch,
    Asked { window: Option<&'a str> },
}

/// Keeps `update` and hands it to the windows (`AppCore::found_update`). `false` when no window is
/// open: it waits for the next one. One whose channel was left since is dropped.
fn offer(app: &AppHandle, (update, round): (Update, u64), found: Found<'_>) -> bool {
    let Some((kept, status)) = app.state::<Updates>().found(round, update) else {
        return true;
    };
    let tell = app
        .state::<AppCore>()
        .found_update(UpdateOffer::of(&kept, status), found);
    tell_windows(app, &tell);
    !tell.is_empty()
}

fn tell_windows(app: &AppHandle, labels: &[String]) {
    for label in labels {
        let _ = app.emit_to(EventTarget::webview_window(label), "tote://pending", ());
    }
}

/// The update kept and how far it is now (`current_update`); `None` before one is found.
pub fn current_offer(app: &AppHandle) -> Option<UpdateOffer> {
    app.state::<Updates>()
        .current()
        .map(|(update, status)| UpdateOffer::of(&update, status))
}

/// The check at launch, unless this build does not check (`checks_allowed`) or the person turned
/// it off. A found update only puts up the button: nobody asked, so no dialog opens. Call once,
/// from `setup`.
pub fn start(app: &AppHandle) {
    if !allowed() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        tauri::async_runtime::block_on(check_quietly(&app, async {
            std::thread::sleep(STARTUP_DELAY);
        }));
    });
}

/// The check nobody asked for by name, once `delay` is over: a found update puts up the button and
/// a failure goes to the log.
async fn check_quietly(app: &AppHandle, delay: impl Future<Output = ()>) {
    let found = startup_check(
        delay,
        || app.state::<AppCore>().settings().updates.auto_check,
        || async { check_channel(app).await.map_err(|err| err.log()) },
    )
    .await;
    match found {
        StartupCheck::Found(update) => {
            offer(app, update, Found::AtLaunch);
        }
        StartupCheck::Failed(err) => eprintln!("tote: could not check for updates: {err}"),
        StartupCheck::Off | StartupCheck::None => {}
    }
}

/// The channel was changed in the settings: the update found on the one left is taken back, button
/// and all, and the new one is checked at once — unless the person turned the checks off, when
/// only 「업데이트 확인…」 sends anything. One being downloaded goes the same way once its download
/// ends (`commands::install_update`); one installed already stays.
pub fn channel_changed(app: &AppHandle) {
    if app.state::<Updates>().leave_channel() {
        withdraw_and_check(app);
    }
}

/// The update kept was dropped with its channel: its button comes down in every window, and the
/// channel picked is checked as the setting has it.
pub fn withdraw_and_check(app: &AppHandle) {
    tell_windows(app, &app.state::<AppCore>().withdraw_update());
    if !allowed() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move { check_quietly(&app, async {}).await });
}

/// 「업데이트 확인…」: checks whatever the setting says — the person asked. A found update is
/// offered in `window`, or in a window opened for it when none is (tote in the Dock only); anything
/// else is said in a message box. Asked again before the answer is in, one check answers both.
pub fn check_now(app: &AppHandle, window: Option<String>) {
    if !allowed() {
        tell(app, "개발 빌드는 업데이트를 확인하지 않습니다.".into());
        return;
    }
    if !app.state::<Updates>().ask() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let found = check_channel(&app).await;
        app.state::<Updates>().answered();
        match found {
            Ok(Some(update)) => {
                // The window opened takes the waiting offer as it registers.
                let window = window.as_deref();
                if !offer(&app, update, Found::Asked { window }) {
                    windows::open_latest(&app);
                }
            }
            Ok(None) => tell(
                &app,
                format!(
                    "최신 버전입니다. (Tote Notes {})",
                    app.package_info().version
                ),
            ),
            Err(err) => {
                eprintln!("tote: could not check for updates: {}", err.log());
                tell(
                    &app,
                    format!("업데이트를 확인하지 못했습니다. {}", err.words()),
                );
            }
        }
    });
}

fn tell(app: &AppHandle, message: String) {
    app.dialog()
        .message(message)
        .title("업데이트 확인")
        .show(|_| {});
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Instant;

    use super::*;

    #[test]
    fn checks_are_off_in_debug_builds_unless_asked() {
        assert!(checks_allowed(false, false));
        assert!(!checks_allowed(true, false));
        assert!(checks_allowed(true, true));
    }

    #[test]
    fn a_check_asked_for_twice_is_sent_once() {
        let updates = Updates::<u32>::default();
        assert!(updates.ask());
        assert!(!updates.ask());
        // The answer is in, whatever it was: the next one asked for is a check of its own.
        updates.answered();
        assert!(updates.ask());
    }

    #[test]
    fn the_startup_check_reads_the_setting_when_it_runs() {
        // Turned off during the delay: the check that comes after it sends nothing.
        let on = AtomicBool::new(true);
        let calls = Cell::new(0);
        let result = tauri::async_runtime::block_on(startup_check(
            async { on.store(false, Ordering::SeqCst) },
            || on.load(Ordering::SeqCst),
            || async {
                calls.set(calls.get() + 1);
                Ok(Some(1))
            },
        ));
        assert_eq!(result, StartupCheck::Off);
        assert_eq!(calls.get(), 0);

        let check = |answer: Result<Option<u32>, String>| {
            let calls = Cell::new(0);
            let result = tauri::async_runtime::block_on(startup_check(
                async {},
                || true,
                || async {
                    calls.set(calls.get() + 1);
                    answer
                },
            ));
            assert_eq!(calls.get(), 1);
            result
        };
        assert_eq!(check(Ok(Some(7))), StartupCheck::Found(7));
        assert_eq!(check(Ok(None)), StartupCheck::None);
        assert_eq!(
            check(Err("offline".into())),
            StartupCheck::Failed("offline".into())
        );
    }

    #[test]
    fn a_restart_needs_an_installed_update() {
        let begun = Cell::new(0);
        let begin = |result: Result<(), RestartBusy>| {
            || {
                begun.set(begun.get() + 1);
                result
            }
        };
        // Not installed in this run: a page's mistake does not restart tote for nothing.
        assert_eq!(try_restart(false, begin(Ok(()))), Err("not-installed"));
        assert_eq!(begun.get(), 0);
        assert_eq!(try_restart(true, begin(Err(RestartBusy))), Err("busy"));
        assert_eq!(try_restart(true, begin(Ok(()))), Ok(()));
        assert_eq!(begun.get(), 2);
    }

    /// A check that finds `version`, with no change of channel under it.
    fn found(updates: &Updates<u32>, version: u32) -> (u32, OfferStatus) {
        updates.found(updates.round(), version).unwrap()
    }

    #[test]
    fn leaving_a_channel_drops_what_it_found() {
        let updates = Updates::<u32>::default();
        found(&updates, 7);
        // A check is still out when the channel changes.
        let before = updates.round();
        assert!(updates.leave_channel());
        assert_eq!(updates.current(), None);
        assert_eq!(updates.begin_install(|_| true), Err("no-update"));
        assert_eq!(updates.found(before, 8), None);
        assert_eq!(updates.current(), None);
        assert_eq!(found(&updates, 6), (6, OfferStatus::Available));
    }

    /// Runs the install of the update kept, its download answering `download` with the channel
    /// changed meanwhile or as it is written, and whether it was written over the app.
    fn install(
        updates: &Updates<u32>,
        leave: Option<&str>,
        download: Result<(), &'static str>,
        written: Result<(), &'static str>,
    ) -> (Install<&'static str>, bool) {
        let wrote = Cell::new(false);
        let end = tauri::async_runtime::block_on(run_install(
            updates,
            async {
                if leave == Some("downloading") {
                    // Nothing is taken back yet: the button says it is being downloaded.
                    assert!(!updates.leave_channel());
                    assert_eq!(updates.current(), Some((7, OfferStatus::Installing)));
                }
                download
            },
            |()| {
                wrote.set(true);
                if leave == Some("writing") {
                    assert!(!updates.leave_channel());
                }
                written
            },
        ));
        (end, wrote.get())
    }

    fn installing_7() -> Updates<u32> {
        let updates = Updates::<u32>::default();
        found(&updates, 7);
        assert_eq!(updates.begin_install(|_| true), Ok(Some(7)));
        updates
    }

    #[test]
    fn an_update_downloaded_as_its_channel_is_left_is_not_installed() {
        let updates = installing_7();
        assert_eq!(
            install(&updates, Some("downloading"), Ok(()), Ok(())),
            (Install::Dropped(None), false)
        );
        assert!(!updates.installed());
        assert_eq!(updates.current(), None);
        assert_eq!(updates.begin_install(|_| true), Err("no-update"));
        // The channel picked has its own, whose install is an ordinary one.
        found(&updates, 8);
        assert_eq!(updates.begin_install(|_| true), Ok(Some(8)));
        assert_eq!(
            install(&updates, None, Ok(()), Ok(())),
            (Install::Done, true)
        );
        assert!(updates.installed());
        // Installed, it is on the disk: a change of channel takes nothing back.
        assert!(!updates.leave_channel());
        assert_eq!(updates.current(), Some((8, OfferStatus::Installed)));
    }

    #[test]
    fn an_update_being_written_as_its_channel_is_left_is_installed() {
        let updates = installing_7();
        assert_eq!(
            install(&updates, Some("writing"), Ok(()), Ok(())),
            (Install::Done, true)
        );
        assert_eq!(updates.current(), Some((7, OfferStatus::Installed)));
    }

    #[test]
    fn a_failed_install_is_kept_unless_its_channel_was_left() {
        let updates = installing_7();
        assert_eq!(
            install(&updates, None, Err("offline"), Ok(())),
            (Install::Failed("offline"), false)
        );
        assert_eq!(updates.begin_install(|_| true), Ok(Some(7)));
        // 「다시 시도」 does not bring in a version of the channel left.
        assert_eq!(
            install(&updates, Some("downloading"), Err("offline"), Ok(())),
            (Install::Dropped(Some("offline")), false)
        );
        assert_eq!(updates.current(), None);
        let updates = installing_7();
        assert_eq!(
            install(&updates, Some("writing"), Ok(()), Err("read-only")),
            (Install::Dropped(Some("read-only")), true)
        );
        assert_eq!(updates.current(), None);
    }

    #[test]
    fn only_the_version_the_window_shows_is_installed() {
        let updates = Updates::<u32>::default();
        found(&updates, 7);
        // The channel was changed in another window while this one asked about 7.
        assert!(updates.leave_channel());
        assert_eq!(updates.begin_install(|shown| *shown == 7), Err("no-update"));
        found(&updates, 6);
        assert_eq!(
            updates.begin_install(|shown| *shown == 7),
            Err("other-update")
        );
        assert_eq!(updates.current(), Some((6, OfferStatus::Available)));
        assert_eq!(updates.begin_install(|shown| *shown == 6), Ok(Some(6)));
        // Not said to be downloading in another window, or installed: 6 is.
        assert_eq!(
            updates.begin_install(|shown| *shown == 7),
            Err("other-update")
        );
        updates.end_install(true);
        assert_eq!(
            updates.begin_install(|shown| *shown == 7),
            Err("other-update")
        );
    }

    /// `tag`s as GitHub lists them, each with its `latest.json`.
    fn listed(tags: &[&str]) -> Vec<Release> {
        let release = |tag: &&str| {
            serde_json::json!({
                "tag_name": tag,
                "draft": false,
                "prerelease": tag.contains('-'),
                "assets": [
                    {"name": "SHA256SUMS", "browser_download_url": "https://x/SHA256SUMS"},
                    {"name": "latest.json", "browser_download_url": format!("https://x/{tag}")},
                ],
            })
        };
        let list = tags.iter().map(release).collect();
        serde_json::from_value(serde_json::Value::Array(list)).unwrap()
    }

    #[test]
    fn preview_takes_the_highest_version_of_both_kinds() {
        for (tags, newest) in [
            // By version, not by order or by letter.
            (
                &["v0.11.0-preview.9", "v0.11.0-preview.10", "v0.10.0"][..],
                "https://x/v0.11.0-preview.10",
            ),
            // The stable version a preview became, and a later one.
            (&["v0.11.0-preview.10", "v0.11.0"], "https://x/v0.11.0"),
            (&["v0.11.0-preview.2", "v0.12.1"], "https://x/v0.12.1"),
            // Tags that are no version of this app.
            (
                &["nightly", "cli-v9.0.0", "v9", "v0.1.0"],
                "https://x/v0.1.0",
            ),
        ] {
            assert_eq!(newest_manifest(&listed(tags)), Some(newest), "{tags:?}");
        }
        assert_eq!(newest_manifest(&[]), None);
    }

    #[test]
    fn preview_passes_over_drafts_and_releases_without_a_manifest() {
        let mut releases = listed(&["v0.3.0", "v0.2.0", "v0.1.0"]);
        releases[0].draft = true;
        releases[1].assets.pop();
        assert_eq!(newest_manifest(&releases), Some("https://x/v0.1.0"));
    }

    fn list_from(head: &'static [u8], body: &'static [u8]) -> Result<Vec<Release>, CheckError> {
        let url = serve(vec![(Duration::ZERO, head), (Duration::ZERO, body)]);
        tauri::async_runtime::block_on(releases(&url))
    }

    #[test]
    fn the_list_of_releases_is_read_and_a_refusal_says_why() {
        let list = list_from(
            b"HTTP/1.1 200 OK\r\nContent-Length: 23\r\n\r\n",
            br#"[{"tag_name":"v0.1.0"}]"#,
        );
        assert_eq!(list.unwrap()[0].tag_name, "v0.1.0");
        let refused = |head| {
            let err = list_from(head, b"").unwrap_err();
            (err.words(), err.log())
        };
        let (words, _) = refused(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
        assert!(words.contains("요청 한도"), "{words}");
        let (words, log) = refused(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n");
        assert!(words.contains("네트워크"), "{words}");
        assert!(log.contains("502"), "{log}");
    }

    /// Serves one response of `parts`, with a pause before each, then holds the connection open.
    fn serve(parts: Vec<(Duration, &'static [u8])>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = Vec::new();
            let mut byte = [0u8; 1];
            while !request.ends_with(b"\r\n\r\n") && stream.read(&mut byte).unwrap() == 1 {
                request.push(byte[0]);
            }
            for (pause, bytes) in parts {
                std::thread::sleep(pause);
                if stream.write_all(bytes).is_err() {
                    return;
                }
            }
            std::thread::sleep(Duration::from_secs(30));
        });
        format!("http://{address}/")
    }

    fn download(url: &str, after: Duration) -> Result<Vec<u8>, reqwest::Error> {
        // What the updater does before its first request (`Updater::check`).
        let _ = rustls::crypto::ring::default_provider().install_default();
        tauri::async_runtime::block_on(async {
            let client = stall_limit(reqwest::ClientBuilder::new(), after).build()?;
            Ok(client.get(url).send().await?.bytes().await?.to_vec())
        })
    }

    const HEAD: &[u8] = b"HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\n";

    #[test]
    fn a_stalled_download_fails() {
        let url = serve(vec![(Duration::ZERO, HEAD), (Duration::ZERO, b"abc")]);
        let started = Instant::now();
        let err = download(&url, Duration::from_millis(300)).unwrap_err();
        assert!(err.is_timeout(), "{err:?}");
        assert!(started.elapsed() < Duration::from_secs(10));
        assert!(failure_words(&Error::Reqwest(err)).contains("네트워크"));
    }

    /// GitHub sends a download on to an address signed in its query.
    #[test]
    fn the_log_keeps_no_query_of_an_address() {
        let signed = serve(vec![(Duration::ZERO, HEAD), (Duration::ZERO, b"abc")]);
        let signed = format!("{signed}/tote.tar.gz?sig=secret&jwt=token");
        let moved =
            format!("HTTP/1.1 302 Found\r\nLocation: {signed}\r\nContent-Length: 0\r\n\r\n");
        let url = serve(vec![(Duration::ZERO, moved.leak().as_bytes())]);
        let err = download(&url, Duration::from_millis(300)).unwrap_err();
        assert!(err.to_string().contains("sig=secret"), "{err}");
        let log = failure_log(&Error::Reqwest(err));
        assert!(!log.contains("secret") && !log.contains("token"), "{log}");
        assert!(log.contains("/tote.tar.gz"), "{log}");
    }

    #[test]
    fn a_failure_says_what_to_do_and_keeps_the_plugins_words_for_the_log() {
        let io = |kind: ErrorKind| Error::Io(std::io::Error::new(kind, "/Users/someone/x"));
        let mismatch = Error::SignedVersionMismatch {
            signed: "0.1.0".into(),
            announced: "0.2.0".into(),
        };
        for (err, part) in [
            (Error::ReleaseNotFound, RELEASES),
            (
                Error::TargetsNotFound(vec!["darwin".into()]),
                "이 Mac에 맞는",
            ),
            (mismatch, "서명이 맞지 않아"),
            (Error::MissingSignedVersion, "서명이 맞지 않아"),
            (Error::Network("status: 503".into()), "네트워크"),
            (
                io(ErrorKind::ReadOnlyFilesystem),
                "응용 프로그램 폴더로 이동",
            ),
            (io(ErrorKind::PermissionDenied), "관리자 암호"),
            (io(ErrorKind::StorageFull), "공간을 확보하고"),
            (io(ErrorKind::Other), RELEASES),
        ] {
            let words = install_failure_words(&err);
            assert!(words.contains(part), "{err:?}: {words}");
            assert!(words.ends_with("현재 버전은 그대로 사용할 수 있습니다."));
            assert!(!words.contains("someone"), "{words}");
            // Not the plugin's English.
            assert!(!words.contains(&err.to_string()), "{words}");
            assert!(!failure_log(&err).contains("someone"));
        }
        assert_eq!(
            failure_log(&Error::ReleaseNotFound),
            Error::ReleaseNotFound.to_string()
        );
        // The app is no longer where it was: the one failure whose path the person needs.
        let moved = Error::PreviousAppNotRestored("/Users/someone/tote.app".into());
        let words = install_failure_words(&moved);
        assert!(words.contains("/Users/someone/tote.app"));
        assert!(!words.contains("그대로 쓸 수"));
        assert!(!failure_log(&moved).contains("someone"));
    }

    #[test]
    fn a_slow_download_that_keeps_coming_is_not_cut() {
        // Longer in all than the limit, but never that long without a byte.
        let step = Duration::from_millis(150);
        let parts = [&b"a"[..], b"b", b"c", b"d", b"e", b"f"];
        let mut body = vec![(Duration::ZERO, HEAD)];
        body.extend(parts.iter().map(|part| (step, *part)));
        let url = serve(body);
        let started = Instant::now();
        assert_eq!(
            download(&url, Duration::from_millis(500)).unwrap(),
            b"abcdef"
        );
        assert!(started.elapsed() > Duration::from_millis(500));
    }

    #[test]
    fn the_new_version_starts_with_no_request() {
        let binary = Path::new("/Applications/tote.app/Contents/MacOS/tote");
        let command = relaunch_command(binary);
        assert_eq!(command.get_program(), binary);
        // Not this launch's arguments: a `--tote-request` there would be handled twice.
        assert_eq!(command.get_args().count(), 0);
    }

    #[test]
    fn a_relaunch_is_asked_for_only_by_the_restart() {
        let updates = Updates::<u32>::default();
        assert!(!updates.relaunching());
        updates.relaunch_on_exit();
        assert!(updates.relaunching());
    }

    #[test]
    fn an_install_runs_once_and_a_failed_one_can_be_retried() {
        let updates = Updates::<u32>::default();
        assert_eq!(updates.begin_install(|_| true), Err("no-update"));
        assert_eq!(found(&updates, 7), (7, OfferStatus::Available));
        assert_eq!(updates.begin_install(|_| true), Ok(Some(7)));
        assert_eq!(updates.begin_install(|_| true), Err("installing"));
        // A newer find does not replace the one being installed, and is offered as downloading.
        assert_eq!(found(&updates, 8), (7, OfferStatus::Installing));
        updates.end_install(false);
        assert!(!updates.installed());
        assert_eq!(updates.begin_install(|_| true), Ok(Some(7)));
        updates.end_install(true);
        assert!(updates.installed());
    }

    #[test]
    fn an_installed_update_is_not_downloaded_again() {
        let updates = Updates::<u32>::default();
        found(&updates, 7);
        assert_eq!(updates.begin_install(|_| true), Ok(Some(7)));
        updates.end_install(true);
        // The menu's check finds it again (the running version is still the old one): it asks
        // only for the restart, and an install asked for anyway downloads nothing.
        assert_eq!(found(&updates, 7), (7, OfferStatus::Installed));
        assert_eq!(updates.begin_install(|_| true), Ok(None));
        assert!(updates.installed());
    }

    #[test]
    fn a_newer_find_names_the_version_this_run_downloads() {
        // The menu's check finds 8 while 7 downloads in another window, then after 7 is in: the
        // button and the dialog both name 7, which the restart starts.
        let updates = Updates::<u32>::default();
        found(&updates, 7);
        assert_eq!(updates.begin_install(|_| true), Ok(Some(7)));
        assert_eq!(found(&updates, 8), (7, OfferStatus::Installing));
        assert_eq!(updates.current(), Some((7, OfferStatus::Installing)));
        updates.end_install(true);
        assert_eq!(found(&updates, 8), (7, OfferStatus::Installed));
        assert_eq!(updates.current(), Some((7, OfferStatus::Installed)));
        // A failed install keeps nothing in: the newer find replaces it.
        let updates = Updates::<u32>::default();
        found(&updates, 7);
        assert_eq!(updates.begin_install(|_| true), Ok(Some(7)));
        updates.end_install(false);
        assert_eq!(found(&updates, 8), (8, OfferStatus::Available));
    }

    #[test]
    fn the_button_reads_how_far_the_update_is_when_pressed() {
        let updates = Updates::<u32>::default();
        assert_eq!(updates.current(), None);
        found(&updates, 7);
        assert_eq!(updates.current(), Some((7, OfferStatus::Available)));
        // Another window began downloading it after the button went up.
        assert_eq!(updates.begin_install(|_| true), Ok(Some(7)));
        assert_eq!(updates.current(), Some((7, OfferStatus::Installing)));
        updates.end_install(true);
        assert_eq!(updates.current(), Some((7, OfferStatus::Installed)));
    }
}
