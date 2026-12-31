// 만들어진 web/dist를 실제 브라우저로 끝까지 써 본다: bun run build && node test/e2e.mjs
// 외부 책 정보는 정해진 응답으로 바꿔, 네트워크 상태와 상관없이 같은 결과를 확인한다.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { chromium, devices } from "playwright";

const dist = new URL("../dist/", import.meta.url).pathname;
const shots = process.env.SHOTS ?? new URL("../.build/shots/", import.meta.url).pathname;
mkdirSync(shots, { recursive: true });
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png" };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/pagelog\//, "");
  try {
    const body = readFileSync(join(dist, path || "index.html"));
    res.writeHead(200, { "content-type": TYPES[extname(path || "index.html")] ?? "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(0);
const url = `http://localhost:${server.address().port}/pagelog/`;

// 카메라 대신 비스듬한 바코드가 찍힌 영상을 넣어 실시간 스캔을 확인한다.
const video = new URL("./fixtures/camera.mjpeg", import.meta.url).pathname;
const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${video}`],
});
const context = await browser.newContext({ ...devices["iPhone 13"], defaultBrowserType: undefined, locale: "ko-KR" });
await context.addInitScript(() => {
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = (c) =>
    window.__camera ? real(c) : Promise.reject(new DOMException("off", "NotFoundError"));
});
const page = await context.newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

const cover = readFileSync(join(dist, "icon-192.png"));
await context.route(/kyobobook|covers\.openlibrary/, (r) =>
  r.fulfill({ body: cover, contentType: "image/png", headers: { "access-control-allow-origin": "*" } }));
await context.route(/openlibrary\.org\/api/, (r) => {
  const isbn = /ISBN:(\d+)/.exec(decodeURIComponent(r.request().url()))[1];
  const body = isbn === "9780140328721"
    ? { [`ISBN:${isbn}`]: { title: "Fantastic Mr. Fox", authors: [{ name: "Roald Dahl" }], number_of_pages: 96 } }
    : {};
  return r.fulfill({ json: body, headers: { "access-control-allow-origin": "*" } });
});
await context.route(/aladin\.co\.kr\/ttb/, (r) => {
  const q = new URL(r.request().url()).searchParams;
  assert.equal(q.get("ttbkey"), "ttbtest");
  const item = { title: "아몬드", author: "손원평 (지은이)", publisher: "창비", isbn13: q.get("ItemId"), categoryName: "국내도서>청소년>청소년 소설", subInfo: { itemPage: 263 } };
  return r.fulfill({ contentType: "text/javascript", body: `${q.get("callback")}(true, ${JSON.stringify({ item: [item] })})` });
});
await context.route(/fonts\.googleapis|jsdelivr/, (r) => r.continue().catch(() => {}));

const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) });
const step = async (name, run) => {
  await run();
  console.log(`✓ ${name}`);
};
const openScanner = () => page.getByRole("button", { name: "바코드 찍고 책장에 꽂기" }).click();
async function typeIsbn(isbn) {
  await openScanner();
  await page.getByLabel("ISBN 직접 입력").fill(isbn);
  await page.getByRole("button", { name: "찾기", exact: true }).click();
}
const save = () => page.getByRole("button", { name: "책장에 꽂기", exact: true }).click();

try {
  await step("첫 화면에서 책장 만들기", async () => {
    await page.goto(url);
    await page.getByLabel("누구의 책장인가요?").fill("테스트");
    await shot("1-welcome");
    await page.getByRole("button", { name: "책장 만들기" }).click();
    await page.getByText("첫 책을 기다리는 중").waitFor();
    await shot("2-empty");
  });

  await step("영어책 조회, 저장, 배지 축하", async () => {
    await typeIsbn("9780140328721");
    await page.getByText("OpenLibrary에서 찾았어요").waitFor();
    assert.equal(await page.getByLabel("제목", { exact: true }).inputValue(), "Fantastic Mr. Fox");
    await shot("3-confirm");
    await save();
    await page.getByRole("heading", { name: /배지 획득/ }).waitFor();
    await page.waitForTimeout(700);
    await shot("4-badge");
    await page.getByRole("button", { name: "좋아!" }).click();
    await page.getByRole("heading", { name: /배지 획득/ }).waitFor({ state: "hidden" });
  });

  await step("정보가 없으면 표지만 보고 제목 적기", async () => {
    await typeIsbn("89-364-3426-8");
    await page.getByRole("heading", { name: "제목을 적어 주세요" }).waitFor();
    await page.getByText("표지는 찾았어요").waitFor();
    await page.getByLabel("제목", { exact: true }).fill("직접 적은 책");
    await save();
    await page.getByRole("button", { name: "직접 적은 책 기록 보기" }).waitFor();
  });

  await step("잘못된 10자리 ISBN은 거른다", async () => {
    await typeIsbn("89-364-3426-7");
    await page.getByText("한 자리가 다른 것 같아요").waitFor();
    await page.getByRole("button", { name: "스캔 닫기" }).click();
  });

  await step("알라딘 키를 넣으면 한글책 정보가 채워진다", async () => {
    await page.getByRole("button", { name: "백업과 설정" }).click();
    await page.getByLabel("알라딘 키").fill("ttbtest");
    await page.getByRole("button", { name: "저장", exact: true }).click();
    await page.getByText("저장했어요").waitFor();
    await shot("5-settings");
    await page.getByRole("button", { name: "닫기" }).click();
    await typeIsbn("9791198363503");
    await page.getByText("알라딘에서 찾았어요").waitFor();
    assert.equal(await page.getByLabel("저자", { exact: true }).inputValue(), "손원평");
    assert.equal(await page.getByLabel("쪽수").inputValue(), "263");
    await save();
    await page.getByRole("button", { name: "아몬드 기록 보기" }).waitFor();
  });

  for (const [mode, file, title] of [["바코드", "barcode", "바코드 사진"], ["ISBN 숫자", "isbn-text", "ISBN 숫자 사진"]]) {
    await step(`${title}으로 찾기`, async () => {
      await openScanner();
      await page.getByRole("button", { name: mode, exact: true }).click();
      if (file === "isbn-text") await shot("6-scanner-text");
      await page.getByLabel("사진 올리기").setInputFiles(new URL(`./fixtures/${file}.png`, import.meta.url).pathname);
      await page.getByRole("heading", { name: /이 책이 맞나요|제목을 적어/ }).waitFor({ timeout: 20000 });
      assert.match(await page.locator("body").innerText(), /이미 있는 책/);
      await page.getByRole("button", { name: "닫기" }).last().click();
    });
  }

  await step("카메라 실시간 스캔", async () => {
    await page.evaluate(() => { window.__camera = true; });
    await openScanner();
    await page.waitForTimeout(400);
    await shot("6-scanner-live");
    await page.getByText("이미 있는 책이에요").waitFor({ timeout: 15000 });
    await page.getByRole("button", { name: "닫기" }).last().click();
  });

  await step("새로고침해도 남아 있고, 백업·삭제·복원이 된다", async () => {
    await page.reload();
    await page.getByText("3권 ·").waitFor();
    await page.getByRole("button", { name: "책더미 톡 치기" }).click();
    await page.waitForTimeout(1200);
    await page.getByLabel("읽은 만큼 쌓인 책더미").scrollIntoViewIfNeeded();
    await shot("7-pile");
    await page.getByRole("button", { name: "백업과 설정" }).click();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "백업 파일 저장" }).click()]);
    const file = await download.path();
    assert.ok(!readFileSync(file, "utf8").includes("ttbtest"), "백업에 키가 들어가면 안 된다");
    await page.getByRole("button", { name: "닫기" }).click();
    await page.getByRole("button", { name: "아이 관리" }).click();
    await page.getByRole("button", { name: "테스트 삭제" }).click();
    await page.getByRole("button", { name: "지우기", exact: true }).click();
    await page.getByText("누구의 책장인가요?").waitFor();
    await page.getByLabel("백업 파일").setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("{}") });
    await page.getByText("파일이 손상됐어요").waitFor();
    await page.getByLabel("백업 파일").setInputFiles({ name: "b.json", mimeType: "application/json", buffer: readFileSync(file) });
    await page.getByText("테스트의 기록 3권을 불러올까요?").waitFor();
    await page.getByRole("button", { name: "불러오기", exact: true }).click();
    await page.getByText("3권 ·").waitFor();
  });
  assert.deepEqual(errors, []);
  console.log("모두 통과");
} catch (error) {
  await shot("failed");
  console.error(errors);
  throw error;
} finally {
  await browser.close();
  server.close();
}
