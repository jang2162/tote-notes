# 화면을 찍어 올리기

앱의 화면은 Capturebound(`.capturebound.json`)에 올려 피드백을 받는다. 로그인은 컴퓨터마다 한 번 사람이 터미널에서 `pnpm exec capturebound login` 으로 한다. 받은 피드백은 `capturebound` 스킬의 순서로 처리한다.

```bash
pnpm exec playwright install webkit                   # 처음 한 번
pnpm captures                                         # temp/captures/ 에 찍는다. 포트는 e2e 와 같은 TOTE_E2E_PORT(기본 1430)
pnpm exec capturebound push temp/captures --dry-run   # 화면 키와, 이미지에 보이지 않는 글의 목록을 확인한다
pnpm exec capturebound push temp/captures
```

- 앱을 띄우지 않는다. 개발 서버의 시험용 백엔드(`src/backend/fake.ts`)에 지어낸 메모를 넣고 화면 없는 WebKit 으로 찍는다. 크기는 새 창의 크기(1100×760, 2배)이고, 좁은 창의 화면만 480×640 이다. macOS 가 그리는 신호등 버튼, 메뉴 막대, 오른쪽 클릭 메뉴, 파일 대화상자는 나오지 않는다.
- 찍는 화면은 `tests/captures/screens.spec.ts` 에 더하고, 보이는 이름은 `capturebound.yaml` 에 적는다. **키는 한 번 올리면 바꾸지 않는다.** 바꾸면 새 화면이 되고 지난 버전과 피드백은 옛 키에 남는다.
- **올린 캡처는 지울 수 없다.** 그 파일의 지어낸 메모로만 찍는다. 사람의 메모나 설치된 앱의 화면을 올리지 않는다.
- 이미지마다 이름이 같은 `.html`(웹 캡처)도 만든다. 같은 화면을 스크립트 없는 HTML 한 장으로 담은 것이다. 이미지에 보이지 않는 글(낭독기 이름, 가려진 메모)이 들어가므로, **처음 올리는 화면은 `--dry-run` 의 목록을 주인에게 보이고 답을 받은 뒤에 올린다.** 이미지만 올리려면 `--no-web` 을 준다.
- 웹 캡처의 파일은 찍을 때마다 바이트가 다르다. 두 번 찍어 견줄 때는 `.png` 만 본다.
- **해시만 보지 말고 그림을 열어 본다.** 투명한 채 찍힌 창도 두 번 찍으면 같다. 새로 여는 창은 `shown` 으로 기다리고, 시계는 `page.clock` 대신 그 파일처럼 `Date` 만 세운다.
- **코드가 같으면 그림도 같아야 한다.** 화면이나 메모를 더했으면 두 번 찍어 파일이 같은지 본다. 글꼴과 렌더링이 운영체제마다 달라 macOS 에서만 찍는다.
- 화면을 한 장만 다시 찍으려면 `pnpm captures -g '^main$'` 처럼 부르고 그 파일만 올린다. 앞에 찍은 그림은 남아 있으므로, 전체를 올리기 전에는 `temp/captures/` 를 비우고 모두 다시 찍는다.
- 빌드, 훅, CI 는 이 서버를 부르지 않는다. `capturebound` 와 `capturebound-mcp` 는 개발 의존성이고 앱에 들어가지 않는다.
- `capturebound-mcp` 의 버전을 올리면 스킬을 다시 복사한다: `cp node_modules/capturebound-mcp/skill/SKILL.md .ruler/skills/capturebound/`
