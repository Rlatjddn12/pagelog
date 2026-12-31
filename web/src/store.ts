// 기기 안 저장소. SQLite 파일 하나와 표지 이미지를 IndexedDB에 보관한다.
import { drizzle } from "drizzle-orm/sql-js";
import type { Database, SqlJsStatic } from "sql.js";
import initSqlJs from "sql.js/dist/sql-wasm-browser.js";
import type { Ctx } from "@hatch/space-sdk";
import { migrations } from "./migrations";

type StoredBlob = { bytes: ArrayBuffer; type: string };

let sqlPromise: Promise<SqlJsStatic> | undefined;
function loadSql(): Promise<SqlJsStatic> {
  const loading = (sqlPromise ??= initSqlJs({ locateFile: () => "./sql-wasm-browser.wasm" }).catch((e: unknown) => {
    sqlPromise = undefined; // 네트워크가 끊겼던 경우 다음에 다시 시도한다.
    throw e;
  }));
  return loading;
}

let idbPromise: Promise<IDBDatabase> | undefined;
function openIdb(): Promise<IDBDatabase> {
  idbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("pagelog", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("main");
      req.result.createObjectStore("blobs");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      idbPromise = undefined;
      reject(req.error);
    };
  });
  return idbPromise;
}

export async function read<T>(store: "main" | "blobs", key: string): Promise<T | undefined> {
  const idb = await openIdb();
  return new Promise((resolve, reject) => {
    const req = idb.transaction(store).objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

export async function write(run: (tx: IDBTransaction) => void): Promise<void> {
  const idb = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(["main", "blobs"], "readwrite");
    run(tx);
    // 실제로 저장이 끝난 뒤에만 성공으로 본다(용량 부족은 여기서 드러난다).
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}

function migrate(db: Database): boolean {
  const version = Number(db.exec("PRAGMA user_version")[0]?.values[0]?.[0] ?? 0);
  if (version > migrations.length) {
    throw new Error("더 새로운 버전의 앱에서 만든 기록이에요. 앱을 새로고침해 주세요.");
  }
  for (const sql of migrations.slice(version)) db.exec(sql);
  if (version === 0) {
    // 우리 가족 프로필 자동 생성은 Muse 앱 전용이다. 웹앱은 첫 화면에서 직접 만든다.
    db.exec("INSERT INTO settings (key, value) VALUES ('seeded_children','1'), ('seeded_suyeong','1')");
  }
  db.exec(`PRAGMA user_version = ${migrations.length}`);
  return version !== migrations.length;
}

const blobUrls = new Map<string, string>();

/** 이 기기에 아직 없는 표지. 가족 책장에서는 sync.ts가 뒤이어 받아 온다. */
export const missingCovers = new Set<string>();

/** 표지 이미지 보관함 */
export const blobs: Ctx["blobs"] = {
  async put(key, bytes, { contentType }) {
    await write((tx) => tx.objectStore("blobs").put({ bytes, type: contentType }, key));
    const old = blobUrls.get(key);
    if (old) URL.revokeObjectURL(old);
    blobUrls.delete(key);
  },
  async getUrl(key) {
    const cached = blobUrls.get(key);
    if (cached) return cached;
    const blob = await read<StoredBlob>("blobs", key);
    if (!blob) {
      missingCovers.add(key);
      throw new Error("표지가 없어요.");
    }
    const url = URL.createObjectURL(new Blob([blob.bytes], { type: blob.type }));
    blobUrls.set(key, url);
    return url;
  },
};

function makeCtx(db: Database): Ctx {
  const orm = drizzle(db);
  const withBatch = Object.assign(orm, {
    // 실패하면 DB 전체를 저장하지 않으므로 따로 트랜잭션을 열지 않아도 된다.
    async batch(queries: PromiseLike<unknown>[]) {
      const results: unknown[] = [];
      for (const query of queries) results.push(await query);
      return results;
    },
  });
  return {
    db: () => withBatch as never,
    blobs,
    invalidateQueries() {},
    agent: { spawnTask: () => Promise.reject(new Error("웹앱에서는 쓸 수 없어요.")) },
  };
}

// 탭을 두 개 열어도 서로 덮어쓰지 않도록, 한 번에 한 작업만 DB를 연다.
let queue: Promise<unknown> = Promise.resolve();
export function exclusive<T>(run: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request("pagelog-db", run) as Promise<T>;
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

/** DB 파일 하나를 열어 작업하고, 바뀐 파일을 돌려준다. 저장은 하지 않는다. */
export async function applyTo<T>(
  saved: Uint8Array | undefined,
  run: (ctx: Ctx) => Promise<T>,
): Promise<{ result: T; bytes: Uint8Array | null }> {
  const SQL = await loadSql();
  const db = new SQL.Database(saved);
  try {
    const migrated = migrate(db);
    const changes = () => db.exec("SELECT total_changes()")[0]?.values[0]?.[0];
    const before = changes();
    const result = await run(makeCtx(db));
    return { result, bytes: migrated || before !== changes() ? db.export() : null };
  } finally {
    db.close();
  }
}

/** 이 기기의 DB에 작업하고 저장한다. extra로 같은 순간에 함께 저장할 것을 더할 수 있다. */
export function withDb<T>(
  run: (ctx: Ctx) => Promise<T>,
  extra?: (result: T) => Promise<(tx: IDBTransaction) => void>,
): Promise<T> {
  return exclusive(async () => {
    const { result, bytes } = await applyTo(await read<Uint8Array>("main", "db"), run);
    const more = await extra?.(result);
    if (bytes || more) {
      await write((tx) => {
        if (bytes) tx.objectStore("main").put(bytes, "db");
        more?.(tx);
      });
    }
    return result;
  });
}

/* ---------- 백업 ---------- */

type Backup = {
  app: "pagelog";
  version: 1;
  savedAt: string;
  db: string;
  covers: { key: string; type: string; data: string }[];
};

export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}
export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

export async function createBackup(): Promise<Blob> {
  await withDb(async () => undefined); // 아직 저장된 적이 없으면 빈 DB를 만든다.
  const db = await read<Uint8Array>("main", "db");
  if (!db) throw new Error("기록을 읽지 못했어요.");
  const idb = await openIdb();
  const covers = await new Promise<Backup["covers"]>((resolve, reject) => {
    const list: Backup["covers"] = [];
    const req = idb.transaction("blobs").objectStore("blobs").openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return resolve(list);
      const value = cursor.value as StoredBlob;
      list.push({ key: String(cursor.key), type: value.type, data: toBase64(new Uint8Array(value.bytes)) });
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
  const backup: Backup = { app: "pagelog", version: 1, savedAt: new Date().toISOString(), db: toBase64(db), covers };
  return new Blob([JSON.stringify(backup)], { type: "application/json" });
}

export type ParsedBackup = { records: number; people: string[]; restore: () => Promise<void> };

/** 파일을 먼저 검사만 한다. 지금 기록은 restore()를 불러야 바뀐다. */
export async function parseBackup(file: File): Promise<ParsedBackup> {
  const data = JSON.parse(await file.text()) as Backup;
  if (data.app !== "pagelog" || data.version !== 1) throw new Error("not a backup");
  const SQL = await loadSql();
  const db = new SQL.Database(fromBase64(data.db));
  try {
    migrate(db);
    const records = Number(
      db.exec("SELECT count(*) FROM records JOIN books ON books.id = records.book_id")[0]?.values[0]?.[0] ?? 0,
    );
    const people = (db.exec("SELECT name FROM children ORDER BY id")[0]?.values ?? []).map((r) => String(r[0]));
    const bytes = db.export();
    const covers = data.covers.map((c) => {
      if (!c.type.startsWith("image/")) throw new Error("not an image");
      return { key: c.key, value: { bytes: fromBase64(c.data).buffer, type: c.type } };
    });
    return {
      records,
      people,
      restore: () =>
        exclusive(() =>
          write((tx) => {
            tx.objectStore("main").put(bytes, "db");
            const blobs = tx.objectStore("blobs");
            blobs.clear();
            for (const c of covers) blobs.put(c.value, c.key);
          }),
        ),
    };
  } finally {
    db.close();
  }
}
