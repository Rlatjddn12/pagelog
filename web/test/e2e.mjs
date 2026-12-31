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
async function useLibrary(target) {
  if (process.env.LIVE) return;
  await target.route(/functions\/v1\/book-lookup/, (r) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers });
    const isbn = new URL(r.request().url()).searchParams.get("isbn");
    const book = isbn === "9791198363503"
      ? { title: "아몬드", author: "손원평", publisher: "다즐링", pages: 307, category: "이야기·문학" }
      : null;
    return r.fulfill({ json: { book }, headers });
  });
}
await useLibrary(context);
await context.route(/fonts\.googleapis|jsdelivr/, (r) => r.continue().catch(() => {}));

// 가족 책장 서버. LIVE=1이면 진짜 Supabase를 쓰고, 아니면 같은 규칙의 가짜를 쓴다.
const families = new Map();
const calls = {
  family_create: (a) => (families.set(a.p_code, { version: 1, db: a.p_db, covers: {} }), 1),
  family_pull: (a) => {
    const f = families.get(a.p_code);
    return f ? [{ version: f.version, db: f.version === a.p_known ? null : f.db }] : [];
  },
  family_push: (a) => {
    const f = families.get(a.p_code);
    if (!f || f.version !== a.p_expected) return null;
    f.db = a.p_db;
    return ++f.version;
  },
  family_put_cover: (a) => ((families.get(a.p_code).covers[a.p_key] ??= { type: a.p_type, data: a.p_data }), true),
  family_get_cover: (a) => [families.get(a.p_code).covers[a.p_key]].filter(Boolean),
};
const offline = new Set();
async function setOffline(target, off) {
  if (off) offline.add(target);
  else offline.delete(target);
  await target.setOffline(off);
}
async function useFamilyServer(target) {
  if (process.env.LIVE) return;
  await target.route(/supabase\.co\/rest/, (r) => {
    // 가로챈 요청은 setOffline을 따르지 않으므로 직접 끊는다.
    if (offline.has(target)) return r.abort("internetdisconnected");
    const name = new URL(r.request().url()).pathname.split("/").pop();
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers });
    return r.fulfill({ json: calls[name](r.request().postDataJSON()), headers });
  });
}
await useFamilyServer(context);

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
const save = async () => {
  await page.getByRole("radio", { name: "다 읽었어요" }).click();
  await page.getByRole("button", { name: "책장에 꽂기", exact: true }).click();
};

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

  await step("한글책 정보가 국립중앙도서관에서 채워진다", async () => {
    await page.getByRole("button", { name: "백업과 설정" }).click();
    await shot("5-settings");
    await page.getByRole("button", { name: "닫기" }).click();
    await typeIsbn("9791198363503");
    await page.getByText("국립중앙도서관에서 찾았어요").waitFor();
    assert.equal(await page.getByLabel("저자", { exact: true }).inputValue(), "손원평");
    assert.equal(await page.getByLabel("쪽수").inputValue(), "307");
    await save();
    await page.getByRole("button", { name: "아몬드 기록 보기" }).waitFor();
    await page.getByRole("button", { name: "좋아!" }).click(); // 분야가 채워져 새 배지를 받는다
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
    await page.getByText("다 읽은 책 3권").waitFor();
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
    await page.getByText("다 읽은 책 3권").waitFor();
  });
  await step("읽던 책은 완독으로 세지 않고, 쪽수를 이어서 적는다", async () => {
    await typeIsbn("9791161571188");
    await page.getByLabel("제목", { exact: true }).fill("읽던 책");
    await page.getByRole("button", { name: "책장에 꽂기", exact: true }).click();
    await page.getByText("다 읽었는지, 읽는 중인지 골라 주세요").waitFor();
    await page.getByRole("radio", { name: "읽는 중" }).click();
    await page.getByLabel("쪽수", { exact: true }).fill("200");
    await page.getByLabel("지금까지 읽은 쪽수").fill("50");
    await page.waitForTimeout(300);
    await shot("10-reading-save");
    await page.getByRole("button", { name: "책장에 꽂기", exact: true }).click();
    await page.getByText("다 읽은 책 3권 · 읽는 중 1권").waitFor();
    const now = page.getByRole("region", { name: /읽는 중인 책 1권/ });
    await now.getByText("25%").waitFor();
    await now.getByLabel("읽던 책 지금까지 읽은 쪽수").fill("120");
    await now.getByRole("button", { name: "쪽수 저장" }).click();
    await now.getByText("60%").waitFor();
    await page.waitForTimeout(1200);
    await now.scrollIntoViewIfNeeded();
    await shot("11-reading-now");
    // 마지막 쪽을 적으면 완독이 되고, 잘못 완독한 책은 되돌릴 수 있다
    await now.getByLabel("읽던 책 지금까지 읽은 쪽수").fill("200");
    await now.getByRole("button", { name: "쪽수 저장" }).click();
    await page.getByText("다 읽은 책 4권").waitFor();
    await page.waitForTimeout(1700);
    const party = page.getByRole("button", { name: "좋아!" });
    if (await party.isVisible()) await party.click();
    await page.getByRole("button", { name: "읽던 책 기록 보기" }).click();
    await page.getByRole("button", { name: /아직 다 안 읽었어요/ }).click();
    await page.getByLabel("지금까지 읽은 쪽수").fill("90");
    await page.getByRole("button", { name: /저장|수정/ }).last().click();
    await page.getByText("다 읽은 책 3권 · 읽는 중 1권").waitFor();
  });

  await step("가족 책장: 두 기기가 합쳐지고 서로 맞춰진다", async () => {
    await page.getByRole("button", { name: "백업과 설정" }).click();
    await page.getByRole("button", { name: "가족 책장 만들기" }).click();
    const code = await page.getByTestId("family-code").innerText();
    if (process.env.LIVE) console.log("가족 코드", code);
    await shot("8-family");
    await page.getByRole("button", { name: "닫기" }).click();
    await page.getByText("가족 책장과 맞춰졌어요").waitFor();

    // 이미 기록이 있는 두 번째 폰
    const other = await browser.newContext({ ...devices["Pixel 7"], defaultBrowserType: undefined, locale: "ko-KR" });
    await useFamilyServer(other);
    await other.route(/kyobobook|openlibrary|book-lookup/, (r) => r.abort());
    // 가짜 카메라가 바코드를 먼저 읽어 직접 입력을 가로채지 않게 끈다
    await other.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("off", "NotAllowedError"));
    });
    const phone = await other.newPage();
    phone.setDefaultTimeout(8000);
    phone.on("pageerror", (e) => errors.push(e.message));
    const write = async (target, isbn, title) => {
      await target.getByRole("button", { name: "바코드 찍고 책장에 꽂기" }).click();
      await target.getByLabel("ISBN 직접 입력").fill(isbn);
      await target.getByRole("button", { name: "찾기", exact: true }).click();
      await target.getByLabel("제목", { exact: true }).fill(title);
      await target.getByRole("radio", { name: "다 읽었어요" }).click();
      await target.getByRole("button", { name: "책장에 꽂기", exact: true }).click();
      await target.getByRole("button", { name: `${title} 기록 보기` }).waitFor();
      await target.waitForTimeout(1700);
      const party = target.getByRole("button", { name: "좋아!" });
      if (await party.isVisible()) await party.click();
    };
    await phone.goto(url);
    await phone.getByLabel("누구의 책장인가요?").fill("동생");
    await phone.getByRole("button", { name: "책장 만들기" }).click();
    await write(phone, "9788983920775", "동생 책");
    await phone.goto(`${url}#family=${code}`);
    await phone.reload();
    await phone.getByRole("button", { name: "들어가기" }).click();
    await phone.getByTestId("family-code").waitFor();
    await phone.getByRole("button", { name: "닫기" }).click();
    await phone.getByRole("tab", { name: "테스트", exact: true }).click();
    await phone.getByText("다 읽은 책 3권").waitFor();
    // 이 폰에는 없던 표지도 가족 책장에서 받아 온다
    await phone.getByAltText("아몬드 표지").first().waitFor();
    await phone.getByText("가족 책장과 맞춰졌어요").waitFor();

    // 첫 폰에 동생 기록이 나타난다. 새로고침 대신 화면으로 돌아온 것처럼 알린다.
    const wake = (target) => target.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await wake(page);
    await page.getByRole("tab", { name: "동생", exact: true }).click();
    await page.getByRole("button", { name: "동생 책 기록 보기" }).waitFor();

    // 두 사람이 되면 읽은 쪽수 순위표가 생기고, 누르면 그 사람 책장으로 간다
    const ranks = page.getByRole("region", { name: "누가 제일 많이 읽었을까?" });
    assert.match(await ranks.getByRole("listitem").first().getByRole("button").getAttribute("aria-label"), /^1위 테스트 [\d,]+쪽/);
    assert.match(await ranks.getByRole("listitem").nth(1).getByRole("button").getAttribute("aria-label"), /^2위 동생 0쪽/);
    await ranks.getByText("쪽수가 비어 있는 책").waitFor();
    await ranks.getByRole("button", { name: "이번 달" }).click();
    await ranks.getByRole("button", { name: /테스트/ }).click();
    await page.getByRole("button", { name: "아몬드 기록 보기" }).waitFor();

    // 인터넷이 끊긴 사이 두 폰이 같은 책장에 따로 기록해도 둘 다 남는다
    await setOffline(other, true);
    await write(phone, "9788936456788", "오프라인 책");
    await phone.getByText("인터넷이 연결되면 가족과 맞출게요").waitFor();
    await page.getByRole("tab", { name: "테스트", exact: true }).click();
    await write(page, "9791190090018", "온라인 책");
    await page.getByText("가족 책장과 맞춰졌어요").waitFor();
    await setOffline(other, false);
    await phone.getByText("가족 책장과 맞춰졌어요").waitFor();
    await wake(page);
    for (const target of [page, phone]) {
      await target.getByRole("tab", { name: "테스트", exact: true }).click();
      for (const title of ["온라인 책", "오프라인 책", "아몬드"]) {
        await target.getByRole("button", { name: `${title} 기록 보기` }).waitFor();
      }
    }
    await shot("9-synced");
    await other.close();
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
