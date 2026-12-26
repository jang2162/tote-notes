<!-- source: README.md @ v0.11.0 -->
<p align="center"><a href="README.md">English</a> | <b>한국어</b></p>

<p align="center"><img src="docs/manual/images/logo.svg" width="96" height="96" alt="Tote Notes 로고"></p>

<h1 align="center">Tote Notes</h1>

<p align="center">짧은 글과 코드 조각을 바로 적고, 평범한 파일로 자동 저장하는 가벼운 macOS 메모 앱입니다.</p>

<p align="center">
  <img src="docs/manual/images/main-window.png" width="800" alt="왼쪽에 메모 목록, 오른쪽에 마크다운 할 일 목록과 셸 스크립트를 두 칸으로 나란히 연 Tote Notes">
</p>

## 소개

편집기에 막 적어 둔 글은 저장하지 않은 탭에 남아 있다가 재시작 때 사라지곤 합니다. Tote Notes 는 메모를 적는 대로 저장하고, 창을 닫았던 모습 그대로 복원합니다. 코드 편집기의 편집 감각은 가져오고 터미널, git, 파일 트리, 언어 서버는 뺐습니다. 짧은 글과 코드 조각을 온종일 적는 macOS 사용자를 위한 앱입니다. 앱 화면은 한국어만 지원합니다.

## 주요 기능

- **적은 것을 지킵니다:** 언제 꺼도 창, 칸, 탭, 커서, 스크롤 위치가 복원됩니다.
- **파일이 내 것입니다:** 메모 하나는 텍스트 파일 하나이고, 워크스페이스 하나는 폴더 하나입니다(기본 위치는 `~/.tote`).
- **코드 편집기처럼 고칩니다:** 멀티커서와 접기를 쓰고, 마크다운, 셸, JSON, Python, Rust 등을 색으로 구분합니다.
- **화면을 분할합니다:** 창을 칸으로 분할하고, 탭을 다른 칸이나 새 창으로 끌어 이동합니다.
- **메모를 빨리 찾습니다:** 제목과 내용으로 검색하고, ⌘P 로 이름을 쳐서 열고, ⇧⌘F 로 워크스페이스 전체를 검색합니다.
- **나중에도 되돌립니다:** 10분마다 남는 스냅샷에서 이전 버전으로 돌아가거나, 휴지통에서 메모를 복원합니다.
- **어디서나 적습니다:** 전역 단축키 ⌃⌥N 으로 메모를 시작하거나, `tote` 명령에 글을 넘깁니다.

## 설치

요구 사항: macOS 13 이상, Apple Silicon 또는 Intel.

1. [최신 릴리스](https://github.com/jang2162/tote-notes/releases/latest)에서 `Tote-Notes_<버전>_universal.dmg` 를 받으세요.
2. 파일을 열고 Tote Notes 를 응용 프로그램 폴더로 끌어 놓으세요.
3. 응용 프로그램 폴더에서 Tote Notes 를 여세요. 처음 열면 `메모` 라는 빈 워크스페이스가 보입니다.

앱은 시작할 때 새 버전이 있는지 확인합니다. 설치는 동의한 뒤에만 합니다.

## 빠른 시작

1. ⌘N 을 누르고 글을 적으세요. 저장 단계는 없습니다. 적는 대로 워크스페이스 폴더에 저장됩니다.
2. ⌘Q 로 끄고 Tote Notes 를 다시 여세요. 메모가 두었던 그대로 열려 있습니다.
3. 터미널에서 쓰려면 메뉴 막대에서 **Tote Notes › 셸 명령 설치…** 를 선택하세요. 그런 다음 글을 새 메모로 넘기세요.

   ```bash
   echo "hello from the terminal" | tote -
   ```

   창이 앞으로 오고 그 줄이 담긴 메모가 열립니다.

## 문서

- [설정](docs/manual/ko/configuration.md)
- [`tote` 명령, 단축키, 파일 위치](docs/manual/ko/reference.md)
- [문제 해결](docs/manual/ko/troubleshooting.md)

## 기여하기

문제는 [GitHub 이슈](https://github.com/jang2162/tote-notes/issues)에 등록하세요. 앱을 빌드하고 테스트하려면 [개발 가이드](docs/guides/development.md)를 따르세요.

## 라이선스

MIT License 입니다. 자세한 내용은 [LICENSE](LICENSE) 를 보세요. 번들한 문법과 테마는 각자의 라이선스를 따르며, [`src-tauri/resources/extensions/`](src-tauri/resources/extensions/) 아래 폴더마다 있는 `LICENSES.md` 에 적혀 있습니다.
