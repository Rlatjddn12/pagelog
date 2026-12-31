// 브라우저용 책 정보 조회.
//
// server/src/actions.ts의 조회는 서점 웹페이지를 읽어 오는데, 브라우저는 다른
// 사이트의 페이지를 읽을 수 없다. 그래서 열려 있는 공개 자료만 쓴다:
//   한글책은 국립중앙도서관, 외국 원서는 OpenLibrary, 표지는 교보문고로 보충.
import { detectLanguage, mapCategory } from "../server/src/actions";
import { blobs } from "./store";
import { FUNCTION_KEY, SUPABASE_URL } from "./supabase";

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

/** 한글책: 국립중앙도서관 자료를 Supabase 함수(supabase/functions/book-lookup)를 거쳐 받는다. */
async function fromNationalLibrary(isbn: string): Promise<Found | null> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/book-lookup?isbn=${isbn}`, {
    headers: { authorization: `Bearer ${FUNCTION_KEY}` },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error("nlk");
  const { book } = (await res.json()) as { book: Omit<Found, "description"> | null };
  return book && { ...book, description: "" };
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
  const korean = /^(97889|97911)/.test(isbn);
  const [library, openLibrary] = await Promise.all([
    // 국립중앙도서관에는 외국 원서가 거의 없어 한국에서 나온 책만 묻는다.
    korean ? fromNationalLibrary(isbn).catch(() => null) : null,
    fromOpenLibrary(isbn).catch(() => null),
  ]);
  const primary = library ?? openLibrary;
  const cover =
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
            : korean
              ? "ko"
              : "en",
          category: primary?.category || openLibrary?.category || "",
          coverBlobKey: cover?.key ?? null,
          coverUrl: cover?.url ?? null,
        }
      : null;
  return {
    found: primary !== null,
    source: library ? ("nlk" as const) : openLibrary ? ("openlibrary" as const) : ("none" as const),
    isbn,
    book,
    recordedChildIds: [] as number[],
  };
}
