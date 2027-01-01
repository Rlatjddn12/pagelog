// 앱에 내장되는 "동기화된 소스 해시"를 다시 만든다.
//
// 앱은 열릴 때마다 GitHub main의 같은 파일들을 받아 해시를 비교한다.
// 다르면 다른 에이전트·사람이 고친 새 버전이 있는 것으로 보고 업데이트
// 배너를 띄운다. 그래서 앱 소스를 고친 뒤에는 빌드·커밋 전에 반드시
// 이 스크립트를 실행해야 한다:
//
//   node scripts/update-synced-version.mjs
//
// (bun scripts/update-synced-version.mjs 도 된다. 의존성은 없다.)

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// 앱 동작을 바꾸는 파일만 본다. README·CONTRIBUTING·docs 소개 페이지처럼
// 문서만 바뀐 커밋으로는 업데이트 배너를 띄우지 않는다.
// server/src/syncedVersion.ts(생성 파일 자체)는 자기 참조가 되므로 제외한다.
const WATCHED_FILES = [
  "client/index.html",
  "client/src/App.tsx",
  "client/src/BookPile.tsx",
  "client/src/Confetti.tsx",
  "client/src/Hyperlapse.tsx",
  "client/src/Leaderboard.tsx",
  "client/src/ReadingNow.tsx",
  "client/src/ReadingTimer.tsx",
  "client/src/Scanner.tsx",
  "client/src/api.ts",
  "client/src/globals.d.ts",
  "client/src/isbn.ts",
  "client/src/main.tsx",
  "client/src/platform.ts",
  "client/src/recognizers.ts",
  "client/src/theme.css",
  "server/src/actions.ts",
  "server/src/schema.ts",
  "space.json",
  "tsconfig.base.json",
  "client/tsconfig.json",
  "server/tsconfig.json",
  "drizzle/0001_initial.sql",
  "drizzle/0002_reading_records_schema.sql",
  "drizzle/0003_add_language_category_current_page.sql",
  "drizzle/0004_add_reading_sessions_timer.sql",
  "drizzle/0005_add_hyperlapses.sql",
  "drizzle/meta/_journal.json",
  "scripts/update-synced-version.mjs",
];

const hashes = {};
for (const path of WATCHED_FILES) {
  const bytes = readFileSync(join(root, path));
  hashes[path] = createHash("sha256").update(bytes).digest("hex");
}

const body = `// 자동 생성 파일 — 직접 고치지 마세요.
// scripts/update-synced-version.mjs 가 앱 소스 파일들의 SHA-256 해시를 적습니다.
// 앱은 열릴 때 GitHub main(Rlatjddn12/pagelog)의 같은 파일과 비교해
// 새 버전이 있는지 확인합니다. 소스를 고친 뒤에는 빌드·커밋 전에
// \`node scripts/update-synced-version.mjs\` 를 실행해 이 파일을 갱신하세요.

export const SYNCED_FILE_HASHES: Record<string, string> = ${JSON.stringify(hashes, null, 2)};
`;

writeFileSync(join(root, "server/src/syncedVersion.ts"), body);
console.log(`syncedVersion.ts 갱신 완료 (${WATCHED_FILES.length}개 파일)`);
