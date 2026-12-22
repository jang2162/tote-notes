# 이 프로젝트의 릴리스

## 매 릴리스는 버전 커밋을 main 에 직접 push → CI 와 시험 실행 통과 확인 → 태그 하나 push 순서로 한다

바꾸는 절: `github-release/00-release-flow.md` 「매 릴리스는 버전 커밋 → main 병합 → CI 통과 확인 → 태그 하나 push 순서로 한다」

릴리스 커밋은 PR 없이 `main` 에 직접 push 한다. 대신 태그를 만들기 전에 릴리스 워크플로의 시험 실행(dry-run)을 손으로 한 번 돌린다. 명령 전체는 `docs/guides/release-macos.md` 「버전 올리고 릴리스하기」 절.

1. 버전 원천을 올린다(`pnpm version:set X.Y.Z`). 같은 커밋에 **버전을 글자로 품은 다른 파일**(테스트 단언, 코드의 버전 상수, CHANGELOG 의 `Unreleased` → `X.Y.Z` 절, 번역본의 `source:` 줄)도 올린다. `git grep -n '<옛 버전>'` 으로 찾는다.
2. 태그 전에 로컬에서 전체 테스트를 돌린다.
3. 버전 커밋을 `main` 에 직접 push 한다.
4. main 의 그 커밋에서 CI 가 초록인지 본다.
5. 같은 커밋에서 시험 실행을 돌려 통과를 본다. 서명·공증·공개 없이 빌드와 산출물 검사만 한다.
   ```bash
   gh workflow run release-macos.yml --ref main
   gh run list --workflow release-macos.yml --event workflow_dispatch --commit <main 의 커밋>   # 실행 ID. 잠시 뒤에 나온다
   gh run watch <실행 ID> --exit-status
   ```
6. 태그를 그 커밋에 달고 **그 태그 하나만** 민다.
   ```bash
   git tag vX.Y.Z <main 의 커밋> && git push origin vX.Y.Z
   ```
7. 실행을 끝까지 지켜보고 「결과 확인」 절대로 본다.

- **Why:** 직접 push 하면 PR 에서 저절로 도는 dry-run 을 타지 않는다. 시험 실행을 빼면 새 버전의 universal 빌드와 산출물 검사가 태그를 민 뒤에야 처음 돌고, 거기서 떨어지면 태그를 지우고 다시 밀어야 한다. 테스트가 버전 문자열을 단언하는데 그것만 빠뜨려도 같다. 그리고 `git push --tags` 처럼 한 번에 태그를 셋 넘게 밀면 GitHub 이 태그 이벤트를 만들지 않아 **아무 일도 일어나지 않고 실패 기록도 남지 않는다.** 미러 원격에 밀어도 마찬가지로 조용하다.
- **How to apply:** 시험 실행은 `--ref` 브랜치의 맨 끝 커밋을 빌드한다. `--commit` 으로 찾은 실행이 없으면 다른 커밋이 돈 것이니, 태그를 달 커밋이 아직 `main` 의 끝인지 본다. 시험 실행이 떨어지면 태그를 만들지 않고, 고친 커밋을 `main` 에 올려 4부터 다시 한다. `git push --follow-tags` 는 새 태그가 하나일 때만 쓴다. 원격이 여럿이면 GitHub 원격 이름을 명시한다.
