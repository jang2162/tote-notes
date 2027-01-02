# Troubleshooting

What to do when Tote Notes does not update, the `tote` command does not run, or a memo is gone. This page is for people who met one of these problems.

## The update fails because the app is in a read-only place

- **What you see:** **업데이트하지 못했습니다** (The update failed), with `읽기 전용` or `Read-only file system`.
- **Cause:** the app runs from the disk image, or from the Downloads folder, where macOS opens it as a read-only copy.
- **Fix:** quit the app, move Tote Notes to the Applications folder and open it from there. Then choose **Tote Notes › 업데이트 확인…** (Check for updates).

If the update still fails, download the new version from the [latest release](https://github.com/jang2162/tote-notes/releases/latest) and replace the app. Your memos and settings are outside the app and stay.

## The shell says `command not found: tote`

- **Cause:** the command was linked in `~/.local/bin`, and the shell does not look there.
- **Fix:** add this line to `~/.zshrc` and open a new terminal window.

  ```bash
  export PATH="$HOME/.local/bin:$PATH"
  ```

## The shell command is not installed because `tote` exists

- **What you see:** `…/tote에 Tote Notes가 만들지 않은 파일이 이미 있습니다` (a file Tote Notes did not make is already there), or in the settings `… 파일이 있어 설치할 수 없습니다`.
- **Cause:** another program has a command of the same name. Tote Notes does not replace it.
- **Fix:** rename or remove the other command if you do not need it, then install the shell command again.

## A memo is gone or has the wrong text

- **Memo deleted just now:** press **되돌리기** (Undo) beside the message in the status bar. ⌘Z does not bring a memo back.
- **Deleted memo:** open the trash at the bottom of the sidebar, right-click the memo and choose **복원** (Restore).
- **Wrong text:** right-click the memo and choose **이전 버전…** (Previous versions). Each snapshot shows the lines that restoring it would add and remove. ⌘Z takes a restore back.

## Another app changed the file you are editing

- **What you see:** `다른 앱에서 이 파일을 변경했습니다. 사용할 버전을 선택하세요.` (another app changed this file, choose the version to use).
- **Cause:** the file changed while you had text in it that was not saved. Tote Notes writes over neither text until you choose.
- **Fix:** choose **비교…** (Compare) to see the lines that differ. **파일 버전 사용** takes the file's text, **내 변경 사항 사용** writes yours over it. ⌘Z brings back the one you did not choose, until the tab closes.

## ⌃⌥N does nothing in other apps

- **Cause:** Tote Notes is not running, or another app uses the same keys.
- **Fix:** open Tote Notes. If the keys still do nothing, choose other keys for **빠른 메모** (Quick note) in the settings under **단축키** (Shortcuts).

## Next

- [Settings](configuration.md)
- [The `tote` command, shortcuts and file locations](reference.md)
