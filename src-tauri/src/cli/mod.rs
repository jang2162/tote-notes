//! The `tote` shell command (spec 「`tote` CLI」). The script in the app bundle runs the app binary
//! with `TOTE_CLI=1`; that process checks the arguments, prints problems to stderr, hands a
//! `CliRequest` to the app (starting it when needed) and exits — the shell never waits for tote.

pub mod front;
pub mod install;

use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::workspace::names::is_valid_file_name;
use crate::workspace::Workspace;

/// A request travels as one argument, `--tote-request=<json>`: in the app's own argv on a fresh
/// launch, or in the argv single-instance forwards to a running app.
pub const REQUEST_FLAG: &str = "--tote-request=";

pub const USAGE: &str = "사용법: tote [-w 워크스페이스] [--import] [파일…] [-]
  tote                 앱을 앞으로 가져오기
  tote a.sh b.md       가장 최근 창에 외부 탭으로 열기
  tote -w 업무 a.sh    그 워크스페이스에서 열기
  tote --import a.sh   워크스페이스로 복사해 메모로 열기
  echo 내용 | tote -   표준 입력으로 새 메모 만들기";

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliRequest {
    /// Folder name under the workspace root (`-w`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace: Option<String>,
    /// Absolute paths; folders were already turned away.
    #[serde(default)]
    pub files: Vec<PathBuf>,
    #[serde(default)]
    pub import: bool,
    /// Text read from stdin (`tote -`), parked in a file under the app data folder.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stdin_file: Option<PathBuf>,
    /// What was turned away before the request reached the app, for the window that takes it to
    /// say: the files macOS opened with tote (`opened`) have no shell to answer. Never on the
    /// wire — the `tote` command prints its own.
    #[serde(skip)]
    pub notices: Vec<String>,
}

impl CliRequest {
    pub fn to_arg(&self) -> String {
        let json = serde_json::to_string(self).expect("plain data always serialises");
        format!("{REQUEST_FLAG}{json}")
    }

    /// The files macOS hands tote — Finder's 「다음으로 열기」, tote as a file's default app,
    /// `open -a` — asked as `tote <파일…>` asks: external tabs in the latest window, a folder
    /// turned away as `resolve` turns it away.
    pub fn opened(urls: &[tauri::Url]) -> CliRequest {
        let mut request = CliRequest::default();
        for url in urls {
            match url.to_file_path() {
                Ok(path) if path.is_dir() => request.notices.push(folder_refused(&path)),
                Ok(path) => request.files.push(path),
                Err(()) => eprintln!("tote: {}", address_refused(url)),
            }
        }
        request
    }

    pub fn find_in<I, S>(args: I) -> Option<CliRequest>
    where
        I: IntoIterator<Item = S>,
        S: AsRef<str>,
    {
        args.into_iter().find_map(|arg| {
            let json = arg.as_ref().strip_prefix(REQUEST_FLAG)?;
            match serde_json::from_str(json) {
                Ok(request) => Some(request),
                Err(err) => {
                    // Nothing else records a CLI/app version mismatch: the app would just come
                    // to the front and open nothing.
                    eprintln!("tote: 요청을 읽지 못했습니다: {err}");
                    None
                }
            }
        })
    }
}

/// For the log. The rest of the address can hold a password or a token.
fn address_refused(url: &tauri::Url) -> String {
    format!("파일이 아닌 주소는 열 수 없습니다: {}", url.scheme())
}

#[derive(Debug, PartialEq)]
pub enum Parsed {
    Help,
    Run {
        workspace: Option<String>,
        paths: Vec<String>,
        import: bool,
        stdin: bool,
    },
}

#[derive(Debug, PartialEq, thiserror::Error)]
pub enum UsageError {
    #[error("알 수 없는 옵션: {0}")]
    UnknownOption(String),
    #[error("-w 뒤에 워크스페이스 이름이 필요합니다")]
    MissingWorkspace,
}

pub fn parse_args(args: &[String]) -> Result<Parsed, UsageError> {
    let mut workspace = None;
    let mut paths = Vec::new();
    let (mut import, mut stdin, mut only_paths) = (false, false, false);
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        if only_paths {
            paths.push(arg.clone());
            continue;
        }
        match arg.as_str() {
            "-h" | "--help" => return Ok(Parsed::Help),
            "-w" | "--workspace" => {
                workspace = Some(args.next().ok_or(UsageError::MissingWorkspace)?.clone())
            }
            "--import" => import = true,
            "-" => stdin = true,
            "--" => only_paths = true,
            option if option.starts_with('-') => {
                return Err(UsageError::UnknownOption(option.to_string()))
            }
            _ => paths.push(arg.clone()),
        }
    }
    Ok(Parsed::Run {
        workspace,
        paths,
        import,
        stdin,
    })
}

/// `cwd.join(path)` with `.` and `..` folded away without touching the disk: the path may not
/// exist yet (`tote new.txt` creates it on ⌘S), and links stay as the person typed them.
/// `link/..` is walked as text, not through the link, so it can name a different file than the
/// shell's `cat link/../f` does.
pub fn absolute(cwd: &Path, path: &str) -> PathBuf {
    let mut out = PathBuf::new();
    for component in cwd.join(path).components() {
        match component {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

pub struct Resolved {
    pub request: CliRequest,
    /// Lines for stderr; any of them makes the exit code 1.
    pub rejected: Vec<String>,
}

/// Checks the arguments before the app sees them, because only this process can still answer the
/// shell. An unknown `-w` workspace stops everything; folders are turned away one by one.
pub fn resolve(
    workspace: Option<String>,
    paths: &[String],
    import: bool,
    cwd: &Path,
    workspace_root: &Path,
) -> Result<Resolved, String> {
    if let Some(name) = &workspace {
        if !is_valid_file_name(name) || !Workspace::is_workspace(&workspace_root.join(name)) {
            return Err(format!("워크스페이스가 없습니다: {name}"));
        }
    }
    let mut files = Vec::new();
    let mut rejected = Vec::new();
    for path in paths {
        let path = absolute(cwd, path);
        if path.is_dir() {
            rejected.push(folder_refused(&path));
        } else if import && !path.is_file() {
            rejected.push(format!("가져올 파일이 없습니다: {}", path.display()));
        } else {
            files.push(path);
        }
    }
    Ok(Resolved {
        request: CliRequest {
            workspace,
            files,
            import,
            ..CliRequest::default()
        },
        rejected,
    })
}

fn folder_refused(path: &Path) -> String {
    format!("폴더는 열 수 없습니다: {}", path.display())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn options_and_paths() {
        assert_eq!(
            parse_args(&args(&[
                "-w", "업무", "--import", "a.sh", "-", "--", "-x.txt"
            ]))
            .unwrap(),
            Parsed::Run {
                workspace: Some("업무".into()),
                paths: args(&["a.sh", "-x.txt"]),
                import: true,
                stdin: true
            }
        );
        assert_eq!(
            parse_args(&[]).unwrap(),
            Parsed::Run {
                workspace: None,
                paths: vec![],
                import: false,
                stdin: false
            }
        );
        assert_eq!(parse_args(&args(&["--help"])).unwrap(), Parsed::Help);
        assert_eq!(
            parse_args(&args(&["-w"])),
            Err(UsageError::MissingWorkspace)
        );
        assert_eq!(
            parse_args(&args(&["--wait"])),
            Err(UsageError::UnknownOption("--wait".into()))
        );
    }

    #[test]
    fn relative_paths_resolve_against_the_calling_folder() {
        let cwd = Path::new("/Users/me/작업");
        assert_eq!(absolute(cwd, "a.sh"), PathBuf::from("/Users/me/작업/a.sh"));
        assert_eq!(
            absolute(cwd, "../b/./c.md"),
            PathBuf::from("/Users/me/b/c.md")
        );
        assert_eq!(absolute(cwd, "/etc/hosts"), PathBuf::from("/etc/hosts"));
        assert_eq!(absolute(Path::new("/"), "../../x"), PathBuf::from("/x"));
    }

    #[test]
    fn folders_are_rejected_one_by_one() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("폴더")).unwrap();
        fs::write(dir.path().join("a.sh"), "").unwrap();
        let resolved = resolve(
            None,
            &args(&["a.sh", "폴더", "없는.txt"]),
            false,
            dir.path(),
            dir.path(),
        )
        .unwrap();
        assert_eq!(
            resolved.request.files,
            vec![dir.path().join("a.sh"), dir.path().join("없는.txt")]
        );
        assert_eq!(resolved.rejected.len(), 1);
        assert!(resolved.rejected[0].contains("폴더는 열 수 없습니다"));
    }

    #[test]
    fn files_macos_opens_with_tote_are_asked_like_the_tote_command() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("폴더")).unwrap();
        let (a, b) = (dir.path().join("a b.md"), dir.path().join("한글.sh"));
        fs::write(&a, "").unwrap();
        fs::write(&b, "").unwrap();
        let url = |path: &Path| tauri::Url::from_file_path(path).unwrap();
        let request = CliRequest::opened(&[
            url(&a),
            url(&dir.path().join("폴더")),
            "https://example.com/x.md".parse().unwrap(),
            url(&b),
        ]);
        assert_eq!(request.files, vec![a, b]);
        assert_eq!(
            request.notices,
            vec![format!(
                "폴더는 열 수 없습니다: {}",
                dir.path().join("폴더").display()
            )]
        );
        assert_eq!((request.workspace, request.import), (None, false));
        // The notices stay in this process: a request on the wire carries only what it asks.
        let mut sent = CliRequest::opened(&[url(&dir.path().join("폴더"))]);
        sent = CliRequest::find_in([sent.to_arg()]).unwrap();
        assert!(sent.notices.is_empty());
    }

    #[test]
    fn an_address_refused_is_logged_by_its_scheme_alone() {
        let url = "https://someone:pass@example.com/diary?token=abc"
            .parse()
            .unwrap();
        assert_eq!(
            address_refused(&url),
            "파일이 아닌 주소는 열 수 없습니다: https"
        );
    }

    #[test]
    fn importing_needs_an_existing_file() {
        let dir = tempfile::tempdir().unwrap();
        let resolved = resolve(None, &args(&["없음.txt"]), true, dir.path(), dir.path()).unwrap();
        assert!(resolved.request.files.is_empty());
        assert_eq!(resolved.rejected.len(), 1);
    }

    #[test]
    fn an_unknown_workspace_stops_everything() {
        let root = tempfile::tempdir().unwrap();
        crate::workspace::Workspace::create(root.path(), "업무").unwrap();
        assert!(resolve(Some("업무".into()), &[], false, root.path(), root.path()).is_ok());
        assert!(resolve(Some("없는곳".into()), &[], false, root.path(), root.path()).is_err());
        assert!(resolve(Some("../업무".into()), &[], false, root.path(), root.path()).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn the_launcher_script_runs_the_bundled_binary() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        // `=` in the app path is what `env` used to misread as a variable assignment.
        let dir = tempfile::tempdir().unwrap();
        let contents = dir.path().join("a=b/tote.app/Contents");
        fs::create_dir_all(contents.join("Resources/bin")).unwrap();
        fs::create_dir_all(contents.join("MacOS")).unwrap();
        let launcher = contents.join("Resources/bin/tote");
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/tote");
        fs::copy(source, &launcher).unwrap();
        fs::set_permissions(&launcher, fs::Permissions::from_mode(0o755)).unwrap();
        let fake = contents.join("MacOS/tote");
        fs::write(&fake, "#!/bin/sh\nprintf '%s\\n' \"$TOTE_CLI\" \"$@\"\n").unwrap();
        fs::set_permissions(&fake, fs::Permissions::from_mode(0o755)).unwrap();
        let shell_command = dir.path().join("tote");
        symlink(&launcher, &shell_command).unwrap();

        let output = std::process::Command::new(&shell_command)
            .args(["a b", "한글", "-x"])
            .output()
            .unwrap();
        assert!(output.status.success(), "{output:?}");
        assert_eq!(
            String::from_utf8_lossy(&output.stdout),
            "1\na b\n한글\n-x\n"
        );
    }

    #[test]
    fn requests_survive_the_trip_through_argv() {
        let request = CliRequest {
            workspace: Some("업무".into()),
            files: vec!["/a b/파일.sh".into()],
            import: true,
            ..CliRequest::default()
        };
        let argv = vec![
            "/Applications/tote.app/Contents/MacOS/tote".to_string(),
            request.to_arg(),
        ];
        assert_eq!(CliRequest::find_in(&argv), Some(request));
        assert_eq!(CliRequest::find_in(["tote"]), None);
    }
}
