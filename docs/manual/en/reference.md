# Reference

The `tote` command, the default shortcuts and the file locations of Tote Notes. This page is for people who look up an exact name or key.

## The `tote` command

Install it in the settings, under **일반 › 터미널에서 tote 명령 사용** (General, Use the tote command in the terminal), or from the menu bar: **Tote Notes › 셸 명령 설치…** (Install shell command). It is linked in `/usr/local/bin`, or in `~/.local/bin` when that folder cannot be written.

| Command                    | What it does                                                    |
| -------------------------- | --------------------------------------------------------------- |
| `tote`                     | Brings the app to the front                                     |
| `tote a.sh b.md`           | Opens the files as external tabs in the latest window           |
| `tote -w <workspace> a.sh` | Opens the file in a window of that workspace                    |
| `tote --import a.sh`       | Copies the file into the workspace and opens the copy as a memo |
| `echo text \| tote -`      | Makes a new memo from the standard input                        |
| `tote --help`              | Prints the usage, in Korean                                     |

An external tab edits the file where it is. Its changes are written when you press ⌘S, unlike a memo, which is saved as you type.

## Default shortcuts

Change them in the settings under **단축키** (Shortcuts).

| Shortcut   | Command                                                  |
| ---------- | -------------------------------------------------------- |
| ⌃⌥N        | **빠른 메모** (Quick note), from any app                 |
| ⌘N         | **새 메모** (New memo)                                   |
| ⌥⌘N        | **새 창** (New window)                                   |
| ⌘O         | **파일 열기…** (Open file)                               |
| ⌘P         | **빠른 열기…** (Quick open). Type `>` first for commands |
| ⌘S         | **저장** (Save)                                          |
| ⌘W         | **탭 닫기** (Close tab)                                  |
| ⇧⌘W        | **창 닫기** (Close window)                               |
| ⇧⌘O        | **워크스페이스 열기…** (Open workspace)                  |
| ⇧⌘N        | **새 워크스페이스…** (New workspace)                     |
| ⌃1 – ⌃9    | Workspaces 1 to 9. These cannot be changed               |
| ⌘B         | **사이드바 접기/펼치기** (Toggle the sidebar)            |
| ⌘F         | **찾기…** (Find) in the open tab                         |
| ⌥⌘F        | **바꾸기…** (Replace) in the open tab                    |
| ⇧⌘F        | **워크스페이스 검색** (Workspace search)                 |
| ⌘\\        | **오른쪽으로 분할** (Split right)                        |
| ⇧⌘\\       | **아래로 분할** (Split down)                             |
| ⌥⌘ + arrow | Move to the pane in that direction                       |
| ⇧⌘] / ⇧⌘[  | Next tab / previous tab                                  |
| ⇧⌘P        | **미리보기 전환** (Toggle the preview)                   |
| ⌥Z         | **줄 바꿈** (Wrap lines)                                 |
| ⌘,         | **설정…** (Settings). This cannot be changed             |

In a window under 640px wide the sidebar is out of the way, and ⌘B brings it over the editor.

## File locations

| Path                                               | Content                                       |
| -------------------------------------------------- | --------------------------------------------- |
| `~/.tote/<workspace>/`                             | The memos of a workspace, as plain text files |
| `~/Library/Application Support/tote/settings.json` | The settings                                  |
| `~/Library/Application Support/tote/backups/`      | The snapshots of each workspace               |
| `~/Library/Application Support/tote/extensions/`   | The extensions you installed                  |

A snapshot is taken every 10 minutes when something changed. All snapshots of the last 24 hours are kept, then the last one of each day for 30 days. Files over 100 MB are left out.

## Next

- [Settings](configuration.md)
- [Troubleshooting](troubleshooting.md)
