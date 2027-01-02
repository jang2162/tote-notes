# 개발 메모 — 테스트, 훅, 툴체인

## 처음 받은 저장소는 이 순서로 띄운다

런타임 버전은 `mise.toml` 이 정한다(Node, pnpm, Rust). 앱 셸은 Tauri 2, 프런트엔드는 TypeScript 와 CodeMirror 6, 백엔드는 Rust 다.

```bash
mise trust && mise install            # mise.toml 의 런타임
pnpm install
pnpm app:dev                          # 개발 앱. 데이터는 배포 앱과 다른 개발용 폴더에 둔다
```

```bash
pnpm test                             # vitest
cargo test --manifest-path src-tauri/Cargo.toml
pnpm exec playwright install webkit   # 처음 한 번
pnpm test:e2e
```

## E2E 전에 WebKit 을 설치한다

`pnpm test:e2e` 전에 `pnpm exec playwright install webkit` 을 한 번 돌린다(약 300MB, `~/Library/Caches/ms-playwright`).

- **Why:** 설치가 없으면 브라우저를 찾지 못해 테스트가 시작도 못 한다. 캐시는 사용자 단위라 워크트리마다 다시 받지 않는다.
- E2E 의 Vite 서버 포트는 `TOTE_E2E_PORT` 다(기본 1430, `strictPort`). 포트가 잡혀 있으면 다른 서버에 붙지 않고 실패한다. 워크트리를 여럿 동시에 돌리면 워크트리마다 다른 값을 준다.
- `pnpm test:e2e` 는 앱처럼 React 로 그린 새 화면으로 돈다. 옛 화면은 코드가 남아 있는 동안 `TOTE_REACT_PARTS= pnpm test:e2e`(빈 값)로 돌린다. CI 는 새 화면만 돈다. 옛 화면의 마크업만 보는 시험은 새 화면에서 건너뛰고, `tests/e2e/react` 의 시험은 어느 쪽이든 스스로 켠다. 개발 앱에서 옛 화면을 보려면 개발자 도구에서 `localStorage.setItem("tote.react-parts", "")` 뒤 다시 읽거나, `VITE_REACT_PARTS=` 로 빌드한다.
- 전체 `pnpm test:e2e` 를 여러 worker 로 돌리면 `[WebServer] … [Unhandled error] Error: Script error.` 줄이 섞일 수 있다. base 에서도 나오는, 시험 결과와 무관한 알려진 잡음이다(단독 파일 실행에서는 나오지 않는다). 시험이 통과했는데 이 줄만 있으면 실패로 보지 않는다. `Cross-origin script load denied …` 줄은 base 와의 관계를 아직 가르지 못했다(안정화 후속 보고 이월 행). 보이면 그 행에 부하·실행 방식과 함께 표본을 더한다.
- 전체 실행에서 `page.goto: Test timeout of 30000ms exceeded` 같은 30초 시간 초과가 여러 파일에 걸쳐 한꺼번에 나오면 개발 서버가 응답하지 못한 것이다(높은 부하, 기기 잠자기, 네트워크 끊김). 시험이 아니라 실행이 실패한 것이므로 떨어진 파일만 다시 돌려 가른다(`pnpm exec playwright test --last-failed`). 그중 단언 실패가 섞여 있으면 그것은 「부하에서만 실패하는 테스트는 …」 절의 순서로 따로 본다.
- `switcher.spec.ts` 처럼 워크스페이스 전환이 페이지를 다시 읽는 시험에서는 `[console.error] highlight worker undefined`(또는 `highlight worker: TypeError: Importing a module script is canceled.`) 줄이 단독 실행에서도 섞일 수 있다. 다시 읽기가 불러오던 하이라이트 워커 모듈을 끊어서 나는 것으로 base 에서도 나온다. 시험이 통과했으면 실패로 보지 않는다.

## 디버그 앱은 언제나 `TOTE_DATA_DIR` 을 주고 띄운다

에이전트든 사람이든 디버그 번들(`Tote Notes Dev.app`)을 띄울 때는 `open --env TOTE_DATA_DIR=<임시 폴더> "<번들 경로>"` 로 연다(이름에 공백이 있어 따옴표가 필요하다). 띄우기 전에 번들 경로가 맞는지 확인하고, 끝나면 `~/.tote-dev` 와 `~/Library/Application Support/tote-dev` 가 새로 생기지 않았는지 본다(0.1.0 까지 디버그 기본 루트였던 `~/Tote-dev` 도 본다 — 그 안에 워크스페이스가 있으면 앱이 처음 뜰 때 그 자리를 설정에 적는다). 띄우기 전에 두 폴더가 이미 있으면(사람이 `pnpm app:dev` 로 띄운 개발 앱의 것일 수 있다) 지우지 말고, 띄우기 직전에 기준 파일(`touch "$S/start-marker"`)을 만들어 끝난 뒤 `find ~/.tote-dev ~/Tote-dev "$HOME/Library/Application Support/tote-dev" -newer "$S/start-marker"` 가 비어 있는지로 판정한다.

디버그 번들은 `pnpm tauri build --debug --config src-tauri/tauri.dev.conf.json` 으로 만든다. 결과는 `src-tauri/target/debug/bundle/macos/Tote Notes Dev.app` 이고 번들 안 실행 파일은 `Contents/MacOS/tote` 다(배포 앱과 같다 — `mainBinaryName`). `--config` 를 빼면 배포 앱과 identifier 가 같은 `Tote Notes.app` 이 나와 `tell application "Tote Notes Dev"` 같은 절차가 맞지 않는다. 0.1.0 까지 이름은 `tote.app`·`tote-dev.app` 이었다 — 옛 보고서의 절차는 이 이름으로 적혀 있다. 데이터 폴더(`tote`·`tote-dev`)는 이름과 따로라 그대로다. 앱을 띄우지 않고 창 없이 파일 열기(`RunEvent::Opened`)를 볼 때는 `open -n -g --env TOTE_DATA_DIR=<임시 폴더> --env TOTE_BACKGROUND=1 -a "<번들 경로>" <파일…>` 로 보내고 그 워크스페이스의 `.tote/sessions/*.json` 에 외부 탭 경로가 적히는지 본다. 이미 떠 있는 앱에는 `--env` 없이 `open -g -a "<번들 경로>" <파일>` 로 보낸다(같은 프로세스가 받는다). 디버그 번들의 식별자는 `com.develma.totenotes.dev`(접근성 도구의 `--app` 값), 배포 앱은 `com.develma.totenotes` 다.

- **Why:** 이 변수가 없으면 디버그 앱은 개발용 기본 폴더 두 곳에 쓴다. Dock·Finder 로 열거나 실행 파일 이름을 잘못 적어도 똑같이 빠진다. 개발 앱의 데이터와 섞이고, 어느 쪽이 쓴 것인지 나중에 가를 수 없다.
- 생겼으면 안을 확인해 사람에게 알리고, 동의를 받아 지운다.
- `TOTE_BACKGROUND=1` 로 띄운 창은 포커스만 안 가져가는 것이 아니라 **화면에 올라오지 않는다.** 접근성 트리·computer-use·스크린샷으로 보는 확인에는 쓸 수 없으니, 그런 확인은 사람에게 알린 뒤 이 변수 없이 띄운다.
- 번들 안의 `tote` CLI(`TOTE_CLI=1`)는 `open -n` 으로 요청을 넘겨서, 셸의 환경 변수가 새 프로세스에 **가지 않는다.** 실행 중인 디버그 앱에 요청을 보내려면 CLI 대신 번들 실행 파일에 같은 `TOTE_DATA_DIR` 을 주고 `--tote-request=<json>` 을 직접 넘긴다(`stdinFile` 은 `$TOTE_DATA_DIR/inbox/` 안의 파일이어야 한다).
- `orca computer` 의 `--restore-window` 는 앱이 끝나 있으면 LaunchServices 로 다시 띄워 이 변수가 빠진다. 앱을 끝낼 수 있는 동작(「그래도 닫기」·「그래도 바꾸기」·종료 질문의 버튼)에는 `--restore-window` 를 주지 않는다.
- 종료 질문 `저장하지 못한 메모가 있습니다`(Dock·⌘Q·AppleScript 종료)는 tote 가 아니라 `UserNotificationCenter` 프로세스의 창이다. 접근성 트리·`orca computer` 창 목록에 없으니 `tell application "System Events" to tell process "UserNotificationCenter" to click button "취소" of window 1` 로 누른다.
- CLI 로 파일을 메모로 가져오는 옵션은 `--import` 다(`-i` 는 없다).
- 디버그 앱을 AppleScript 로 끄지 않는다(`tell application id … to quit`, `tell application "…" to quit`). 앱이 이미 꺼져 있으면 AppleScript 가 앱을 `TOTE_DATA_DIR` 없이 띄운 뒤 꺼서, 개발용 기본 폴더의 `state.json`·세션 파일을 다시 쓴다. 띄운 직후 `pgrep -f '<번들 전체 경로>/Contents/MacOS/tote'` 로 pid 를 찾아 적어 둔다(`open` 은 pid 를 알려 주지 않는다). 끌 때는 다시 찾지 않고, 적어 둔 pid 가 아직 그 번들의 것인지 `ps -o command= -p <pid>` 로 본 뒤 그 pid 에만 신호를 보낸다(`kill -TERM <pid>`). `pkill -f` 는 쓰지 않는다 — 다른 워크트리나 사람이 띄운 앱까지 끈다.
- 번들은 `/tmp/…` 가 아니라 `/private/tmp/…` 로 띄운다. macOS 의 `/tmp` 는 심볼릭 링크이고, tauri 는 실행 파일 경로에 링크가 있으면 자원 폴더를 안 주어 앱이 시작하다 죽는다(「Failed to setup app: … unknown path」, SIGABRT). 죽은 앱을 macOS 가 `TOTE_DATA_DIR` 없이 다시 띄우면 개발용 기본 폴더를 연다(2026-12-24 에 그렇게 `state.json` 과 세션 파일이 다시 쓰였다).
- 같은 identifier 의 디버그 앱이 이미 떠 있으면(`com.develma.totenotes.dev`, 사람이 띄운 것이든 다른 워크트리의 것이든) 새로 띄운 앱은 단일 인스턴스로 그 앱에 넘기고 끝난다. 따로 띄워야 하면 identifier 와 productName 만 바꾼 설정 파일(`{"identifier": "com.develma.totenotes.dev<접미사>", "productName": "Tote Notes <접미사>"}`)을 `--config` 로 하나 더 주어 빌드한다: `pnpm tauri build --debug --config src-tauri/tauri.dev.conf.json --config <그 파일>`. 번들은 `src-tauri/target/debug/bundle/macos/Tote Notes <접미사>.app` 이고, `TOTE_DATA_DIR` 규칙은 같다.
- 화면 확인 중 대화상자가 아무도 누르지 않았는데 답해지면 먼저 사람·다른 도구의 클릭을 의심한다. NSAlert 시트 버튼은 tote 가 맨 앞이 아니어도 첫 클릭에 눌린다. 누가 눌렀는지는 `DYLD_INSERT_LIBRARIES` 로 `-[NSApplication sendEvent:]` 를 감싸 이벤트의 `kCGEventSourceUnixProcessID` 를 보면 갈린다(0 이면 실제 HID 입력, 합성 이벤트는 보낸 프로세스 pid). 이때 번들 실행 파일을 `nohup` 으로 띄우지 않는다 — SIP 보호 바이너리를 거치면 `DYLD_*` 가 지워진다.
- `orca computer set-value` 로 편집기에 글을 넣기 전에 편집기를 `click --element-index` 로 포커스한다. 포커스가 검색 입력 같은 다른 입력에 있으면 `ok` 를 돌려주면서 값이 그 입력으로 가거나 아무 데도 들어가지 않는다. 넣은 뒤 트리에서 편집기 값을 읽어 확인한다.
- 접근성(System Events·`orca computer`)으로는 창을 메뉴 막대 밑(y < 메뉴 막대 높이)에 둘 수 없다. 그런 저장 자리가 필요하면 앱을 끈 뒤 워크스페이스 `.tote/sessions/<id>.json` 의 `windows[].frame` 을 고치고 다시 켠다.
- 화면 확인을 시작하기 전에 `ioreg -n Root -d1 -a | grep -A1 CGSSessionScreenIsLocked` 로 화면이 잠겨 있지 않은지 본다. 잠겨 있으면 앱은 떠도 접근성 창 목록이 비고 `orca computer` 가 `permission_denied` 를 낸다. 잠금은 에이전트가 풀지 않는다 — 그 확인을 사람 확인 표로 넘긴다.
- 번들 실행 파일을 셸에서 직접 띄우면 앱이 맨 앞으로 오지 않는다. 키를 보내기 전에 창을 앞으로 가져온다(`orca computer … --restore-window` 나 System Events `set frontmost`).
- 네이티브 팝업(메모 행 문맥 메뉴 등)은 tote 가 맨 앞일 때만 뜬다. `orca computer` 의 배경 오른쪽 클릭과 AX `AXShowMenu` 로는 뜨지 않는다. 창의 빈 곳을 한 번 눌러 앞으로 가져온 뒤 오른쪽 클릭하고, 뜬 팝업은 AX 트리에 나오지 않으므로 항목은 화면 좌표로 누른다.
- 탭(`role="tab"`)에 접근성 「누르기」(`orca computer click --element-index`, AXPress)를 하면 WebKit 은 탭 안의 첫 `<button>`·`<select>`·`<input>`·편집 가능 요소를 대신 누른다(`AccessibilityNodeObject::actionElement` 의 `nativeActionElement`). 그리고 탭의 자식은 표현용이라 트리에 드러나지 않는다. 그래서 닫기 버튼은 탭 안이 아니라 탭 옆의 형제 `<button>` 이다(`src/ui/tab-bar.ts`, 트리에서 탭 「가」 다음에 버튼 「가 탭 닫기」). 탭 누르기는 탭을 고르고, 닫기 버튼 누르기는 그 탭을 닫는다. e2e `tests/e2e/memo.spec.ts` 의 「pressing a tab as assistive technology does …」·「the close mark of a tab closes it …」 가 지킨다.
- `UserNotificationCenter` 권한 확인 창(예: Orca 의 화면 접근 요청)이 뜨면 그 뒤 키 입력과 합성 끌기가 모두 막힌다. 권한은 사람이 정하므로 에이전트는 누르지 않고, 키가 필요 없는 확인만 하며 사람에게 알린다. 이 창은 접근성 창 목록에 없고 CGWindowList(`kCGWindowLayer` 8)로 보인다.
- 다른 앱의 전역 단축키(런처·떠 있는 패널 등)가 녹음하려는 키를 먼저 가져갈 수 있다. 그런 키는 녹음기에 닿지 않고, 떠 있는 패널이 뜨면 그 뒤 키가 tote 에 가지 않는다. 키가 안 먹으면 CGWindowList 에서 layer 3 이상인 다른 앱 창부터 보고, 그 행은 다른 조합으로 한다.
- `orca computer type-text` 는 CodeMirror 편집기에 같은 글을 두 번 넣는다(입력칸은 한 번). 편집기에 치는 확인은 CGEvent 키 코드로 보낸다. 한글 입력기가 켜져 있으면 키 코드 입력은 입력기를 거친다.
- CGEvent 로 ⌘ 조합을 보낸 뒤 수식 키를 놓는 `flagsChanged` 를 보내지 않으면 다음 글자가 ⌘ 조합(⌘A 등)으로 들어간다.
- macOS 27 의 한글 2벌식 입력기는 WKWebView 에 `compositionstart`·`compositionend` 를 내지 않는다(글자 keydown 은 keyCode 229, Enter 는 13·`isComposing` false). 「조합 중 Enter」 갈래는 이 판에서는 화면으로 만들 수 없다.
- 요소 위치가 필요하면 AXUIElement 로 tote 창을 직접 읽는다(`orca computer` 보다 빠르다). 웹 인스펙터를 닫은 뒤 요소 누르기로 입력칸 포커스가 안 가면 System Events 로 `AXWebArea` 에 `AXFocused` 를 준다.
- 웹 인스펙터는 페이지에 포커스를 두고 ⌥⌘I 로 연다(창 안에 붙는다. 포커스가 미리보기 iframe 에 있으면 iframe 쪽으로 가서 열리지 않는다). 콘솔에 글을 넣을 때 `orca computer paste-text` 를 쓰지 않는다 — 넣은 글 뒤에 사람의 클립보드 내용이 따라 들어간 일이 있다. System Events 로 콘솔 입력칸에 `AXFocused` 를 준 뒤 값을 넣고 Return 을 보낸다.
- 좌표 끌기·클릭 도구가 「맨 위 창이 tote 가 아니다」 로 거부하면 알림 센터 배너부터 의심한다. 배너는 몇 초 뒤 사라지므로 창 목록을 다시 보고 한 번 더 보낸다.
- `orca computer type-text` 는 입력칸에 `AXReplaceSelection` 으로 값을 넣는다(키 입력이 아니다). WebKit 의 되돌리기 기록에 남는 입력이 필요한 확인(메뉴 실행 취소 등)은 CGEvent 키 코드로 친다.
- 시험 워크스페이스 폴더를 손으로 만들 때는 `.tote/workspace.json`(`{"version":1,"id":"<uuid>"}`)도 만든다. 없으면 `state.json` 에 적어도 열리지 않고(stderr 「not a tote workspace」) `$TOTE_DATA_DIR/workspaces/메모` 가 새로 생긴다. `id` 는 하이픈 든 UUID 여야 한다(`uuidgen` 의 대문자도 된다). 아니면 열 때 새 ID 로 바뀌어 `workspace.json` 이 다시 쓰이고, 그 워크스페이스의 고르개 순서·숨김·백업은 새 ID 로 시작한다.
- 파일 열기 같은 시트의 검색칸은 요소 누르기로 포커스가 가지 않는다. System Events 로 `sheet 1 of window "<제목>"` 안 `AXSearchField` 에 `AXFocused` 를 준다.
- 편집기의 AX 값은 CodeMirror 가 그린 줄만 담는다(긴 메모는 중간이 빠진다). 본문이 바뀌었는지는 디스크의 메모 파일로 본다.
- tote 안의 대화상자(이름 바꾸기 등)를 취소하면 포커스는 연 자리가 아니라 편집기로 돌아간다. 입력칸에서 연 뒤 같은 입력칸에서 이어서 확인할 때는 그 칸을 다시 누른다. 열린 탭이 없을 때와 확인 창(영구 삭제·휴지통 비우기, 설정 화면 안의 질문)은 연 자리로 돌아간다. 연 자리가 없으면 — 버튼을 마우스로 눌러 열어 WebKit 이 누를 때 포커스를 비웠거나, 연 자리가 그사이 문서에서 빠졌으면 — 아래에 깔린 대화상자가 있으면 그 첫 컨트롤로, 없으면 포커스된 칸으로 간다(편집기, 열린 탭이 없으면 칸 자신. `giveKeysHomeWith`, `src/ui/dialogs.ts`).
- tote 창이 둘 이상일 때는 `orca computer` 의 요소 번호로 누르지 않는다. `--window-id` 를 줘도 다른 창의 트리와 요소가 잡힐 수 있다(질문 창의 「업데이트하고 다시 시작」 에 포커스가 간 적이 있다). 창 제목으로 `AXWindows` 를 골라 AXUIElement 로 직접 누른다.
- 설치본과 디버그 번들의 프로세스 이름은 둘 다 `tote` 다(`mainBinaryName`). System Events 로 `process "tote"` 나 `first process whose unix id is <pid>` 를 잡으면 이름으로 다시 찾아 먼저 뜬 쪽(대개 사람의 설치본)을 다룬다. 디버그 앱의 메뉴·창은 pid 로 만든 `AXUIElementCreateApplication(pid)` 나 `orca computer --app com.develma.totenotes.dev` 로 다룬다.
- 입력 소스가 한글이면 System Events `keystroke "<글자>" using {command down}` 으로 단축키를 보내지 않는다. 의도한 키로 가지 않는다(⌘Q 가 앱을 끄지 않았고 ⌘N 이 새 창을 열었다). 메뉴 항목을 `click menu item` 으로 누르거나 `key code` 로 보낸다. 앱을 끄는 확인은 그 pid 의 메뉴 「Tote Notes 종료」(0.1.0 은 「tote 종료」) 를 누른다.
- 업데이트를 설치하고 다시 시작하지 않은 실행은 AX 창 목록이 비어 `orca computer` 가 `permission_denied` 로 거부한다. 그때는 System Events 로 `entire contents of window 1` 을 받아 그 안의 버튼에 `perform action "AXPress"` 한다. 셸에서 띄웠거나 업데이트로 다시 뜬 앱은 activate 하기 전에는 웹 내용이 AX 트리에 나오지 않는다.
- 키 입력 직후 버튼을 눌러야 하는 확인(500ms 저장 타이머 전에 일어나야 하는 동작)은 한 프로세스에서 CGEvent 키를 보내고 곧바로 AXPress 하는 작은 도구로 한다. `orca computer` 명령은 한 번에 1초 넘게 걸린다. 판정은 메모 파일의 mtime(`stat -f %Fm`)과 마지막 키 시각의 차이로 한다.

## 업데이트 흐름은 로컬 서버로 시험한다

앱 안 업데이트(실행 때 확인 → 사이드바 맨 아래 버튼 → 눌러서 질문 → 받기·설치 → 저장하고 다시 시작)는 `bash scripts/update-local-test.sh <빈 임시 폴더>` 로 시험한다. **에이전트가 혼자 볼 때만 쓰는 앱이다.** 사람에게 확인용으로 넘기지 않는다. 사람이 볼 버전은 시험 채널로 낸다(`docs/guides/release-macos.md` 「시험 버전 내기」). 스크립트가 만드는 것:

- 별도 식별자(`com.develma.totenotes.updatetest`)의 `perf` 번들 세 벌 — 0.1.0 의 이름 짓기를 따른 낮은 버전 `0.0.1`(`tote-updatetest.app`, 폴더의 `Applications/` 에 복사), 시험 버전 `0.0.2-preview.1`, 지금 이름 짓기의 루트 `package.json` 버전(`Tote Notes Updatetest.app` 의 업데이트 묶음, 릴리스처럼 공백 없는 이름 `Tote-Notes-Updatetest_<버전>.app.tar.gz` 으로 낸다). 세 벌 모두 임시 서명(`signingIdentity: "-"`)이라 hardened runtime 이 켜진다(`codesign -dv` 의 `flags=…(adhoc,runtime)`). 설치·다시 시작이 배포와 같은 런타임 조건에서 돈다.
- 임시 업데이트 키(`key`, `key.pub`)와 그 공개 키를 넣은 시험 설정(`update-test.conf.json`, 업데이트 주소 `http://127.0.0.1:$PORT/latest.json`, 기본 포트 18765).
- `serve/` 의 업데이트 묶음·서명·`latest.json` 과 그것을 내는 `python3 -m http.server`(pid 는 `server.pid`, 요청은 `server.log`).
- 시험 채널이 읽는 릴리스 목록 `releases.json`. 처음에는 `0.0.2-preview.1` 만 있고, `releases-stable.json` 을 덮어쓰면 루트 버전도 나온다. 주소는 빌드할 때 `TOTE_UPDATE_RELEASES_API` 로 박는다(`src-tauri/src/app/update.rs` 의 `RELEASES_API`). 실행할 때의 환경 변수로는 바뀌지 않는다.
- 낮은 버전의 `tote` 셸 명령 링크(`bin/tote`). **시험 앱이 떠 있을 때만** 그 앱(`$W/data`)에 요청을 넘긴다. 꺼져 있으면 `open -n` 으로 앱을 띄워 `TOTE_DATA_DIR` 이 빠지고, 앱이 개발 데이터 폴더(`~/.tote-dev`·`~/Library/Application Support/tote-dev`)를 쓴다. 꺼진 앱을 요청으로 띄우는 확인은 번들 실행 파일(`Contents/MacOS/tote`)에 `TOTE_DATA_DIR` 과 `--tote-request=<json>` 을 직접 준다.

- 한 바이트를 바꾼 묶음(`Tampered_…`)과 그것을 가리키는 `tampered.json`. 스크립트가 서명 검사(`scripts/verify-updater-sig.ts`)로 먼저 거절되는지 보고, 통과하면 멈춘다. 앱도 거절하는지는 찍힌 명령으로 `latest.json` 을 바꿔 본다 — 「업데이트 파일의 서명이 맞지 않아 설치하지 않았습니다.」 가 떠야 하고 설치된 번들은 그대로여야 한다.

마지막에 낮은 버전을 띄우는 명령(`TOTE_DATA_DIR`·`TOTE_UPDATE_CHECK=1` 을 준다)과 정리 명령(서버 pid 끝내기, 폴더 지우기)을 찍는다.

- **Why:** 디버그·`perf` 빌드는 `TOTE_UPDATE_CHECK=1` 이 없으면 업데이트를 확인하지 않는다(`src-tauri/src/app/update.rs` `checks_allowed`). 식별자가 따로라 사람의 설치본·개발 앱과 단일 인스턴스·데이터가 섞이지 않는다. 시작 전에 그 식별자의 단일 인스턴스 소켓을 쥔 프로세스가 있으면 멈춘다.
- 화면 없이 볼 수 있는 것은 요청 기록이다: `TOTE_BACKGROUND=1` 로 띄우면 5초 뒤 `server.log` 에 `GET /latest.json` 이 한 줄 생기고, settings.json 에 `"updates": {"autoCheck": false}` 를 넣고 띄우면 생기지 않는다.
- 설치 자체(받기·서명 확인·번들 바꿔 넣기)는 창 없이 볼 수 있다. 서버가 떠 있는 동안 `tauri::test::mock_builder()` 로 만든 앱에 같은 업데이터 설정(`plugins.updater`)을 주고 `updater_builder().executable_path("$W/Applications/tote-updatetest.app/Contents/MacOS/tote")` 로 `check()`·`download_and_install()` 을 부르는 작은 프로그램(저장소 밖 임시 폴더의 `cargo` 프로젝트, `tauri` 는 `test` 기능, 판은 `Cargo.lock` 과 같게)을 돌린다. 맞는 결과: 번들 파일 이름은 `tote-updatetest.app` 그대로, 내용은 새 판(`CFBundleName` `Tote Notes Updatetest`), `bin/tote` 링크가 새 번들의 스크립트로 `--help` 를 낸다. 시험 버전이 루트 버전과 같으면 `version_comparator(|_, _| true)` 로 비교를 건너뛴다.
- 창을 띄우지 않고 앱의 코드 그대로 「낮은 버전 → 시험 버전 → 정식 버전」 을 돌릴 수 있다. `dist` 를 임시 폴더에 복사해 `index.html` 에 버튼을 누르는 스크립트를 더하고, `{"build": {"frontendDist": "<그 폴더>", "beforeBuildCommand": ""}}` 를 `EXTRA_CONFIG` 로 준 뒤 `TOTE_BACKGROUND=1` 로 띄운다. 창은 화면에 올라오지 않지만 페이지는 돈다. 보이지 않는 페이지의 `setTimeout` 은 WebKit 이 크게 늦추므로, 기다림은 `invoke` 왕복을 되풀이해 만든다. 스크립트가 본 글은 `window.__TAURI_INTERNALS__.invoke("patch_settings", …)` 로 그 자료 폴더의 settings.json 에 남길 수 있다.
- 질문·진행 문구·다시 시작·셸 명령 링크가 새 판으로 이어지는지는 창이 있어야 보인다. 사람이 화면을 써도 된다고 한 때에 에이전트가 찍힌 명령으로 띄워 확인한다. 사람은 시험 채널로 받은 버전에서 본다.

## vitest 의 실행 개수는 `pnpm test` 의 `Tests` 줄로 센다

`vitest list` 나 소스의 `it(` 를 세서 개수를 맞추지 않는다. 실행된 개수는 `pnpm test` 출력의 `Tests  N passed` 줄이다.

- **Why:** 반복문 안에서 만드는 시험(`for … it(…)`, `it.each`)은 `vitest list`·정적 집계가 한 번만 센다. 실제로는 여러 개가 도는데 적게 세어, 맞는 보고를 「개수가 틀렸다」로 뒤집게 된다.
- **How to apply:** 보고의 개수와 다시 잰 개수가 다르면 먼저 둘이 같은 방법으로 셌는지 본다.

## zsh 에서 파일 목록은 배열로 넘긴다

`oxfmt`·`oxlint` 에 파일 여러 개를 넘길 때는 `FILES=(a b c)` 로 담아 `"${FILES[@]}"` 로 넘긴다.

- **Why:** zsh 는 따옴표 없는 `$VAR` 를 공백으로 쪼개지 않는다. 문자열 하나로 담으면 엉뚱한 경로 하나가 넘어가고, oxfmt 는 「1 files」, oxlint 는 「No files found」 라고 하면서 둘 다 exit 0 으로 끝난다. 실패가 없어서 포맷·린트가 돈 것으로 읽힌다.
- **How to apply:** 출력의 파일 개수가 넘긴 개수와 같은지 본다.

## 에이전트가 돌린 oxlint 는 몇 개를 봤는지 찍지 않는다 — `--format default` 로 본다

에이전트가 돌리면(`AI_AGENT` 같은 환경 변수) `pnpm lint` 의 oxlint 는 문제가 없을 때 요약 줄도 찍지 않고 exit 0 으로 끝난다. 경고만 있을 때도 exit 0 이다.

- **Why:** 출력이 비어 있으면 0개를 본 실행, 아무 문제 없는 실행, 경고가 있는 실행이 구별되지 않는다. 경고는 `pnpm lint` 를 떨어뜨리지 않으므로 「통과」 로 보고된 브랜치에 경고가 남는다.
- **How to apply:** 파일 수와 경고 수는 `pnpm exec oxlint --no-error-on-unmatched-pattern --format default` 의 `Found N warnings and N errors.`·`Finished in … on N files` 줄로 본다. 보고에는 그 두 수를 적는다.

## 명령의 성패는 파이프에 넘기지 않고 본다

`pnpm typecheck | tail -1 && git commit …` 처럼 출력을 파이프로 줄인 명령의 성패에 다음 명령을 걸지 않는다.

- **Why:** zsh 의 `&&` 는 파이프 **마지막** 명령(`tail`)의 종료 코드를 본다. 앞 명령이 실패해도 `tail` 이 성공하므로 다음 명령이 돈다 — 타입 오류가 든 커밋이 그렇게 만들어진다.
- **How to apply:** 출력을 파일로 보내고(`pnpm typecheck > "$S/tsc.log" 2>&1; echo "exit=$?"`) 종료 코드를 따로 찍은 뒤 파일을 줄여 읽는다. 파이프를 꼭 써야 하면 `setopt pipefail` 을 먼저 켠다.

## 소스를 grep 할 때는 `-a` 를 준다

`src-tauri/src/persist/mod.rs` 처럼 시험 바이트 문자열에 NUL 바이트를 담은 소스는 BSD `grep` 이 바이너리 파일로 본다.

- **Why:** 바이너리로 본 파일에서는 `grep -n`·`grep -c` 가 맞는 줄이 있어도 아무것도 내지 않고 끝난다. 정의가 없는 것으로 읽혀 엉뚱한 곳을 찾게 된다.
- **How to apply:** 결과가 0건이면 `grep -a` 로 다시 센다.

## NFD 를 뜻하는 한글 리터럴은 `.normalize("NFD")` 로 쓴다

Finder 이름처럼 분해형(NFD)이어야 하는 테스트 입력은 `"한글 메모.md".normalize("NFD")` 로 쓴다.

- **Why:** NFD 한글을 소스에 그대로 적으면 복사·붙여넣기·편집기를 거치며 조용히 NFC 로 바뀌고, 테스트는 오류 없이 NFC 를 검사해 구분력을 잃는다.

## 일부만 stage 한 채 커밋하면 pre-commit 훅이 실패할 수 있다

stage 하지 않은 변경이 작업 트리에 남아 있으면 lefthook 의 pre-commit 이 그 변경을 따로 저장하려고 `git diff … --output <파일> --` 를 부른다. Apple Git 2.54 는 이 꼴(`--output` 뒤 띄어 쓴 경로와 `--`)을 `--no-index` 비교로 읽어 `Not a git repository` 로 끝나고, 훅이 `failed to create a diff for all files` 로 커밋을 막는다.

- **How to apply:** 커밋할 때 작업 트리를 index 와 같게 만든다. 남길 변경은 임시 폴더에 복사해 두고 `git restore --worktree -- <파일>` 로 되돌린 뒤 커밋하고, 복사본을 다시 놓는다. 커밋한 트리가 복사본과 같은지 `git show HEAD:<파일> | cmp - <복사본>` 으로 확인한다. 훅을 건너뛰지 않는다.
- 이 git 인지는 `git diff --output /tmp/x.patch --; echo $?` 가 129 인지로 본다.

## pre-push 는 느리다

pre-push 는 저장소 전체를 검사한다. 무엇을 도는지는 `lefthook.yml` 의 `pre-push` 가 정본이다. 문서만 고친 브랜치도 마찬가지다.

- **Why:** 워크트리마다 `src-tauri/target` 이 따로라서, 워크트리의 첫 push 는 처음부터 빌드해 몇 분 걸린다. 멈춘 것이 아니다.

## CI 는 로컬 훅이 돌지 않는 시험까지 돈다

`.github/workflows/ci.yml` 이 `main` 으로의 push 와 pull request 마다 macOS 러너에서 포맷·린트·타입 검사·vitest·버전 확인·`cargo test`·e2e 를 차례로 돈다. 단계 목록의 정본은 그 워크플로 파일이다.

- **Why:** pre-push 훅은 포맷·린트·타입 검사·vitest 까지만 돈다. `cargo test` 와 e2e 는 손으로 돌려야만 걸리고, 버전 네 곳이 같은지(`pnpm version:check`)는 릴리스 워크플로에서야 걸린다. CI 가 이 셋을 push·pull request 마다 돈다.
- **How to apply:**
  - 검사·시험 단계는 앞의 검사·시험이 떨어져도 끝까지 돈다. 그래서 한 실행에서 떨어진 단계가 전부 보이고, 하나라도 떨어지면 실행은 실패다. 준비 단계(`pnpm install`·Rust 툴체인·WebKit 설치)가 떨어지면 그것에 기대는 단계만 건너뛴다.
  - 단계를 더할 때는 이웃 단계와 같은 `if: ${{ !cancelled() && steps.<준비 단계>.outcome == 'success' }}` 를 단다. `if:` 가 없는 단계는 앞의 아무 단계가 떨어져도 건너뛰어져, 그 실행에서 결과가 경고 없이 빠진다. 준비 단계를 더하면 `id` 를 주고 그것에 기대는 단계의 조건이 그 `id` 를 보게 한다.
  - 같은 ref 에 새 커밋이 오면 앞선 실행은 취소된다. 취소된 실행은 실패가 아니다.
  - e2e 가 떨어지면 `test-results/` 가 그 실행의 산출물(`e2e-test-results`)로 올라간다. 러너에서만 떨어지는 e2e 는 「부하에서만 실패하는 테스트는 시간 대신 완료 신호를 기다리게 고친다」 절의 순서로 본다. 키로 포커스를 옮기는 시험이 러너에서만 `toBeFocused` 로 떨어지면 먼저 「e2e 가 키로 버튼에 닿게 할 때는 Tab 이 아니라 ⌥Tab 을 누른다」 절을 본다 — 러너는 macOS 「키보드 탐색」 이 꺼져 있다.
  - `src-tauri/tests` 의 시험 셋(`menu_key_equivalents`·`menu_keypad`·`traffic_lights_resize`)은 실제 AppKit 메뉴 막대와 창을 만든다. `macos-latest` 러너의 세션은 그것을 허락한다. 시험 하네스가 없어 `test result` 줄을 내지 않으므로, 통과는 로그의 `Running tests/<이름>.rs` 다음 줄 `<이름>: ok`(모든 단언 뒤에 찍는다)로 본다. 러너 이미지가 바뀐 뒤 이 셋만 떨어지면 코드보다 러너의 세션(창을 만들 수 있는가)을 먼저 본다.
  - CI 는 비밀을 쓰지 않고 저장소를 읽기만 한다. 서명·공증·릴리스는 `release-macos.yml` 이 한다(`docs/guides/release-macos.md`).

## 되돌리기 실증은 커밋한 뒤에 한다

되돌리기 실증은 고친 것을 **커밋한 뒤에** 한다. `git checkout -- <파일>` 은 되돌린 줄과 함께 아직 커밋하지 않은 수정도 지운다.

## `mise.toml` 의 rust `components` 를 바꾸면 따로 설치한다

바꾼 뒤에는 이미 설치된 툴체인에 `rustup component add <컴포넌트> --toolchain <버전>` 을 따로 돌린다.

- **Why:** `mise install` 은 이미 설치된 버전을 건너뛰어 새 컴포넌트를 더하지 않는다. 그러면 pre-push 가 clippy 를 찾지 못해 실패한다.

## 부하에서만 실패하는 테스트는 시간 대신 완료 신호를 기다리게 고친다

부하가 높을 때만 실패하는 테스트는 먼저 「무엇이 끝났다는 신호를 기다리는가」 를 본다. 고정된 지연·타이머·기본 시간 제한에 기대고 있으면 그 지연이 무엇을 대신하는지 찾아 그 신호를 기다리게 바꾼다. 앱 쪽의 늦은 응답이 상태를 덮어쓰는 결함일 수도 있으니 테스트만 고치고 끝내지 않는다.

- **Why:** 부하는 IPC·개발 서버 응답·디스크를 모두 느리게 하므로 「보통은 먼저 끝난다」 는 가정이 깨진다. 지연을 늘리면 실패율만 줄고, 늦은 응답이 상태를 덮어쓰는 앱 결함은 가려진다.
- **How to apply:**
  - 재현: `uptime` 을 적고 `TOTE_E2E_PORT=<워크트리 전용 포트> pnpm exec playwright test <파일> -g "<제목>" --repeat-each=20` 을 돈다. vitest 는 `--repeat-each` 가 없으니 `pnpm exec vitest run <파일>` 을 20번 돌린다. 부하는 결과마다 함께 적는다. 부하 15~28 에서 20번에 1~2번 나던 실패가 부하 10 에서는 0번일 수 있다.
  - e2e 가 실패하면 다시 돌리기 전에 그 실행의 `test-results/` 를 다른 이름으로 옮기거나, 다시 돌릴 때 `--output <다른 폴더>` 를 준다. 다음 실행이 `test-results/` 를 지우고 새로 쓰므로 처음 실패한 메시지와 trace 가 남지 않는다. 보고에는 실패 메시지 첫 줄을 함께 적는다.
  - 원인을 찾을 때는 바뀌는 상태에 계측을 건다. 메모 목록이면 `window.__tote.app.memoList` 의 `upsert`·`setMemos`·`remove` 를 감싸 시각과 스택을 남기면 누가 늦게 무엇을 넣는지 보인다. 이 계측은 그 창의 메모 목록 하나만 본다. 다른 창이나 다른 상태(탭·배너)가 늦게 바뀌는 것은 그 객체를 따로 감싸야 보인다.
  - 편집기 상태가 늦게 되돌아가면 `EditorView` 의 갱신을 감싸 본다. 편집기의 레이아웃을 읽는 호출(`lineBlockAtHeight`·`coordsAtPos` 등)은 밀린 measure 를 그 자리에서 돌리고, 그 measure 의 갱신은 update listener 로 탭(`Doc.update`)에 간다. 그래서 탭이 state 를 바꾼 뒤(다시 읽기) 레이아웃을 읽으면 옛 state 의 갱신이 새 state 를 덮을 수 있다. `AppController.onUpdate` 는 탭이 지금 들고 있는 state 에서 시작하지 않은 갱신을 버린다.
  - 시간 자체를 다루는 시험(타이머로 미룬 갱신, 이어 세기)은 `waitForTimeout` 대신 `page.clock` 을 쓴다. `page.clock.install({ time })` 을 로드 전에 부르고, `pauseAt` 으로 시계를 세운 뒤 `runFor(n)` 으로 옮긴다. 150ms 로 미룬 갱신이면 `runFor(149)` 에서 옛 값, `runFor(1)` 에서 새 값을 단언한다. 시계를 세워 두면 저장 타이머(`SESSION_DELAY_MS` 등)도 돌지 않으므로 「즉시 쓰기」 와 「타이머 쓰기」 를 가를 수 있다. `performance.now` 를 읽는 예산(검색 개수의 30ms)은 페이지 안에서 `performance.now` 를 감싸 「볼 때마다 n ms」 로 만든다(`search-bar.spec.ts` 의 `slowLooks`).
  - 「일어나지 않음」 은 지연으로 증명하지 않는다. 가짜 백엔드의 쓰기 기록(`FakeData.memoWrites`·`layoutWrites`: 메모 id·창 라벨별로 성공한 쓰기 횟수)과 창의 `WriteScheduler.pending()`(대기·실행 중인 쓰기 키 수)을 쓴다. 대기 쓰기가 0 이 될 때까지 poll(`writesSettled`, `tests/e2e/helpers.ts`)한 뒤 `memoWrites` 가 늘지 않았음을 단언한다. 대기 중인 쓰기가 아직 예약 전이면 첫 poll 이 0 을 볼 수 있으므로 쓰기를 일으킨 쪽의 횟수(`layoutWrites` 등)가 늘 때까지 먼저 기다린다. `pending()` 은 세션 쓰기도 세어 판정이 늦어질 뿐 틀리지는 않는다. flush 라운드에서 페이지가 쓰기 전에 알린 것은 `FakeData.flushWriting` 에 순서대로 남는다(라운드 id 와 「저장하지 못한 메모 N개」 문구, 거둔 것은 문구 없이). 가짜가 스스로 여는 라운드(전환)는 알림이 남은 채 3초가 지나면(`page.clock.runFor(3000)`, `FLUSH_TIMEOUT_MS`) 그 문구를 이유로 답해 전환이 거둬진다. 아무 알림도 없는 창은 끝없이 기다린다 — 앱(백엔드)은 그 창을 쓸 것이 없는 창으로 치고 끝내므로, 「말 없는 창의 시간 제한」 은 Rust 시험(`src-tauri/src/app/flush.rs`)이 본다.
  - 다른 앱의 변경을 흉내 내는 시험(충돌 배너 등)은 입력·다른 앱의 쓰기·변경 알림을 한 `page.evaluate` 안에서 동기로 한다(`typeWhileChangedElsewhere`, `tests/e2e/helpers.ts`). 단계 사이에 저장 타이머(500ms)가 끝나면 저장이 먼저 거절돼 배너를 띄운다 — 덮어쓰지는 않지만 「알림이 먼저 온 경우」 를 보려던 시험이 「저장이 먼저 만난 경우」 를 보게 된다. 알림 없이 저장이 먼저 만나는 경우는 `typeWhileChangedElsewhere(page, { heard: false })` 로 만든다.
  - 가짜 백엔드의 「불러오는 중」 은 타이머(`setTimeout`) 대신 테스트가 풀어 줄 때까지 붙잡아 만든다(`tests/e2e/memo.spec.ts` 의 `holdReads`). 타이머는 혼자 끝나서, 느린 실행에서는 그 상태가 이미 지나간 뒤에 키가 들어간다. `holdReads` 는 `readMemo`·`openExternal` 만 붙잡는다. 다른 읽기로 불러오는 중을 만들려면 그 호출을 더한다.
  - 조합 이벤트를 직접 보내는 시험은 `toBeFocused` 뒤에 본문 텍스트(`toHaveText`)를 먼저 기다린다. 포커스는 본문이 그려지기 전에 올 수 있고, 그때 `view.domAtPos` 가 `No tile at position N` 을 던진다.
  - 목록·메뉴처럼 포커스를 가져가는 오버레이가 있는 화면에서는 포커스 이동의 부수 효과(조합 확정 등)가 구분력 시험을 조용히 약하게 만들 수 있다. 시험이 정말 보호 대상 코드 때문에 통과하는지 그 코드를 지워 실패하는지 본다.
  - 개발 서버에서 받는 것(`readExtensionFile` 이 받는 언어 설정 등)은 부하에서 늦게 도착한다. 늦은 응답의 효과를 시험하려면 `page.route` 로 그 요청을 붙잡았다가 풀어 준다. 실제 앱에서는 같은 데이터가 IPC 로 와서 이 방법이 닿지 않는다.
  - 파일 감시 시험(`src-tauri/src/watch/mod.rs`)은 감시를 걸기 전에 쓴 파일의 이벤트가 감시를 건 뒤에 올 수 있다고 보고 짠다. FSEvents 는 스트림을 열기 직전에 쓴 것(그 파일의 `Create`·`Modify`)을 부하에서 연 뒤에 전한다. 이벤트는 쓴 순서대로 오므로, 표식 파일을 쓰고 그 묶음을 기다리는 것(시험의 `through`)이 「그 앞에 쓴 것은 다 왔다」 는 완료 신호다. 「아무것도 오지 않음」 도 같은 표식으로 단언한다. 앱에서는 이 늦은 이벤트가 무해하다. 외부 파일 탭은 감시를 먼저 걸고(`watchExternal`) 그 뒤에 파일을 열어 기준 해시를 적는다(`openExternal`, `ExternalDoc.read` 의 순서). 그래서 감시 전에 쓴 것의 늦은 이벤트는 열기 전에 오면 기준이 없어 「바뀜」 으로 알려지지만(`ExternalFiles::outside_state`) 탭이 아직 글을 읽지 않아 버리고(`ExternalDoc.onOutside` 의 `!this.state` — 탭은 곧 지금 디스크 내용을 읽는다), 연 뒤에 오면 지금 디스크 내용의 해시가 기준과 같아 알려지지 않는다.
  - 기다리는 것이 없는 동기 테스트의 시간 초과는 디스크·CPU 처리량을 잰다. 검사하는 것이 속도가 아니면 그 테스트에만 시간 제한을 준다(`scripts/perf-fixtures.test.ts` 의 1만 메모 테스트). 올린 제한 안의 속도 회귀는 이제 잡히지 않는다. 속도는 perf 스크립트(`pnpm perf:measure`)가 잰다.
    - 1만 메모 테스트의 5초 초과는 재현되지 않았다. 단독 20번(부하 9~28)과 `pnpm exec vitest run` 전체 3번(부하 13)에서 최대 2.4초였다. 그래서 「시간 초과는 처리량」 은 테스트가 동기라는 코드에서 나온 판단이지 관찰이 아니다. 30초 제한을 넘기거나 다른 메시지로 실패하면 원인을 다시 찾는다.
  - e2e 를 에이전트가 돌리면 Vite 가 에이전트를 감지해(`AI_AGENT` 같은 환경 변수) `server.forwardConsole` 을 켠다. 페이지의 `console` 이 개발 서버로 전달되는 래퍼를 지나므로 사람이 돌릴 때와 경로가 다르다. 사람과 에이전트에서 결과가 갈리면 이것부터 의심한다. `quietErrors` 가 이 래퍼와 서로를 불러 `RangeError` 를 내던 것이 그 예다(`tests/e2e/quiet-errors.spec.ts`, 에이전트 실행에서만 구분력이 있다).
  - 가짜 백엔드의 두 창 시험(`startWindows`·`openWindow`)에서 한 창이 쓴 값이 가끔 옛 값으로 보이면 다른 창의 덮어쓰기부터 의심한다. 창들은 가짜의 데이터를 `localStorage` 한 덩어리로 나누는데, 한 페이지의 쓰기는 다른 페이지에 늦게 닿는다. 그래서 옛 사본을 든 창이 `commit()` 하면(창이 뜰 때 생성자가 하는 `commit` 도 쓰기다) 그사이 다른 창이 쓴 것이 통째로 지워진다. 앱(Rust 한 곳이 원천)에는 없는 경쟁이라 앱을 고칠 일이 아니고, 단언할 쓰기가 다른 창의 마지막 쓰기 뒤에 일어나게 순서를 짠다: 둘째 창을 먼저 띄우고, `page.clock` 으로 저장 타이머를 붙잡는다. 이 시계는 context 의 것이라 두 페이지가 함께 멈춘다 — 다른 창의 모으기 타이머(`MEMOS_GATHER_MS`)도 `runFor` 로 옮겨야 돈다. 다른 창에 보내는 알림은 보낸 창의 저장이 그 페이지에 닿은 뒤에 처리된다(`FakeHub.listen`). 그러니 저장(`commit`)을 먼저 하고 알린다(`FakeHub.send`). 저장이 3초 안에 오지 않으면 — 다른 창이 옛 사본으로 덮어썼다 — 시험이 `fake hub: a save never came: …` 로 실패한다. 알림 없이 다른 창에서 읽는 값은 `expect.poll` 로 그 페이지에 닿기를 기다린다(`tests/e2e/trash.spec.ts` 「trashing a memo open in another window …」). 누가 언제 썼는지는 init script 에서 `Storage.prototype.setItem` 을 감싸 창 라벨·시각·스택을 남기면 보인다.
  - 「일어나지 않음」 단언이 가짜 백엔드가 **동기로 던지거나 동기로 그리는 덕에** 구분력을 갖고 있으면(뷰어가 열리지 않음 등) 가짜의 호출 기록으로 바꾼다. 가짜가 고쳐지거나 비동기가 되면 그 단언은 경고 없이 아무것도 증명하지 않는다. 기록은 호출을 받은 첫 줄에서 남긴다 — 인자를 들여다보다 던지기 전에(`FakeData.fileTokenRequests`: `issueFileToken` 이 받은 source, `tests/e2e/trash.spec.ts` 「a trashed picture is not handed to a viewer」). 기록이 없는 것(미리보기 iframe 처럼 백엔드를 거치지 않는 것)은 명령 여럿을 보낸 뒤 **마지막 명령의 완료 신호**(상태 문구 등)를 기다리고 그 뒤에 단언한다(같은 파일 「the menu leaves a trashed tab alone」).
  - 「다시 그려도 클릭이 살아남는다」 를 지키는 시험은 **앞의 요소가 바뀌는 경우**를 따로 둔다. 요소를 재사용해도, 앞의 요소 하나가 새로 만들어지거나 빠지면서 뒤의 요소가 옮겨질 수 있다(`tests/e2e/memo-list.spec.ts` 「a row under one a save's answer makes anew …」). 누른 채(`page.mouse.down()`) DOM 이 바뀌는 시험에서는 같은 요소를 빼고 다시 넣는 것(`replaceChildren` 등)도 「바뀐 것」 이다 — WebKit 은 누른 요소가 한 번이라도 문서에서 빠지면 `click` 을 내지 않는다(`tests/e2e/memo.spec.ts` 「a close mark pressed as a save's answer comes in …」).
  - 가짜 백엔드의 호출을 시험에서 감쌀 때는 인자를 그대로 넘긴다(`backend.writeMemo = async (...args) => { …; return writeMemo(...args); }`). 인자를 이름으로 받아 넘기면 나중에 더해진 인자(`writeMemo` 의 `overwrite`)가 경고 없이 떨어진다 — 인자를 덜 받는 함수도 타입 검사를 통과한다. 인자를 들여다봐야 하면 `const [path] = args` 로 꺼낸다.
  - 움직임(전환·애니메이션)에 기대는 동작은 `reducedMotion` 을 양쪽으로 본다. `reduce` 만 쓰는 파일은 「놓은 뒤 옆에서 미끄러져 온다」 같은 결함을 보지 못한다. 놓는 순간은 이벤트 뒤 첫 `requestAnimationFrame` 에서 `getAnimations().length` 와 위치를 읽어 본다(`tests/e2e/tab-drag-preview.spec.ts` 의 `with motion on`).

## `@codemirror/view` 는 패치해서 쓴다 — 포커스 직후 커서가 줄 머리로 가지 않게

`patches/` 의 `@codemirror/view` 패치(`pnpm-workspace.yaml` 의 `patchedDependencies`)는 두 곳을 고친다.

**하나는 포커스 직후다.** `DOMObserver.readSelectionRange` 의 「포커스 뒤 200ms 안에 브라우저가 선택을 편집기 맨 앞으로 옮겼다」 보정 분기에 한 줄을 더한다. 그 분기는 캐시된 선택을 지금 DOM 선택으로 바꾸지 않고 `updateSelection()` 을 불러서, 옮기기 전의 캐시와 비교해 「이미 제자리」 로 보고 아무것도 쓰지 않는다. 그러면서 보정 표시(`lastFocusTime`)만 지운다. 패치는 비교 전에 캐시를 지금 DOM 선택으로 맞춘다.

**또 하나는 빈 줄에 친 첫 글자다.** 첫 글자를 치면 CodeMirror 가 브라우저의 텍스트 노드를 제 것으로 바꾸고, WebKit 은 선택을 스스로 `(줄, 1)` 로 옮긴다. `updateSelection` 은 그것을 보고 「이미 제자리」 라며 커서를 쓰지 않는다. 그런데 WebKit 이 글자를 넣는 자리는 다음 `selectionchange` 때까지 첫 글자 앞이다. 패치는 커서가 있던 노드가 다시 그리며 빠졌으면(조합 중이 아닐 때) 커서를 꼭 다시 쓴다.

- **Why:** 칸이 다시 보이며 편집기가 포커스를 받은 직후 첫 색(하이라이트 decoration)이 오면, 커서가 있던 텍스트 노드가 span 으로 옮겨지고 WebKit 이 DOM 선택을 `(줄, 0)` 으로 접는다. 패치가 없으면 다음 measure 가 그 선택을 사람의 선택으로 받아 커서가 줄 머리로 가고, 다음 글자가 줄 머리에 들어간다. 상위 최신판에도 같은 코드가 있다. 둘째 것이 없으면 컴퓨터가 바빠 `selectionchange` 가 늦을 때 둘째 글자가 첫 글자 앞에 들어간다. 「장보기」 가 「보기장」 이 된다.
- **How to apply:**
  - 이 패치를 지키는 시험은 `tests/e2e/highlight.spec.ts` 「colours that land just after the editor takes the focus leave the cursor in place」 와 `tests/e2e/typing.spec.ts` 다. 패치를 빼면 결정적으로 실패한다.
  - `node_modules` 의 파일을 직접 고치지 않는다. pnpm 저장소의 하드 링크라 다른 워크트리까지 바뀐다. 고칠 것은 `pnpm patch @codemirror/view@<판> --edit-dir <임시 폴더>` 로 풀고 고친 뒤 `pnpm patch-commit <임시 폴더>` 로 만든다.
  - `@codemirror/view` 를 올리면 패치의 판 이름이 맞지 않아 `pnpm install` 이 실패한다. 새 판을 패치 없이 깔고 위 두 시험을 돌린다. 둘 다 통과하면(상위가 고쳤으면) `patchedDependencies` 항목과 패치 파일을 지운다. 아니면 떨어진 쪽의 고침을 새 판에 다시 넣어 패치를 만들고 옛 패치를 지운다.
  - 패치는 `pnpm install` 때 적용된다. post-checkout·post-merge·post-rewrite 훅이 설치를 돌린다. 훅을 처음 받은 체크아웃은 `pnpm install` 을 한 번 돌려 훅을 등록한다.

## 편집기 명령의 이름은 `Function.name` 이 아니라 import 이름에서 얻는다

설정 화면이 편집기 키를 부르는 이름(`src/shortcuts/keys.ts` 의 `editorBindings`)은 `src/shortcuts/command-names.ts` 의 `commandName` 이 준다. 편집기 키맵(`editorKeymap`)에 걸린 명령만 이름으로 import 해 `Map<함수, 이름>` 을 만든다.

- **Why:** 배포 빌드(vite 8/rolldown 압축)가 함수 이름을 `Qp` 같은 것으로 바꾼다. `Function.name` 에 기대면 `keepNames` 로 번들이 커지고 빌드 검사도 따로 있어야 했다. import 이름은 압축되지 않는다. `import * as` 로 패키지 전체를 모으면 tree-shaking 이 깨져 gzip 이 약 7kB 커지므로(측정함) 키맵이 쓰는 명령만 이름으로 import 한다. vitest·e2e 는 압축 전 코드를 돌려 이 문제를 잡지 못하므로 `Function.name` 을 읽는 코드를 되살리지 않는다.
- **How to apply:** 키맵에 명령을 더하면 `command-names.ts` 의 표에도 더한다. `src/shortcuts/command-names.test.ts` 의 「names every command the editor keymap binds」 가 빠진 명령을 잡는다.

## e2e 는 메뉴 단축키를 누르지 못한다

가짜 백엔드가 메뉴 항목의 id 를 페이지로 직접 보낸다. 그래서 e2e 는 「단축키가 메뉴 항목에 실제로 걸리는가」 「눌렀을 때 그 항목이 실행되는가」 를 보지 못한다.

- **Why:** accelerator 는 네이티브 메뉴(muda)가 받는다. Playwright 의 키 입력은 웹뷰 안으로만 들어가므로 메뉴를 지나지 않는다.
- **How to apply:** 단축키 연결은 Rust 시험(`menu.rs`·`shortcuts.rs`)과 화면 확인(`docs/superpowers/reports/2026-10-20-tote-notes-settings-and-shortcuts-smoke.md`)으로 본다. e2e 가 통과했다는 것을 메뉴 단축키가 동작한다는 증거로 쓰지 않는다.

## 앱 아이콘은 원본 SVG 를 고치고 `pnpm icons` 로 다시 만든다

로고 원본은 `src-tauri/icons/source/` 의 SVG 넷이다. 고쳤으면 `pnpm icons` 를 돌리고 바뀐 `src-tauri/icons/` 의 파일을 함께 커밋한다(`iconutil` 을 쓰므로 macOS 에서만 돈다).

- **Why:** `tauri icon` 은 원본을 하나만 받는데 자리마다 원본이 다르다. `.icns` 는 둘레에 여백이 있는 `app-icon-macos.svg`, `.ico` 와 PNG 는 `app-icon.svg`, 둘 다 32px 이하 칸은 메모 줄이 하나인 `favicon.svg`(`.icns` 에는 같은 여백을 둘러서), 메뉴 막대는 `tray-template.svg` 다. `tauri icon` 을 그냥 돌리면 여백과 작은 칸이 조용히 틀어지고 쓰지 않는 파일이 함께 생긴다. macOS 27 은 `.icns` 의 1x 16·32 칸이나 여백 없는 칸을 회색 판 위에 얹으므로, 스크립트는 그 칸을 만들지 않는다.
- `index.html` 의 파비콘은 원본 SVG 를 바로 가리키므로 따로 만들 것이 없다. README 의 로고 `docs/manual/images/logo.svg` 는 `app-icon.svg` 의 사본이고 `pnpm icons` 가 함께 만든다.

## 앱 명령을 더하면 Rust 의 표, 시험 고정 파일, 가짜 백엔드의 표를 함께 고친다

앱 명령(메뉴 항목이자 단축키를 받는 것)은 `src-tauri/src/shortcuts.rs` 의 `COMMANDS` 가 정본이다. 더하거나 빼면 그 시험 고정 파일(`src-tauri/tests/fixtures/shortcut-table.json`)을 `UPDATE_FIXTURES=1 cargo test --manifest-path src-tauri/Cargo.toml the_shortcut_table_fixture_is_current` 로 다시 쓰고, 가짜 백엔드의 사본(`src/backend/fake-shortcuts.ts` 의 `FAKE_SHORTCUT_COMMANDS`)에도 같은 행을 더한다.

- **Why:** 셋이 갈리면 어긋난 쪽의 시험만 떨어지고 메시지가 원인을 말하지 않는다 — Rust 는 「고정 파일이 낡았다」, vitest(`src/backend/fake-shortcuts.test.ts`)는 사본이 고정 파일과 다르다고, e2e 는 설정 화면의 행이 모자라다고 떨어진다.
- **How to apply:**
  - `tests/e2e/shortcuts.spec.ts` 의 앱 명령 행 수는 손으로 고치지 않는다. 「the search filters by name and by shortcut」 이 `FAKE_SHORTCUT_COMMANDS.length + FAKE_GLOBAL_COMMANDS.length` 로 센다. 같은 시험의 주석에 적힌 수(「30 with 찾기 and 바꾸기」)는 계산과 상관없는 설명이라 명령 수가 바뀌면 함께 고친다.
  - 고정 단축키(`shortcuts::FIXED`, 가짜의 `FAKE_FIXED_SHORTCUTS`)를 더하거나 빼면 같은 파일의 「the fixed group lists the fixed keys and cannot be edited」 의 `toHaveCount(21)` 은 손으로 고친다 — 이 수는 표에서 계산하지 않는다.
  - 메뉴에 놓는 자리(`src-tauri/src/app/menu.rs` 의 `MENUS`)와 단축키 연결은 Rust 시험으로 본다(「e2e 는 메뉴 단축키를 누르지 못한다」).

## `getByRole` 은 `inert` 인 요소도 찾는다

Playwright 의 `getByRole` 은 숨긴 요소(`display: none`, `aria-hidden="true"` 등)를 빼지만 `inert` 인 요소는 그대로 찾는다. 대화상자가 떠 있는 동안 페이지 본문(`main`)은 `inert` 다(`src/ui/dialogs.ts`). 그래서 대화상자 뒤의 메모 목록도 `getByRole("listbox", { name: "메모 목록" })` 으로 찾히고 `toBeVisible` 도 통과한다.

- **Why:** 「목록에 닿을 수 있다」 를 `getByRole` 로 찾힌다는 것으로 단언하면, 대화상자가 목록을 막고 있어도 통과한다. 사람은 그 목록을 누르지도, 키로 옮겨 가지도 못한다. `aria-hidden` 으로는 빠지므로 두 막는 방법이 시험에서 다르게 보인다(확인: `inert` 안의 버튼은 1개 찾히고 `aria-hidden="true"` 안의 버튼은 0개).
- **How to apply:** 닿을 수 있음을 볼 때는 찾히는지가 아니라 포커스(`toBeFocused`)나 누르기의 결과를 단언한다. 막혀 있음을 볼 때는 조상의 `inert`(`toHaveAttribute("inert", "")`, `tests/e2e/dialogs.spec.ts`)를 본다.

## e2e 가 키로 버튼에 닿게 할 때는 Tab 이 아니라 ⌥Tab 을 누른다

Tab 이 버튼에 멈추는지는 macOS 의 「키보드 탐색」 설정(시스템 설정 › 키보드, 전역 기본값 `AppleKeyboardUIMode`)이 정한다. 꺼져 있으면(macOS 기본값) WebKit 의 Tab 은 `tabindex` 없는 버튼·체크박스·링크(링크는 켜져 있어도 건너뛴다)를 건너뛰고 입력칸·`<select>`·`tabindex` 를 준 요소에만 멈춘다. ⌥Tab 은 설정이 켜져 있든 꺼져 있든 버튼에 멈춘다. Playwright 의 WebKit 도 이 설정을 그대로 따른다.

- **Why:** 개발 기기는 이 설정을 켠 경우가 많고 CI 러너(`macos-latest`)는 꺼져 있다. Tab 으로 버튼에 닿는 시험은 켠 기기에서만 통과하고 러너에서는 `toBeFocused` 가 `inactive` 로 떨어진다 — 앱이 아니라 기기 설정에 따라 결과가 갈린다.
- **How to apply:**
  - 버튼에 키로 닿는 것을 보는 시험은 `Alt+Tab` 을 누른다(`tests/e2e/sidebar-footer.spec.ts` 「the settings button is reached with ⌥Tab …」). ⌥Tab 은 설정과 상관없이 링크에도 멈춘다(링크는 이 설정이 아니라 WebKit 의 「링크로 Tab」 환경설정이 정하고 ⌥ 가 그것을 뒤집는다) — 멈추는 자리를 순서대로 세는 시험이면 링크까지 센다.
  - 입력칸에서 Tab 으로 포커스를 빼는 시험(입력칸의 `change` 를 내는 것 등)과 대화상자 안의 Tab 시험(`tests/e2e/dialogs.spec.ts`·`modal-focus.spec.ts`)은 설정과 상관없이 같은 것을 본다 — 앞의 것은 포커스가 어디로 가든 입력칸을 떠나고, 뒤의 것은 「어느 컨트롤에 멈추든 대화상자 안에 남는가」 를 본다.
  - 러너에서 이 설정을 켜지 않는다(`defaults write` 단계를 두지 않는다). 대화상자의 Tab 은 두 조건에서 다른 길로 간다 — 꺼져 있으면 입력칸에서 버튼을 건너뛰어 곧장 페이지 밖으로 나갔다가 대화상자로 돌아오고(`src/ui/dialogs.ts` 의 `onKey`), 켜져 있으면 버튼들을 거친 뒤에 나갔다 돌아온다. 꺼진 러너가 macOS 기본값인 사람의 길을, 켠 개발 기기가 다른 길을 본다.
  - 자기 기기의 설정은 `defaults read -g AppleKeyboardUIMode` 로 본다(값의 2 비트가 켜져 있으면 켜짐, 키가 없으면 꺼짐). 시험을 위해 사람 기기의 설정을 바꾸지 않는다. 꺼진 조건으로 돌려 보려면 Playwright 의 WebKit 실행 파일(`pnpm exec playwright` 가 받은 `webkit-<번호>/pw_run.sh`)을 `"$@" -AppleKeyboardUIMode 0` 으로 부르는 셸 스크립트를 스크래치에 만들고, 그 경로를 `launchOptions.executablePath` 로 준 임시 설정 파일로 `pnpm exec playwright test -c <임시 설정>` 을 돈다. 인자 도메인이라 그 프로세스에만 먹는다. 임시 설정은 저장소의 `playwright.config.ts` 를 import 해 펼치고, 저장소 밖(스크래치)에 둔다면 `webServer.cwd` 와 `testDir` 를 저장소 경로로 준다 — 안 주면 `webServer` 가 설정 파일의 폴더에서 떠 `Process from config.webServer was not able to start` 로 시험이 하나도 돌지 않는다.
  - 화면 확인(실기기 WKWebView)에서 Tab 으로 버튼에 닿는 행은 이 설정을 켰는지 껐는지를 절차에 적는다. 꺼진 사람은 ⌥Tab 으로 닿는 것이 macOS 의 관례이고 앱의 결함이 아니다.

## 사용자에게 보이는 것을 바꾸면 사용자 문서도 같은 커밋에서 고친다

기능, 설정의 이름과 기본값, 단축키, `tote` 명령, 오류 문구가 바뀌면 `README.md` 와 `docs/manual/en/` 을 고치고, 번역본 `README.ko.md` 와 `docs/manual/ko/` 를 같은 내용으로 맞춘다. `CHANGELOG.md` 의 `Unreleased` 에 한 줄을 더한다.

- **Why:** 문서는 영어가 원본이고 화면은 한국어뿐이라, 화면 문구만 바꾸면 영어 문서의 **굵은** 이름이 화면에 없는 말이 된다. 시험은 이것을 잡지 않는다.
- 화면 이름과 영어 이름의 대응은 `docs/manual/glossary.md` 에 둔다.
- 대표 화면 `docs/manual/images/main-window.png` 은 앱 화면을 WebKit 에서 가짜 데이터로 찍은 것이다. 모양이 바뀌면 다시 찍는다: e2e 의 `start()` 에 예시 메모를 넣고 `page.screenshot()` 으로 저장한다(가로 1600px, 500KB 이하). 실제 메모가 있는 앱을 찍지 않는다.
