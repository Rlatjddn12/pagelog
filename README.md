# 페이지로그 (PageLog)

책 바코드를 찍으면 읽은 책이 기록되는 아이 독서 기록 미니앱입니다.
앤틱한 서점 분위기의 화면에서, 읽은 책이 책장에 꽂히듯 쌓입니다.

## 주요 기능

- **바코드 스캔** — 책 뒤 ISBN 바코드를 카메라로 찍어 바로 기록
- **책 정보 자동 조회** — 알라딘에서 먼저 찾고, 없으면 교보문고 · Google Books ·
  OpenLibrary · 네이버 도서까지 찾아 제목 · 저자 · 출판사 · 쪽수 · 표지를 채움
  (원서처럼 국내 서점에 정보가 없는 책도 직접 입력해 기록 가능)
- **아이별 기록** — 아이 프로필마다 따로 관리, 읽음 / 읽는 중 / 읽고 싶음 상태 구분
- **진행 쪽수** — 읽는 중인 책은 첫 화면에서 바로 지금까지 읽은 쪽수를 적고, 마지막 쪽에 닿으면 완독 처리
- **읽은 쪽수 순위표** — 가족이 두 명 이상이면 첫 화면에서 세로 막대그래프로 비교
- **별점과 메모** — 책마다 별점과 한줄 메모
- **분류** — 한글책 / 영어책 구분과 분야(과학, 이야기·문학 등) 자동 분류
- **최신 버전 확인** — 앱을 열 때마다 이 저장소 `main`과 비교해, 다른
  에이전트·사람이 고친 새 버전이 있으면 업데이트 배너를 띄움. 배너의
  버튼을 누르거나 Muse에게 "업데이트 해"라고 말하면 최신 소스를 받아
  앱에 반영함

## 기술 구성

TypeScript로 만든 Muse 웹 아티팩트(미니앱)입니다.

| 영역 | 구성 |
| --- | --- |
| 클라이언트 | React + Tailwind CSS (`client/`) |
| 바코드 인식 | ZXing (`client/src/Scanner.tsx`) |
| 서버 | 타입이 있는 서버 액션 (`server/src/actions.ts`) |
| 데이터 | SQLite + Drizzle ORM (`server/src/schema.ts`, `drizzle/`) |
| 표지 이미지 | 조회 시 내려받아 앱 저장소에 보관 |

## 구조

```
client/src/App.tsx      화면 전체 (책장, 기록, 통계)
client/src/Scanner.tsx  ISBN 바코드 스캐너
client/src/theme.css    앤틱 서점 테마
server/src/actions.ts   책 조회 · 기록 저장 등 서버 액션
server/src/schema.ts    아이 · 책 · 독서 기록 스키마
drizzle/                DB 마이그레이션
```

## 웹앱 (GitHub Pages)

`web/`은 Muse 없이 누구나 브라우저에서 쓰는 버전입니다. 화면(`client/`)과 저장
규칙(`server/`, `drizzle/`)은 Muse 앱과 같은 파일을 쓰고, Muse 서버가 하던 일만
브라우저용으로 바꿨습니다.

- 기록과 표지는 쓰는 기기의 브라우저에 저장됩니다. 앱 아래 **백업과 설정**에서
  **가족 책장**을 만들면 가족 코드를 넣은 기기끼리 자동으로 맞춰집니다(Supabase,
  `web/src/sync.ts`와 `supabase/`). 인터넷이 없을 때 한 기록은 연결되면 합쳐집니다.
- Muse 안의 앱은 저장소가 따로라서 가족 책장과 맞춰지지 않습니다.
- 한글책 정보는 국립중앙도서관 공개 데이터(`supabase/functions/book-lookup`), 외국 원서는
  OpenLibrary, 표지는 교보문고에서 찾습니다. 키는 필요 없습니다. 알라딘 Open API는
  2026년 10월 30일에 종료되어 쓰지 않습니다.
- 바코드가 없는 책은 스캔 화면의 **ISBN 숫자** 모드로 찍습니다.

```bash
cd web
bun install
bun run typecheck
bun run build      # web/dist
bun run test       # 실제 브라우저로 확인 (Playwright 필요)
```

`main`에 합쳐지면 `.github/workflows/pages.yml`이 배포합니다. 최초 1회 저장소
**Settings → Pages → Source**를 **GitHub Actions**로 선택해야 합니다.
주소는 앱 `https://rlatjddn12.github.io/pagelog/`, 소개 `/pagelog/about/`(원본 `docs/`)입니다.

## 작업 규칙

여러 에이전트·사람이 함께 수정할 수 있어, **작업 시작 전에 원격 `main`의
새 커밋을 먼저 확인**하고 최신 상태에 맞춘 뒤 작업합니다.
사용자가 "업데이트 해"라고 말하면 그때마다 이 저장소의 최신 소스를 받아
Muse 안의 앱에 반영합니다.
자세한 규칙은 [CONTRIBUTING.md](CONTRIBUTING.md)를 보세요.

## 참고

- 이 저장소는 Muse 안에서 동작하는 앱의 소스 백업입니다. 의존성 설치와 빌드는
  Muse 환경이 관리하므로, 저장소만으로는 바로 실행되지 않습니다.
- 독서 기록 데이터와 표지 이미지는 앱 안에 저장되며 이 저장소에는 포함되지 않습니다.
- 앱이 수정될 때마다 이 저장소에 커밋으로 반영됩니다.
