// 가족 책장 맞추기.
//
// 서버에는 가족마다 DB 파일 하나와 버전 번호가 있다. 이 기기에서 한 일은 바로
// 기기에 저장하고 "할 일 목록"(pending)에도 적어 둔다. 맞출 때는 서버의 최신 파일을
// 받아 그 위에 할 일을 다시 실행해 올린다. 그사이 다른 기기가 먼저 올렸으면
// 서버가 거절하므로 처음부터 다시 한다. 그래서 어느 쪽 기록도 덮어쓰지 않는다.
import { asc } from "drizzle-orm";
import { spaceQueryClient, type ApiResponse } from "@hatch/space-sdk/client";
import type { ActionsModule, Ctx } from "@hatch/space-sdk";
import type { api } from "../client/src/api";
import { Actions } from "../server/src/actions";
import * as schema from "../server/src/schema";
import { applyTo, blobs, exclusive, fromBase64, missingCovers, read, toBase64, withDb, write } from "./store";

const URL_BASE = "https://hbimfywxdkawuctvbodn.supabase.co/rest/v1/rpc/";
// 앱에 넣어 공개해도 되는 키. 이 키만으로는 어떤 표도 읽을 수 없고 가족 코드가 있어야 한다.
const PUBLIC_KEY = "sb_publishable_jaw1NH-yMlV_mv0JzQRklQ_MW75N_88";

type Family = { code: string; version: number; base: Uint8Array };
type Pending = { name: string; args: Record<string, unknown>; result: unknown };
type State = ApiResponse<typeof api, "getState">;

/* ---------- 화면에 보여줄 상태 ---------- */

export type SyncStatus = { code: string | null; state: "ok" | "syncing" | "offline" | "error"; message: string; waiting: number };
let status: SyncStatus = { code: null, state: "ok", message: "", waiting: 0 };
const listeners = new Set<() => void>();
export const syncStatus = {
  get: () => status,
  subscribe(run: () => void) {
    listeners.add(run);
    return () => void listeners.delete(run);
  },
};
function setStatus(next: Partial<SyncStatus>) {
  status = { ...status, ...next };
  for (const run of listeners) run();
}
const refresh = () => spaceQueryClient.invalidateQueries({ queryKey: ["state"] });

/* ---------- 서버 ---------- */

class Offline extends Error {}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await fetch(URL_BASE + name, {
      method: "POST",
      headers: { apikey: PUBLIC_KEY, "content-type": "application/json" },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new Offline();
  }
  if (res.status >= 500 || res.status === 429) throw new Offline();
  if (!res.ok) throw new Error(`${name} ${res.status}`);
  return (await res.json()) as T;
}

async function pull(code: string, known: number) {
  const rows = await rpc<{ version: number; db: string | null }[]>("family_pull", { p_code: code, p_known: known });
  return rows[0] ?? null;
}

/* ---------- 가족 코드 ---------- */

const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 헷갈리는 I, O, 0, 1은 뺐다.
export function normalizeCode(text: string): string | null {
  const code = (text.split("#family=").pop() ?? "").toUpperCase().replace(/[\s-]/g, "");
  return code.length === 16 && [...code].every((c) => LETTERS.includes(c)) ? code : null;
}
export const formatCode = (code: string) => code.match(/.{4}/g)!.join("-");
export const inviteLink = (code: string) => `${location.origin}${location.pathname}#family=${formatCode(code)}`;

/* ---------- 할 일 목록 ---------- */

/** 이 기기에서 실행하고, 가족 책장을 쓰는 중이면 할 일 목록에도 적는다. */
export async function runAndQueue(name: string, args: Record<string, unknown>, run: (ctx: Ctx) => Promise<unknown>) {
  const result = await withDb(run, async (done) => {
    if (!(await read<Family>("main", "family"))) return () => undefined;
    const pending = (await read<Pending[]>("main", "pending")) ?? [];
    const uploads = (await read<string[]>("main", "uploads")) ?? [];
    const cover = (args.book as { coverBlobKey?: string | null } | undefined)?.coverBlobKey;
    return (tx) => {
      const main = tx.objectStore("main");
      main.put([...pending, { name, args, result: done }], "pending");
      if (cover) main.put([...uploads, cover], "uploads");
    };
  });
  void sync();
  return result;
}

type Ids = { child: Map<number, number>; record: Map<number, number> };

function withIds(args: Record<string, unknown>, ids: Ids): Record<string, unknown> {
  const next = { ...args };
  if (typeof next.childId === "number") next.childId = ids.child.get(next.childId) ?? next.childId;
  if (typeof next.recordId === "number") next.recordId = ids.record.get(next.recordId) ?? next.recordId;
  return next;
}

/** base 위에 할 일을 차례로 다시 실행한다. 새로 매겨진 번호는 뒤의 할 일에도 맞춰 준다. */
async function replay(base: Uint8Array, list: Pending[], ids: Ids): Promise<Uint8Array> {
  const { bytes } = await applyTo(base, async (ctx) => {
    for (const item of list) {
      const action = (Actions as ActionsModule)[item.name];
      if (!action) continue;
      const args = withIds(item.args, ids);
      try {
        if (typeof args.childId === "number") {
          const people = await ctx.db().select().from(schema.children);
          // 다른 가족이 이미 지운 사람에게는 기록을 붙일 수 없다.
          if (!people.some((p) => p.id === args.childId)) continue;
        }
        const result = await action.handler(ctx, action.request.parse(args));
        const was = item.result as { recordId?: number; child?: { id: number } };
        const now = result as { recordId?: number; child?: { id: number } };
        if (was?.recordId !== undefined && now.recordId !== undefined) ids.record.set(was.recordId, now.recordId);
        if (was?.child && now.child) ids.child.set(was.child.id, now.child.id);
      } catch (error) {
        // 다른 가족이 먼저 지운 기록을 고치려 한 경우 등. 나머지는 계속한다.
        console.warn("맞추지 못한 변경", item.name, error);
      }
    }
  });
  return bytes ?? base;
}

async function uploadCovers(code: string) {
  for (;;) {
    const key = (await read<string[]>("main", "uploads"))?.[0];
    if (!key) return;
    const blob = await read<{ bytes: ArrayBuffer; type: string }>("blobs", key);
    if (blob) {
      try {
        await rpc("family_put_cover", { p_code: code, p_key: key, p_type: blob.type, p_data: toBase64(new Uint8Array(blob.bytes)) });
      } catch (error) {
        if (error instanceof Offline) throw error;
        // 너무 크거나 받지 않는 형식이면 이 기기에서만 보인다.
      }
    }
    await exclusive(async () => {
      const rest = ((await read<string[]>("main", "uploads")) ?? []).filter((k) => k !== key);
      await write((tx) => tx.objectStore("main").put(rest, "uploads"));
    });
  }
}

async function syncOnce(): Promise<void> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const family = await read<Family>("main", "family");
    if (!family) return setStatus({ code: null, state: "ok", message: "", waiting: 0 });
    const list = (await read<Pending[]>("main", "pending")) ?? [];
    setStatus({ code: family.code, waiting: list.length, ...(list.length > 0 ? { state: "syncing" as const } : {}) });
    await uploadCovers(family.code);

    const remote = await pull(family.code, family.version);
    if (!remote) throw new Error("가족 책장을 찾을 수 없어요. 가족 코드로 다시 들어가 주세요.");
    if (!remote.db && list.length === 0) return setStatus({ state: "ok", message: "", waiting: 0 });

    let base: Uint8Array = remote.db ? fromBase64(remote.db) : family.base;
    let version = remote.version;
    const ids: Ids = { child: new Map(), record: new Map() };
    if (list.length > 0) {
      base = await replay(base, list, ids);
      const pushed = await rpc<number | null>("family_push", { p_code: family.code, p_expected: version, p_db: toBase64(base) });
      if (pushed === null) continue; // 다른 기기가 먼저 올렸다. 최신을 받아 다시 한다.
      version = pushed;
    }

    const left = await exclusive(async () => {
      const current = await read<Family>("main", "family");
      if (current?.code !== family.code) return 0; // 맞추는 사이에 연결을 끊었다.
      // 올리는 동안 새로 생긴 할 일은 번호만 맞춰 남겨 둔다.
      const rest = ((await read<Pending[]>("main", "pending")) ?? [])
        .slice(list.length)
        .map((item) => ({ ...item, args: withIds(item.args, ids) }));
      const local = rest.length > 0 ? await replay(base, rest, { child: new Map(), record: new Map() }) : base;
      await write((tx) => {
        const main = tx.objectStore("main");
        main.put(local, "db");
        main.put({ code: family.code, version, base } satisfies Family, "family");
        main.put(rest, "pending");
      });
      return rest.length;
    });
    await refresh();
    if (left === 0) return setStatus({ state: "ok", message: "", waiting: 0 });
  }
}

let running: Promise<void> | null = null;
let again = false;
export function sync(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  const work = async () => {
    do {
      again = false;
      try {
        await syncOnce();
      } catch (error) {
        const waiting = ((await read<Pending[]>("main", "pending")) ?? []).length;
        if (error instanceof Offline) setStatus({ state: "offline", message: "", waiting });
        else setStatus({ state: "error", message: error instanceof Error ? error.message : "맞추지 못했어요.", waiting });
        return;
      }
    } while (again);
  };
  // 같은 기기에서 탭을 여러 개 열어도 한 번에 하나만 맞춘다.
  const locked = async () => {
    if (navigator.locks) await navigator.locks.request("pagelog-sync", work);
    else await work();
  };
  running = locked().finally(() => {
    running = null;
  });
  return running;
}

/* ---------- 시작, 들어가기, 나가기 ---------- */

export async function startFamily(): Promise<void> {
  const code = [...crypto.getRandomValues(new Uint8Array(16))].map((n) => LETTERS[n % 32]).join("");
  await withDb(async () => undefined);
  await exclusive(async () => {
    const db = await read<Uint8Array>("main", "db");
    if (!db) throw new Error("기록을 읽지 못했어요.");
    const version = await rpc<number>("family_create", { p_code: code, p_db: toBase64(db) });
    const { result: books } = await applyTo(db, (ctx) => ctx.db().select().from(schema.books));
    await write((tx) => {
      const main = tx.objectStore("main");
      main.put({ code, version, base: db } satisfies Family, "family");
      main.put([], "pending");
      main.put(books.flatMap((b) => (b.coverBlobKey ? [b.coverBlobKey] : [])), "uploads");
    });
  });
  setStatus({ code });
  void sync();
}

/** 가족 책장에 들어간다. 이 기기에 있던 기록은 가족 책장에 보탠다. */
export async function joinFamily(code: string): Promise<void> {
  const remote = await pull(code, 0);
  if (!remote?.db) throw new Error("not found");
  const base = fromBase64(remote.db);
  const getState = async (ctx: Ctx) => ({
    state: (await Actions.getState.handler(ctx, {})) as State,
    books: await ctx.db().select().from(schema.books),
    records: await ctx.db().select().from(schema.records).orderBy(asc(schema.records.id)),
  });
  const { result: theirs } = await applyTo(base, getState);

  await exclusive(async () => {
    const { result: mine } = await applyTo(await read<Uint8Array>("main", "db"), getState);
    const pending: Pending[] = [];
    const uploads: string[] = [];
    const person = new Map<number, number>();
    for (const child of mine.state.children) {
      if (!mine.records.some((r) => r.childId === child.id)) continue;
      const same = theirs.state.children.find((c) => c.name === child.name);
      // 새로 만들 사람은 번호가 겹치지 않게 음수로 적어 두고, 다시 실행할 때 진짜 번호를 받는다.
      person.set(child.id, same?.id ?? -child.id);
      if (!same) pending.push({ name: "addChild", args: { name: child.name, color: child.color }, result: { child: { id: -child.id } } });
    }
    const theirBooks = new Map(theirs.books.map((b) => [b.id, b]));
    const books = new Map(mine.books.map((b) => [b.id, b]));
    for (const r of mine.records) {
      const book = books.get(r.bookId);
      const childId = person.get(r.childId);
      if (!book || childId === undefined) continue;
      const already = theirs.records.some(
        (t) => t.childId === childId && t.readDate === r.readDate && theirBooks.get(t.bookId)?.title === book.title,
      );
      if (already) continue;
      const { isbn, title, author, publisher, pages, description, category, coverBlobKey } = book;
      const language = mine.state.records.find((x) => x.id === r.id)?.book.language ?? "ko";
      pending.push({
        name: "saveRecord",
        args: {
          childId,
          book: { isbn, title, author, publisher, pages, description, language, category, coverBlobKey },
          status: r.status, rating: r.rating, currentPage: r.currentPage, memo: r.memo, readDate: r.readDate,
        },
        result: null,
      });
      if (coverBlobKey) uploads.push(coverBlobKey);
    }
    const db = await replay(base, pending, { child: new Map(), record: new Map() });
    await write((tx) => {
      const main = tx.objectStore("main");
      main.put(db, "db");
      main.put({ code, version: remote.version, base } satisfies Family, "family");
      main.put(pending, "pending");
      main.put(uploads, "uploads");
    });
  });
  setStatus({ code });
  await refresh();
  void sync();
}

/** 이 기기만 연결을 끊는다. 기록은 기기와 가족 책장에 모두 남는다. */
export async function leaveFamily(): Promise<void> {
  await exclusive(() =>
    write((tx) => {
      for (const key of ["family", "pending", "uploads"]) tx.objectStore("main").delete(key);
    }),
  );
  setStatus({ code: null, state: "ok", message: "", waiting: 0 });
}

/* ---------- 표지 받기 ---------- */

const triedCovers = new Set<string>();
export async function fetchMissingCovers(): Promise<void> {
  const family = await read<Family>("main", "family");
  if (!family) return;
  const keys = [...missingCovers].filter((k) => !triedCovers.has(k));
  missingCovers.clear();
  let got = false;
  await Promise.all(
    [0, 1, 2, 3].map(async () => {
      for (let key = keys.pop(); key; key = keys.pop()) {
        triedCovers.add(key);
        try {
          const row = (await rpc<{ type: string; data: string }[]>("family_get_cover", { p_code: family.code, p_key: key }))[0];
          if (!row) continue;
          await blobs.put(key, fromBase64(row.data).buffer, { contentType: row.type });
          got = true;
        } catch {
          triedCovers.delete(key); // 인터넷이 돌아오면 다시 받는다.
        }
      }
    }),
  );
  if (got) await refresh();
}

/** 앱을 여는 동안 다른 가족이 기록한 것을 주기적으로 받아 온다. */
export function keepInSync() {
  const check = () => {
    if (document.visibilityState === "visible") void sync();
  };
  check();
  setInterval(check, 20_000);
  document.addEventListener("visibilitychange", check);
  addEventListener("online", check);
}
