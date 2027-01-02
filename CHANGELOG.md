# Changelog

What changed for people who use Tote Notes. Dates are those of the GitHub releases, in UTC.

## Unreleased

## 0.12.0 - 2027-01-02

### Added

- **A comparison of the two texts when another app has changed the file you are editing**, 비교… beside the two answers. It follows the file while it is open, and an answer given there never goes over a text it did not show.
- **Buttons for what only the menu bar had:** 새 메모 beside the memo search, and 미리보기 and a ⋯ menu at the right end of each pane's tab bar. The ⋯ menu has 찾기, 바꾸기, the versions, renaming, splitting and the file's place, with their shortcuts.
- 찾기… and 바꾸기… in the 편집 menu and in ⌘P. Their shortcuts can be changed in the settings, and work with the keys in the sidebar too.
- The settings have the version you use with 업데이트 확인, and whether the `tote` command is installed with a button that installs it, both under 일반. The menu bar still has both.
- 테마 추가 in the settings under 모양 installs a theme file and uses it at once, and names the theme you had.
- 되돌리기 in the status bar, right after memos went to the trash, brings those back. One whose name was taken meanwhile comes back under another, and the status bar says so. ⌘Z is still the editor's alone.
- A ‹ button that leads from the workspace search back to the memo list.
- 이전 버전… in the menus of a tab and of a memo in the list.

### Changed

- 이전 버전 shows the lines that restoring a version would add and remove, and how many. 전체 내용 has the version whole. The versions are named 오늘 09:00 or 어제 18:10, and a pointer on one shows the exact time.
- In a window under 640px wide the sidebar is out of the way. ⌘B or its button brings it over the editor, and Escape, a press outside or picking a memo puts it away. Made wide again, the window has the sidebar as you left it.
- Each memo in the list says when it was last written, or last seen while the list is in that order. A memo in the trash says how many days it stays there. 빠른 열기 says when a memo was last seen, and has the menu of a command at the end of its row.
- A workspace without a memo says that memos are saved as they are typed, and names the shortcut of 빠른 메모.
- 이름 바꾸기… and 휴지통으로 이동… of a workspace in the settings are in the ⋯ menu of its row.
- The find bar's buttons, the fold marks and the settings button are drawn like the other icons. A fold mark stands level with the number of its line.
- The built-in extensions are folded into one line in the settings. 메뉴 막대에 아이콘 표시 is now under 메뉴 막대와 터미널.
- The words under 업데이트 채널 in the settings call the version you have 현재 버전, as the update dialog does.
- The tabs take less room each, and the language stays at the right of the status bar over a preview too.
- A workspace search that finds nothing says 검색 결과가 없습니다, as the other searches do.

### Fixed

- Escape closes 이전 버전 while its list has the keys.
- When another app has changed the file you are editing, ⌘Z brings back the version you did not pick. 파일 버전 사용 used to drop your unsaved text for good, and 내 변경 사항 사용 what the other app wrote.
- When 파일 버전 사용 cannot read the file, your unsaved text stays as it was: marked unsaved, kept as a draft, and the question still open. Closing the tab used to lose it without asking.
- Changing the update channel while an update is being downloaded no longer installs that update. The new channel is checked instead, if checking at launch is on.
- The update button goes away when an update of the channel you left could not be downloaded or installed.
- The update dialog installs only the version it names. If another one was found since, it asks about that one.
- A setting changed again right after another change is saved as you left it. A number, a font or the days of the trash could go back to the value before, and a switch turned off and on at once could leave the editor as if it were off.
- What the app prints to the terminal no longer holds the whole of a web address it was asked to open, or the signature in the address of a download that failed.
- In a narrow pane the find bar hid what you typed behind its buttons. They go under the field there.
- In a narrow window a long message in the status bar, as when a memo could not be saved, no longer pushes the editor out of sight.
- The find field of a large text file has one edge instead of two, and its buttons stay in a narrow window.
- The search fields grow with the sidebar.
- On a dark theme the small text of the open memo's row is easier to read, and so is a word found in the memo list on any theme.
- The dot beside a workspace that another window shows says so, under the pointer and to a screen reader.

## 0.11.0 - 2026-12-26

The screens around the editor are new, and the settings have an update channel. Your memos and settings are read as they are.

### Added

- **An update channel**, 업데이트 채널 in the settings under 일반. 정식 (stable) is the default and gets what it always got. 시험 (preview) also gets versions before their release. Back on 정식, the app keeps the version it has until a higher stable one is out.

### Changed

- **New screens:** the settings, the tabs, the dialogs, quick open, the controls of the memo list and the trash, the sidebar's buttons and the status bar. The editor works as it did. What works differently:
  - The tab on show has a line under it instead of above it. A tab can take the keys: ⌫ or Delete there closes it.
  - The settings are in groups with switches, and close with the × at the top. A setting that could not be saved says so under itself.
  - The workspace switcher goes on from its last entry to the first, and typing a name goes to it.
  - A workspace in the settings is dragged by its handle, and can be moved with the keys.
  - A pinned memo has no pin mark: it stands under 고정. An empty trash has no button to empty it.
- The words on the screen, in the menus, in the errors and in `tote --help` follow one set of terms: splitting is 분할, moving is 이동, bringing back is 복원 and a setting's default is 초기화. An error says what did not happen, then why, then what to do.
- A question that cannot be undone names what goes, with the warning on its own line, and its button says what it does.
- The shortcuts that cannot be changed go by the names the menus have: 잘라내기, 복사, 가리기. Redo is 다시 실행 and select all is 모두 선택.
- The empty pane says that no memo is open. Its button shows the shortcut under the pointer.

### Fixed

- A key pressed at the moment a memo closed could be saved late, over newer text in the same memo opened again. 0.10.0 has this problem too.
- The second character typed into an empty line no longer lands in front of the first when the computer is busy, as right after starting a quick note.
- The trashed memo on show is marked in the trash's list, as a memo is in the memo list.
- The menu bar is in Korean throughout, with the items macOS adds to it.
- An installed extension's name and its remove button in the settings stay on one line, and the choice of which extension wins sits beside its button.
- The buttons at the foot of a dialog look off while they are, as during an update's download.

## 0.10.0 - 2026-12-21

### Added

- A failed update says why it failed and what to do, in Korean, instead of showing the system's message.
- Each release carries `SHA256SUMS`, the checksums of its files.

### Changed

- The app, the menu bar and the Dock have a new logo. Buttons, selections and links take its green.
- The focus ring and the checkboxes follow the app's accent colour instead of the system's.

## 0.9.0 - 2026-12-02

### Added

- Tab and ⇧Tab change the depth of a Markdown list item.

## 0.8.0 - 2026-11-18

### Changed

- The memo list names its pinned and other memos, and marks media files with drawn icons.
- Previews in the memo list leave out task boxes and bold marks.
- Emptying the trash automatically is a switch that turns the feature on, not off.
- The active tab has an accent line, and the outline around the editor is gone.

## 0.7.0 - 2026-11-16

### Added

- Quick open (⌘P) for memos and open files, with commands after `>`.
- A global shortcut (⌃⌥N) for a quick note, and an optional menu bar icon.
- Images pasted or dropped into a Markdown memo are saved and linked.
- The Markdown preview ticks task boxes, colours code blocks and opens links.
- The memo and trash lists work from the keyboard and take several memos at once.
- Memos can be duplicated, moved to another workspace, shown in Finder, and have their path copied.
- Workspaces can be renamed or moved to the Trash in the settings.
- Bracket matching, folding, and settings for line wrap, indentation and a character count.
- Installed themes can be picked in the settings.

### Fixed

- A save no longer overwrites an edit another app made to the same file.
- The app asks before it closes or quits over a window that is still saving.
- Text typed with a Korean input method reaches every cursor before its tab closes.
- A failed read or write is reported in Korean.
- Settings this version does not know are kept when the settings are saved.

## 0.6.0 - 2026-11-02

### Added

- Highlighting for Kotlin, Swift, Ruby, Lua, C#, CSV, TSV, PHP, Caddyfile and JSP.

### Changed

- The theme is picked with one menu: automatic, light or dark.

### Fixed

- Installing a theme extension no longer replaces the default theme.

## 0.5.0 - 2026-11-02

### Added

- A setting to keep the light or dark appearance whatever macOS uses.

### Changed

- The preview shortcut is ⇧⌘P by default. It was ⇧⌘V.

## 0.4.0 - 2026-10-31

### Added

- A trash for memos: move, read, restore and delete for good, with a setting for how long memos stay.

### Fixed

- The window buttons stay in place while a window is resized.

## 0.3.0 - 2026-10-30

### Added

- The memo list shows a preview of each memo, sorts, pins memos and renames them.
- The memo list's filter finds memos by their content.
- Dragging a tab shows where it will land.

### Changed

- **워크스페이스 열기…** (Open workspace) opens the workspace switcher instead of a dialog.

## 0.2.0 - 2026-10-30

### Added

- Tabs sit in the macOS title bar, and the sidebar can be collapsed (⌘B) and resized.
- Workspaces can be reordered and hidden in the settings.
- A settings button at the foot of the sidebar, with a button beside it when an update is found.

### Fixed

- The click that brings a window to the front also reaches what was clicked.

## 0.1.2 - 2026-10-27

### Changed

- A selection made from the line numbers leaves out the last line break.

## 0.1.1 - 2026-10-26

### Added

- A press or a drag on the line numbers selects whole lines.
- Finder offers Tote Notes for text files, and files opened from Finder open in it.

### Changed

- The app is named Tote Notes. It was `tote`.
- New installations keep workspaces in `~/.tote`. Workspaces already in `~/Tote` stay there.

### Fixed

- A file that is not text is refused instead of being opened as text.

## 0.1.0 - 2026-10-26

The first release, for macOS 13 or later on Apple silicon and Intel.

- Memos saved as you type, in workspaces that are plain folders.
- An editor with multiple cursors and highlighting, a Markdown preview and a media viewer.
- Split panes, several windows, and workspace search.
- Snapshots every 10 minutes with earlier versions of each memo.
- The `tote` shell command, extensions, editable shortcuts and in-app updates.
