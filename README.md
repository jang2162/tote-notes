<p align="center"><b>English</b> | <a href="README.ko.md">한국어</a></p>

<p align="center"><img src="docs/manual/images/logo.svg" width="96" height="96" alt="Tote Notes logo"></p>

<h1 align="center">Tote Notes</h1>

<p align="center">A lightweight macOS notes app for quick text and code snippets, autosaved as plain files.</p>

<p align="center">
  <img src="docs/manual/images/main-window.png" width="800" alt="Tote Notes with a memo list on the left and two panes: a Markdown checklist and a shell script">
</p>

## Overview

Text you jot down in an editor often sits in unsaved tabs until a restart loses it. Tote Notes saves every memo as you type and brings your windows back as you left them. It keeps the editing feel of a code editor and leaves out the terminal, git, file tree and language servers. It is for macOS users who write short notes and snippets all day. The app's interface is in Korean only.

## Features

- **Keep what you type:** quit at any time, and windows, panes, tabs, cursors and scroll positions come back.
- **Own your files:** each memo is a plain text file, and each workspace is a folder (under `~/.tote` by default).
- **Edit like in a code editor:** use multiple cursors, folding and highlighting for Markdown, shell, JSON, Python, Rust and more.
- **Arrange your work:** split a window into panes and drag tabs to another pane or a new window.
- **Find memos fast:** filter by title and content, open by name with ⌘P, or search the whole workspace with ⇧⌘F.
- **Undo mistakes later:** return to an earlier version from the 10-minute snapshots, or restore a memo from the trash.
- **Write from anywhere:** start a memo with the global shortcut ⌃⌥N or pipe text to the `tote` command.

## Installation

Requirements: macOS 13 or later, on Apple silicon or Intel.

1. Download `Tote-Notes_<version>_universal.dmg` from the [latest release](https://github.com/jang2162/tote-notes/releases/latest).
2. Open it and drag Tote Notes to the Applications folder.
3. Open Tote Notes from the Applications folder. The first launch shows an empty workspace named `메모`.

The app checks for new versions when it starts. It installs one only after you agree.

## Quick Start

1. Press ⌘N and type. There is no save step: the memo is written to its workspace folder as you type.
2. Quit with ⌘Q, then open Tote Notes again. The memo is open where you left it.
3. To use the terminal, choose **Tote Notes › 셸 명령 설치…** (Install shell command) in the menu bar. Then pipe text into a new memo:

   ```bash
   echo "hello from the terminal" | tote -
   ```

   The window comes to the front with a memo that holds the line.

## Documentation

- [Settings](docs/manual/en/configuration.md)
- [The `tote` command, shortcuts and file locations](docs/manual/en/reference.md)
- [Troubleshooting](docs/manual/en/troubleshooting.md)

## Contributing

Report problems in [GitHub issues](https://github.com/jang2162/tote-notes/issues). To build and test the app, follow the [development guide](docs/guides/development.md), which is written in Korean.

## License

MIT License. See [LICENSE](LICENSE) for details. The bundled grammars and themes keep their own licenses, listed in the `LICENSES.md` of each folder under [`src-tauri/resources/extensions/`](src-tauri/resources/extensions/).
