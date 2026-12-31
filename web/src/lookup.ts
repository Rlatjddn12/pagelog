// 브라우저용 책 정보 조회.
//
// server/src/actions.ts의 조회는 서점 웹페이지를 읽어 오는데, 브라우저는 다른
// 사이트의 페이지를 읽을 수 없다. 그래서 브라우저에 열려 있는 곳만 쓴다:
//   알라딘 Open API(개인 키가 있을 때) → OpenLibrary, 표지는 교보문고로 보충.
import { detectLanguage, mapCategory } from "../server/src/actions";
import { blobs } from "./store";

const KEY_NAME = "pagelog.aladinKey";
export function getAladinKey(): string {
  return localStorage.getItem(KEY_NAME) ?? "";
}
export function setAladinKey(key: string) {
  if (key) localStorage.setItem(KEY_NAME, key);
  else localStorage.removeItem(KEY_NAME);
}

type Draft = {
  isbn: string;
  title: string;
  author: string;
  publisher: string;
  pages: number | null;
  description: string;
  language: "ko" | "en" | "other";
  category: string;
  coverBlobKey: string | null;
  coverUrl: string | null;
};
type Found = Omit<Draft, "isbn" | "language" | "coverBlobKey" | "coverUrl"> & { cover?: string };

type AladinResponse = {
  errorCode?: number;
  item?: {
    title?: string;
    author?: string;
    publisher?: string;
    description?: string;
    categoryName?: string;
    cover?: string;
    isbn13?: string;
    subInfo?: { itemPage?: number };
  }[];
};

let jsonpId = 0;
// 알라딘 API는 CORS를 열어 두지 않아 공식 지원하는 콜백(JSONP) 방식으로 부른다.
function aladinRequest(isbn: string, key: string): Promise<AladinResponse> {
  return new Promise((resolve, reject) => {
    const name = `__pagelogAladin${++jsonpId}`;
    const scope = window as unknown as Record<string, unknown>;
    const script = document.createElement("script");
    const finish = (run: () => void) => {
      clearTimeout(timer);
      script.remove();
      // 시간 초과 뒤 늦게 도착한 응답이 오류를 내지 않게 빈 함수로 남겨 둔다.
      scope[name] = () => undefined;
      run();
    };
    const timer = setTimeout(() => finish(() => reject(new Error("aladin timeout"))), 10000);
    scope[name] = (_ok: boolean, data: AladinResponse) => finish(() => resolve(data));
    script.onerror = () => finish(() => reject(new Error("aladin network")));
    const params = new URLSearchParams({
      ttbkey: key,
      itemIdType: "ISBN13",
      ItemId: isbn,
      output: "js",
      Version: "20131101",
      Cover: "Big",
      callback: name,
    });
    script.src = `https://www.aladin.co.kr/ttb/api/ItemLookUp.aspx?${params}`;
    document.head.append(script);
  });
}

function decode(text = ""): string {
  return (new DOMParser().parseFromString(text, "text/html").body.textContent ?? "").trim();
}

async function fromAladin(isbn: string): Promise<Found | null> {
  const key = getAladinKey();
  if (!key) return null;
  const item = (await aladinRequest(isbn, key)).item?.[0];
  if (!item?.title || (item.isbn13 && item.isbn13 !== isbn)) return null;
  return {
    title: decode(item.title),
    // "손원평 (지은이), 홍길동 (그림)" → "손원평, 홍길동"
    author: decode(item.author).replace(/\s*\([^)]*\)/g, ""),
    publisher: decode(item.publisher),
    pages: item.subInfo?.itemPage || null,
    description: decode(item.description),
    category: mapCategory(decode(item.categoryName)),
    cover: item.cover?.replace(/\/cover(sum|\d*)\//, "/cover500/").replace(/^http:/, "https:"),
  };
}

async function fromOpenLibrary(isbn: string): Promise<Found | null> {
  const res = await fetch(
    `https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&jscmd=data&format=json`,
    { signal: AbortSignal.timeout(10000) },
  );
  if (!res.ok) throw new Error("openlibrary");
  const data = (await res.json()) as Record<
    string,
    {
      title?: string;
      authors?: { name?: string }[];
      publishers?: { name?: string }[];
      number_of_pages?: number;
      subjects?: { name?: string }[];
      cover?: { large?: string; medium?: string };
    }
  >;
  const entry = data[`ISBN:${isbn}`];
  if (!entry?.title) return null;
  return {
    title: entry.title,
    author: (entry.authors ?? []).map((a) => a.name ?? "").filter(Boolean).join(", "),
    publisher: entry.publishers?.[0]?.name ?? "",
    pages: entry.number_of_pages || null,
    description: "",
    category: mapCategory((entry.subjects ?? []).map((s) => s.name ?? "").join(", ")),
    cover: entry.cover?.large ?? entry.cover?.medium,
  };
}

// 교보문고는 표지가 없는 책에도 "상품이미지가 없습니다" 그림을 정상 응답으로 준다.
const KYOBO_EMPTY = "9a7d8d19a70d6b6011b74850b98f18228e8a97bfb673e0268fa2ab8ce54f1690";

async function saveCover(isbn: string, source: string, url: string) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.startsWith("image/")) return null;
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength < 1024 || bytes.byteLength > 5_000_000) return null;
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    if ([...digest].map((b) => b.toString(16).padStart(2, "0")).join("") === KYOBO_EMPTY) return null;
    const key = `covers/${isbn}-${source}`;
    await blobs.put(key, bytes, { contentType: type });
    return { key, url: await blobs.getUrl(key) };
  } catch {
    return null;
  }
}

export async function lookupOnWeb(isbn: string) {
  const [aladin, openLibrary] = await Promise.all([
    fromAladin(isbn).catch(() => null),
    fromOpenLibrary(isbn).catch(() => null),
  ]);
  const primary = aladin ?? openLibrary;
  const cover =
    (aladin?.cover && (await saveCover(isbn, "aladin", aladin.cover))) ||
    (await saveCover(isbn, "kyobo", `https://contents.kyobobook.co.kr/sih/fit-in/458x0/pdt/${isbn}.jpg`)) ||
    (openLibrary?.cover && (await saveCover(isbn, "openlibrary", openLibrary.cover))) ||
    null;
  // 정보는 없어도 표지를 찾았으면 보여준다. 제목만 보고 적으면 된다.
  const book: Draft | null =
    primary || cover
      ? {
          isbn,
          title: (primary?.title ?? "").slice(0, 200),
          author: (primary?.author || openLibrary?.author || "").slice(0, 200),
          publisher: (primary?.publisher || openLibrary?.publisher || "").slice(0, 200),
          pages: primary?.pages ?? openLibrary?.pages ?? null,
          description: (primary?.description ?? "").slice(0, 2000),
          language: primary
            ? detectLanguage(primary.title)
            : /^(97889|97911)/.test(isbn)
              ? "ko"
              : "en",
          category: primary?.category || openLibrary?.category || "",
          coverBlobKey: cover?.key ?? null,
          coverUrl: cover?.url ?? null,
        }
      : null;
  return {
    found: primary !== null,
    source: aladin ? ("aladin" as const) : openLibrary ? ("openlibrary" as const) : ("none" as const),
    isbn,
    book,
    recordedChildIds: [] as number[],
  };
}
