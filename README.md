# 페이지로그 (PageLog)

책 바코드를 찍으면 읽은 책이 기록되는 아이 독서 기록 미니앱입니다.
앤틱한 서점 분위기의 화면에서, 읽은 책이 책장에 꽂히듯 쌓입니다.

## 주요 기능

- **바코드 스캔** — 책 뒤 ISBN 바코드를 카메라로 찍어 바로 기록
- **책 정보 자동 조회** — 알라딘에서 먼저 찾고, 없으면 교보문고 · Google Books ·
  OpenLibrary · 네이버 도서까지 찾아 제목 · 저자 · 출판사 · 쪽수 · 표지를 채움
  (원서처럼 국내 서점에 정보가 없는 책도 직접 입력해 기록 가능)
- **아이별 기록** — 아이 프로필마다 따로 관리, 읽음 / 읽는 중 / 읽고 싶음 상태 구분
- **진행 쪽수** — 읽는 중인 책은 지금까지 읽은 쪽수를 저장하고, 마지막 쪽에 닿으면 완독 처리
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

## 배포 (GitHub Pages)

- `docs/`의 소개 페이지를 GitHub Pages로 배포할 수 있게 준비해 두었습니다.
  최초 1회, 저장소 **Settings → Pages → Build and deployment**에서
  Source를 **Deploy from a branch**, Branch를 **main / docs**로 선택하면
  `https://rlatjddn12.github.io/pagelog/` 에 배포됩니다.
  (GitHub Actions 워크플로 파일은 Muse GitHub 앱에 workflows 권한이 없어
  저장소에 올리지 못했습니다. 브랜치 배포 방식이면 워크플로 없이 동작합니다.)
- 앱 본체는 독서 기록 저장과 책 정보 조회에 Muse 서버가 필요해, 정적 호스팅인
  GitHub Pages만으로는 동작하지 않습니다. 그래서 Pages에는 소개 페이지를 올립니다.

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
