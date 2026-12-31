# 페이지로그 — Claude Code 작업 안내

이 저장소는 Muse 에이전트와 Claude Code가 함께 수정한다.
공통 규칙은 아래 파일을 따른다.

@CONTRIBUTING.md

## Claude Code가 추가로 지킬 것

- 매 작업 요청마다 파일을 고치기 전에 `git fetch origin`을 하고
  `git log HEAD..origin/main --oneline`으로 새 커밋을 확인한다.
  있으면 변경 내용을 읽고 합친 뒤 시작하고, 무엇이 바뀌었는지 사용자에게 알린다.
- 작업을 마치면 커밋·푸시한다. 세션에 지정된 작업 브랜치가 있으면 `main`에 직접
  푸시하지 말고 그 브랜치에서 PR을 만든다.
- 화면을 고치면 `web/`에서 `bun run typecheck && bun run build && bun run test`로 확인한다.
- Muse 미니앱은 Muse 안에서만 돌아가므로 여기서 실행할 수 없다. 실행해 확인한 것처럼
  말하지 말고, Muse에서 확인할 항목을 PR에 적는다.
