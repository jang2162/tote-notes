# tote-notes 마크다운 목록 Tab 깊이 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 마크다운 문서의 목록 항목에서 Tab 은 항목을 한 단계 들이고 ⇧Tab 은 한 단계 내어 쓴다. 한 단계는 부모 글머리 너비다.

**Architecture:** 새 파일 `src/editor/list-indent.ts` 에 두 명령 `listIndent`·`listOutdent` 를 둔다. 둘 다 목록이 아닐 때 `false` 를 돌려주므로, `zedKeymap` 에서 기존 Tab 바인딩 **앞에** 두면 목록이 아닌 줄은 지금 동작(`insertIndent`·`indentLess`)으로 넘어간다. 목록 판정과 부모·앞 항목 찾기는 `@codemirror/language` 의 `ensureSyntaxTree` 로 얻은 마크다운 구문 트리(`ListItem`·`ListMark`·`BulletList`·`OrderedList`)로 한다.

**Tech Stack:** TypeScript, CodeMirror 6 (`@codemirror/state`·`view`·`language`·`lang-markdown`), vitest, Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-12-02-tote-notes-list-tab-indent-design.md`

## Global Constraints

- 한 단계 = 새 부모가 될 항목의 **내용 시작 열**까지(`-` 는 2칸, `1.` 은 3칸, `10.` 은 4칸). 들여쓰기 설정이 `tab` 이면 들일 때 탭 문자 하나를 넣는다.
- 번호를 다시 매기지 않는다.
- 목록이 아닌 줄과 마크다운이 아닌 문서의 Tab·⇧Tab 은 지금 동작 그대로다.
- 코드 블록(`FencedCode`·`CodeBlock`) 안은 목록 항목 안에 있어도 목록으로 보지 않는다.
- 한 번 누르면 트랜잭션 하나(되돌리기 한 번), `userEvent: "input.indent"` / `"delete.dedent"`.

## Review Focus

1. **목록 항목 안의 코드 블록**에서 Tab — 코드만 들여야지 항목 전체가 움직이면 안 된다. Task 1 시험 `skips code blocks`.
2. **하위 항목이 딸린 항목**을 들이고 낼 때 — 하위 항목이 같은 만큼 함께 움직여 구조가 유지된다. Task 1 시험 `moves the item's children with it`.
3. **들여쓰기 설정 「탭」 에서 ⇧Tab** — 탭 문자 하나가 4열이므로 공백 칸 수로 지우면 안 되고 탭을 지워야 한다. Task 1 시험 `outdents a tab-indented item`.
4. **같은 목록의 두 항목에 커서가 하나씩, 또는 한 선택이 부모와 자식을 함께 걸칠 때** — 자식이 두 번 움직이면 안 된다. Task 1 시험 `multiple cursors and a selection`.
5. **아직 파싱이 안 된 긴 문서** — 트리를 못 얻으면 `false` 로 넘겨 지금 동작을 따른다. 시험하지 않는다(재현이 비싸다). 리뷰에서 코드로 확인한다.

---

### Task 1: 목록 들이기·내기 명령

**Files:**

- Create: `src/editor/list-indent.ts`
- Test: `src/editor/list-indent.test.ts`

**Interfaces:**

- Produces: `export const listIndent: Command` 와 `export const listOutdent: Command` (`Command` 는 `@codemirror/view`). 목록이 아니면 `false`, 처리했으면 `true`.

- [ ] **Step 1: 실패하는 시험을 쓴다**

시험용 상태는 `EditorState.create({ doc, selection, extensions: [markdown(), indentUnit.of(unit)] })` 로 만든다. 커서 자리는 doc 안의 `|` 로 적고, 명령을 돌린 뒤 doc 과 커서를 `|` 로 다시 적어 비교하는 도우미 `press(command, doc, unit = "  ")` 를 둔다(`setup.test.ts` 의 `press` 처럼 `{ state, dispatch }` 를 넘긴다). 여러 커서는 `|` 여러 개, 선택은 `[` … `]` 로 적는다.

| 시험                                         | 명령                                 | 입력                        | 결과                                             |
| -------------------------------------------- | ------------------------------------ | --------------------------- | ------------------------------------------------ |
| `indents under the item before`              | Tab                                  | `- a\n- b\|`                | `- a\n  - b\|`                                   |
|                                              | Tab                                  | `1. a\n2. b\|`              | `1. a\n   2. b\|`                                |
|                                              | Tab                                  | `10. a\n11. b\|`            | `10. a\n    11. b\|`                             |
|                                              | Tab                                  | `- a\n- \|` (빈 항목)       | `- a\n  - \|`                                    |
|                                              | Tab                                  | `- [ ] a\n- [ ] b\|`        | `- [ ] a\n  - [ ] b\|`                           |
|                                              | Tab, 커서가 줄 가운데                | `- a\n- b\|c`               | `- a\n  - b\|c`                                  |
| `indents the first item by its own marker`   | Tab                                  | `1. a\|`                    | `   1. a\|`                                      |
| `indents with a tab when the setting is tab` | Tab, unit `"\t"`                     | `- a\n- b\|`                | `- a\n\t- b\|`                                   |
| `moves the item's children with it`          | Tab                                  | `- a\n- b\|\n  - c\n  more` | `- a\n  - b\|\n    - c\n    more`                |
|                                              | ⇧Tab                                 | `- a\n  - b\|\n    - c`     | `- a\n- b\|\n  - c`                              |
| `outdents to the parent's column`            | ⇧Tab                                 | `- a\n  - b\|`              | `- a\n- b\|`                                     |
|                                              | ⇧Tab                                 | `1. a\n   - b\|`            | `1. a\n- b\|`                                    |
| `outdents a tab-indented item`               | ⇧Tab, unit `"\t"`                    | `- a\n\t- b\|`              | `- a\n- b\|`                                     |
| `does nothing to a top-level item on ⇧Tab`   | ⇧Tab                                 | `- a\|`                     | `- a\|`, 반환값 `true`                           |
| `multiple cursors and a selection`           | Tab                                  | `- a\n- b\|\n- c\n- d\|`    | `- a\n  - b\|\n- c\n  - d\|`                     |
|                                              | Tab, 선택이 b·c 줄                   | `- a\n- [b\n- c]`           | `- a\n  - [b\n  - c]`                            |
|                                              | Tab, 선택이 부모 b 와 자식 c 를 걸침 | `- a\n- [b\n  - c]`         | `- a\n  - [b\n    - c]` (c 는 한 번만)           |
| `leaves other lines to the default`          | Tab                                  | `x\|`                       | 반환값 `false`, doc 그대로                       |
|                                              | Tab, 선택 첫 줄이 목록이 아님        | `[x\n- a]`                  | 반환값 `false`                                   |
| `skips code blocks`                          | Tab                                  | ` ```\n- a\|\n``` `         | 반환값 `false`                                   |
|                                              | Tab, 항목 안의 코드                  | `- a\n\n ```\n - b\|\n ```` | 반환값 `false`                                   |
| `is one transaction`                         | Tab                                  | `- a\n- b\|\n  - c`         | dispatch 한 번, `tr.isUserEvent("input.indent")` |

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm exec vitest run src/editor/list-indent.test.ts`
Expected: FAIL — `list-indent` 모듈이 없다.

- [ ] **Step 3: `src/editor/list-indent.ts` 에 `listIndent`·`listOutdent` 를 쓴다**

시그니처와 시험이 정하지 않는 알고리즘:

```
대상 항목 고르기 (두 명령 공통)
  ensureSyntaxTree(state, state.doc.length, 50) 이 null 이면 false.
  선택 범위마다, 그 범위가 걸친 줄마다:
    줄 첫 글자가 아닌 칸(없으면 줄 끝)에서 resolveInner(pos, 1) 로 시작해 위로 올라간다.
    FencedCode·CodeBlock 을 먼저 만나면 그 줄은 목록 아님. ListItem 을 먼저 만나면 그 항목.
  첫 범위의 첫 줄이 목록 아님이면 false.
  모인 항목 중 조상이 함께 모인 것은 뺀다(조상과 함께 움직인다).

열(column) 계산
  줄 앞 공백의 열은 탭을 state.tabSize 로 센다(countColumn).
  항목의 내용 시작 열 = ListMark 끝 열 + 뒤 공백 칸 수. 공백이 0 이거나 5 이상이면 + 1 (CommonMark).

listIndent: 항목마다
  앞 형제 = 같은 BulletList/OrderedList 안에서 이 항목 바로 앞의 ListItem.
  목표 열 = 앞 형제가 있으면 그 내용 시작 열, 없으면 이 항목의 들여쓰기 열 + 자기 글머리 너비.
  넣을 글 = indentUnit 이 "\t" 이면 "\t", 아니면 (목표 열 - 지금 열) 칸 공백.
  항목의 첫 줄부터 ListItem.to 가 든 줄까지, 빈 줄이 아닌 줄마다 줄 앞에 그 글을 넣는다.

listOutdent: 항목마다
  부모 = 이 항목을 담은 목록의 조상 ListItem. 없으면 아무 변경 없이 넘어간다(그래도 true).
  지울 열 = 지금 열 - 부모의 들여쓰기 열.
  같은 줄 범위의 줄마다 줄 앞 공백에서 그 열만큼을 지운다(탭은 tabSize 열. 공백이 모자라면 있는 만큼).

모든 변경을 트랜잭션 하나로 dispatch: scrollIntoView, userEvent "input.indent" / "delete.dedent".
```

- [ ] **Step 4: 시험이 통과하는지 본다**

Run: `pnpm exec vitest run src/editor/list-indent.test.ts`
Expected: PASS. 출력에서 실행된 시험 수가 0이 아닌지 확인한다.

- [ ] **Step 5: 포맷·린트 뒤 커밋**

```bash
pnpm exec oxfmt src/editor/list-indent.ts src/editor/list-indent.test.ts
pnpm exec oxlint src/editor/list-indent.ts src/editor/list-indent.test.ts
git add src/editor/list-indent.ts src/editor/list-indent.test.ts
git commit -m "feat(editor): indent and outdent markdown list items by their marker width"
```

---

### Task 2: Tab 키에 묶기

**Files:**

- Modify: `src/editor/setup.ts` (`zedKeymap`)
- Modify: `src/shortcuts/command-names.ts` (`NAMED`)
- Test: `src/editor/setup.test.ts`, `tests/e2e/editor-basics.spec.ts`

**Interfaces:**

- Consumes: Task 1 의 `listIndent`·`listOutdent`.

- [ ] **Step 1: 실패하는 시험을 쓴다**

`src/editor/setup.test.ts` 의 `describe("the indent setting")` 에 시험 하나를 더한다. `stateWith({ fileName: "a.md" }, "- a\n- b")` 와 `stateWith({ fileName: "a.txt" }, "- a\n- b")` 를 만들고, 커서를 끝에 둔 채 `editorKeymap` 에서 `key === "Tab"` 인 바인딩을 순서대로 `run` 해 `true` 가 나올 때까지 돌린다(키맵이 하는 일과 같다).

- `a.md` → `"- a\n  - b"`
- `a.txt` → `"- a\n- b  "` (지금 동작)

`tests/e2e/editor-basics.spec.ts` 에 `test("Tab nests a markdown list item under the one before")` 를 더한다. 「Tab puts in the indent…」 시험처럼 `window.__tote.app.view` 에 `"- a\n- b"` 를 넣고 커서를 끝에 둔 뒤 Tab 을 누르면 `text(page)` 가 `"- a\n  - b"`, ⇧Tab 을 누르면 `"- a\n- b"` 다. 열린 메모가 마크다운인지 확인하고, 아니면 그 파일의 `memos` 고정 데이터에서 `.md` 메모를 연다.

- [ ] **Step 2: 시험이 실패하는지 본다**

Run: `pnpm exec vitest run src/editor/setup.test.ts`
Expected: FAIL — `a.md` 가 `"- a\n- b  "` 로 나온다.

- [ ] **Step 3: 묶는다**

`zedKeymap` 의 `{ key: "Tab", run: insertIndent, shift: indentLess }` **바로 앞에** `{ key: "Tab", run: listIndent, shift: listOutdent }` 를 둔다. `NAMED` 에 `listIndent`·`listOutdent` 를 더한다(`command-names.test.ts` 의 「names every command the editor keymap binds」 가 요구한다).

- [ ] **Step 4: 시험이 통과하는지 본다**

Run: `pnpm exec vitest run src/editor src/shortcuts`
Expected: PASS, 실행 수가 0이 아님.

Run: `docs/guides/development.md` 에 적힌 방법으로 `tests/e2e/editor-basics.spec.ts` 만 돌린다.
Expected: PASS.

- [ ] **Step 5: 설계 문서의 「따르는 것」 갱신, 포맷·린트 뒤 커밋**

`docs/superpowers/specs/2026-11-14-tote-notes-editor-basics-design.md` 68행의 Tab 설명 끝에 「마크다운 목록 항목에서는 `listIndent`·`listOutdent` 가 먼저 받는다(`2026-12-02-tote-notes-list-tab-indent-design.md`)」 를 붙인다.

```bash
pnpm exec oxfmt src/editor/setup.ts src/editor/setup.test.ts src/shortcuts/command-names.ts tests/e2e/editor-basics.spec.ts docs/superpowers/specs/2026-11-14-tote-notes-editor-basics-design.md
pnpm exec oxlint src/editor src/shortcuts tests/e2e/editor-basics.spec.ts
git add src/editor/setup.ts src/editor/setup.test.ts src/shortcuts/command-names.ts tests/e2e/editor-basics.spec.ts docs/superpowers/specs/2026-11-14-tote-notes-editor-basics-design.md
git commit -m "feat(editor): Tab and Shift-Tab change a markdown list item's depth"
```
