# Settings

Every setting of Tote Notes, its default and what it changes. This page is for people who want to adjust the app.

Press ⌘, to open the settings. A change is saved at once. The names in **bold** are the ones on the screen.

## 일반 (General)

| Setting                                                     | Values                        | Default   | What it does                                                      |
| ----------------------------------------------------------- | ----------------------------- | --------- | ----------------------------------------------------------------- |
| **워크스페이스 루트** (Workspace root)                      | folder                        | `~/.tote` | Where workspaces are kept                                         |
| **실행할 때 업데이트 확인** (Check for updates at launch)   | on, off                       | on        | Asks GitHub for a new version when the app starts                 |
| **업데이트 채널** (Update channel)                          | 정식 (stable), 시험 (preview) | 정식      | Which versions an update may be                                   |
| **메뉴 막대에 아이콘 표시** (Show the icon in the menu bar) | on, off                       | off       | Adds a menu bar icon that can start a quick note                  |
| **휴지통 자동 비우기** (Empty the trash automatically)      | off, 1–3650 days              | 60 days   | Deletes memos for good once they have been in the trash this long |

Under **업데이트** (Updates) is the version you have, and **업데이트 확인** (Check for updates) asks for a new one now. **터미널에서 tote 명령 사용** (Use the tote command in the terminal) says where the [command](reference.md#the-tote-command) is installed, or installs it.

### Update channel

With **시험** (preview) picked, Tote Notes also gets versions before their release. They open the memos and settings you use every day. A preview moves on to the stable version once that is out.

Back on **정식** (stable), the app stays at the version it has until a higher stable version is out. It never goes back to a lower one by itself. To go back at once, download the [latest release](https://github.com/jang2162/tote-notes/releases/latest) and replace the app.

With **실행할 때 업데이트 확인** on, a change of channel checks for an update at once. A version still being downloaded when you change the channel is not installed.

## 워크스페이스 (Workspaces)

Set the order of the workspaces, and hide the ones you do not use. ⌃1 to ⌃9 open the first nine shown. The ⋯ menu of a workspace renames it or moves it to the macOS Trash.

## 모양 (Appearance)

| Setting                                                   | Values                                        | Default         | What it does                                     |
| --------------------------------------------------------- | --------------------------------------------- | --------------- | ------------------------------------------------ |
| **테마** (Theme)                                          | automatic, light, dark, or an installed theme | automatic       | Automatic follows the macOS appearance           |
| **테마 추가** (Add a theme)                               | a `.vsix` or `.zip` file                      | -               | Installs a theme and uses it at once             |
| **줄 번호 표시** (Show line numbers)                      | on, off                                       | on              | Shows line numbers beside the text               |
| **접기 버튼 표시** (Show fold buttons)                    | on, off                                       | on              | Shows the buttons that fold a section or a block |
| **줄 바꿈** (Wrap lines)                                  | on, off                                       | on              | Wraps long lines at the edge of the pane         |
| **들여쓰기** (Indentation)                                | 2 spaces, 4 spaces, tab                       | 2 spaces        | What the Tab key inserts                         |
| **글꼴 크기** (Font size)                                 | 11–24                                         | 14              | The size of the editor's text                    |
| **글꼴** (Font)                                           | a font name                                   | the bundled one | The font of the editor                           |
| **글자 수 표시** (Show the character count)               | on, off                                       | off             | Adds a character count to the status bar         |
| **메모 목록에 내용 표시** (Show content in the memo list) | on, off                                       | on              | Shows the start of each memo under its title     |

## 단축키 (Shortcuts)

Click a shortcut and press new keys to change it. The defaults are in the [reference](reference.md#default-shortcuts).

## 확장 (Extensions)

Install a `.vsix` or `.zip` package, or a folder, that contributes languages, grammars or themes. An installed extension can add only themes and languages. A theme installed here waits to be picked under **모양** (Appearance). The built-in extensions are folded into one line.

When **테마 추가** (Add a theme) installs several themes, the one like the screen now, light or dark, is used. It also names the theme you had, to go back to under **테마** (Theme).

## Next

- [The `tote` command, shortcuts and file locations](reference.md)
