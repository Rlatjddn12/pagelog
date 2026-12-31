// GitHub Pages용 웹앱 빌드: bun run build → web/dist
//
// client/와 server/의 원본을 .build/로 복사해 묶는다. 원본 폴더에 node_modules나
// 설정 파일을 만들지 않으므로 Muse 쪽 빌드에는 영향을 주지 않는다.
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import tailwind from "bun-plugin-tailwind";

const web = import.meta.dir;
process.chdir(web); // sdk/fields.ts가 이 위치를 기준으로 .build를 찾는다.
const root = join(web, "..");
const build = join(web, ".build");
const dist = join(web, process.argv.includes("--preview") ? "dist-preview" : "dist");

await rm(build, { recursive: true, force: true });
await mkdir(build, { recursive: true });
await cp(join(root, "client/src"), join(build, "client/src"), { recursive: true });
await cp(join(root, "server/src"), join(build, "server/src"), { recursive: true });
await cp(join(web, "src"), join(build, "web"), { recursive: true });
await cp(join(web, "index.html"), join(build, "index.html"));

// 마이그레이션은 Muse와 같은 파일을 순서대로 쓴다.
const journal = JSON.parse(await readFile(join(root, "drizzle/meta/_journal.json"), "utf8")) as {
  entries: { idx: number; tag: string }[];
};
const tags = journal.entries.sort((a, b) => a.idx - b.idx).map((e) => e.tag);
const files = (await readdir(join(root, "drizzle"))).filter((f) => f.endsWith(".sql"));
const missing = files.filter((f) => !tags.includes(f.replace(/\.sql$/, "")));
if (missing.length > 0) throw new Error(`_journal.json에 없는 마이그레이션: ${missing.join(", ")}`);
const migrations = await Promise.all(
  tags.map((tag) => readFile(join(root, "drizzle", `${tag}.sql`), "utf8")),
);
await writeFile(
  join(build, "web/migrations.ts"),
  `export const migrations: string[] = ${JSON.stringify(migrations, null, 2)};\n`,
);

await writeFile(
  join(build, "tsconfig.json"),
  JSON.stringify({
    extends: "../../tsconfig.base.json",
    compilerOptions: {
      lib: ["ES2022", "DOM", "DOM.Iterable"],
      jsx: "react-jsx",
      types: ["bun"],
      incremental: false,
      tsBuildInfoFile: null,
    },
    include: ["client/src", "server/src", "web"],
  }),
);

if (!process.argv.includes("--prepare")) {
  await rm(dist, { recursive: true, force: true });
  const result = await Bun.build({
    entrypoints: [join(build, "index.html")],
    outdir: dist,
    minify: true,
    // GitHub Pages는 /pagelog/ 아래에서 열리므로 상대 경로를 쓴다.
    publicPath: "./",
    define: {
      "process.env.NODE_ENV": '"production"',
      // bun build.ts --preview: 예시 책이 든 미리보기용
      "process.env.PAGELOG_PREVIEW": process.argv.includes("--preview") ? '"1"' : '"0"',
    },
    plugins: [tailwind],
  });
  for (const log of result.logs) console.warn(log);
  if (!result.success) process.exit(1);
  await cp(join(web, "public"), dist, { recursive: true });
  // public/의 파일을 가리키는 태그는 번들러가 이름을 바꾸지 않도록 마지막에 넣는다.
  const page = join(dist, "index.html");
  const html = await readFile(page, "utf8");
  await writeFile(
    page,
    html.replace(
      "</title>",
      `</title>
    <link rel="manifest" href="./manifest.webmanifest">
    <link rel="icon" href="./icon.svg" type="image/svg+xml">
    <link rel="apple-touch-icon" href="./icon-180.png">`,
    ),
  );
  await cp(join(web, "node_modules/sql.js/dist/sql-wasm-browser.wasm"), join(dist, "sql-wasm-browser.wasm"));
  await cp(join(web, "node_modules/zxing-wasm/dist/reader/zxing_reader.wasm"), join(dist, "zxing_reader.wasm"));
  // 숫자 읽기(OCR)는 용량이 커서 그 모드를 처음 켤 때만 내려받는다.
  const ocr = join(dist, "ocr");
  await cp(join(web, "node_modules/tesseract.js/dist/worker.min.js"), join(ocr, "worker.min.js"));
  await cp(
    join(web, "node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"),
    join(ocr, "eng.traineddata.gz"),
  );
  const core = join(web, "node_modules/tesseract.js-core");
  for (const file of await readdir(core)) {
    if (file.endsWith("lstm.wasm.js")) await cp(join(core, file), join(ocr, file));
  }
  await cp(join(root, "docs"), join(dist, "about"), { recursive: true });
  console.log("web/dist 빌드 완료");
}
