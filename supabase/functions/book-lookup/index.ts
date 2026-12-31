// 국립중앙도서관 국가서지 공개 데이터(lod.nl.go.kr)에서 ISBN으로 책 정보를 찾는다.
// 키가 필요 없지만 브라우저에서 바로 부를 수 없어 이 함수가 대신 물어본다.
// 정해진 주소에 정해진 질문만 하므로 다른 용도로 쓸 수 없다.

type Row = Record<"s" | "v" | "p" | "o", { value: string }>;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
};
const FIELDS: Record<string, string> = {
  "http://purl.org/dc/terms/title": "title",
  "http://www.w3.org/2000/01/rdf-schema#label": "label",
  "http://purl.org/dc/elements/1.1/creator": "creator",
  "http://purl.org/dc/elements/1.1/publisher": "publisher",
  "http://id.loc.gov/ontologies/bibframe/extent": "extent",
  "http://lod.nl.go.kr/ontology/kdc": "kdc",
};

function isbn10(isbn: string): string | null {
  if (!isbn.startsWith("978")) return null;
  const body = isbn.slice(3, 12);
  const sum = [...body].reduce((n, d, i) => n + Number(d) * (10 - i), 0);
  const check = (11 - (sum % 11)) % 11;
  return body + (check === 10 ? "X" : check);
}

/** "지은이: 손원평 ; 옮긴이: 홍길동", "루리 글·그림" → "손원평, 홍길동", "루리" */
function authorFrom(label: string, creators: string[]): string {
  const at = label.indexOf(" / ");
  const role = "(?:원작|원저자|지은이|저자|글쓴이|글|그림|만화|엮은이|옮긴이|번역|감수|기획|구성|사진|스토리|콘텐츠)";
  const names = (at < 0 ? "" : label.slice(at + 3))
    .split(";")
    .map((part) =>
      part
        .trim()
        .replace(new RegExp(`^${role}(?:\\s*[·,&]\\s*${role})*\\s*:\\s*`), "")
        .replace(/\s+(?:지음|지은이|옮김|엮음|씀|쓰고 그림|글|그림|만화|감수|기획|저|역|著|譯)(?:\s*[·,]\s*(?:글|그림|지음|옮김|엮음))*$/, "")
        .trim(),
    )
    .filter(Boolean);
  return [...new Set(names.length > 0 ? names : creators)].join(", ");
}

/** 한국십진분류 번호를 앱의 분야로 바꾼다. */
function categoryFrom(kdc: string): string {
  const rules: [RegExp, string][] = [
    [/^657\.[1-9]/, "만화"],
    [/^41/, "수학"],
    [/^[45]/, "과학"],
    [/^99/, "위인·인물"],
    [/^[39]/, "역사·사회"],
    [/^74/, "영어"],
    [/^71/, "국어"],
    [/^8/, "이야기·문학"],
    [/^6/, "예술"],
  ];
  return rules.find(([pattern]) => pattern.test(kdc))?.[1] ?? "";
}

async function lookup(isbn: string) {
  // 시리즈는 "9791164131686 (1)"처럼 권수가 붙어 있고, 오래된 책은 10자리로만 있다.
  const old = isbn10(isbn);
  const values = [isbn, ...(old ? [old] : [])].flatMap((n) => [
    n,
    ...Array.from({ length: 120 }, (_, i) => `${n} (${i + 1})`),
  ]);
  const query = `SELECT ?s ?v ?p ?o WHERE {
    VALUES ?v { ${values.map((v) => `"${v}"`).join(" ")} }
    ?s <http://purl.org/ontology/bibo/isbn> ?v .
    VALUES ?p { ${Object.keys(FIELDS).map((p) => `<${p}>`).join(" ")} }
    ?s ?p ?o .
  } LIMIT 300`;
  const res = await fetch("https://lod.nl.go.kr/sparql", {
    method: "POST",
    headers: {
      Accept: "application/sparql-results+json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ query }),
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) throw new Error(`nl ${res.status}`);
  const rows = ((await res.json()) as { results: { bindings: Row[] } }).results.bindings;

  const records = new Map<string, { volume: string; fields: Record<string, string[]> }>();
  for (const { s, v, p, o } of rows) {
    const record = records.get(s.value) ?? { volume: /\((\d+)\)$/.exec(v.value)?.[1] ?? "", fields: {} };
    const field = FIELDS[p.value];
    if (field) (record.fields[field] ??= []).push(o.value.trim());
    records.set(s.value, record);
  }
  // 같은 책이 종이책과 전자책으로 따로 있으면 지은이까지 적힌 쪽을 쓴다.
  const best = [...records.values()].sort(
    (a, b) => Number(b.fields.label?.[0]?.includes(" / ")) - Number(a.fields.label?.[0]?.includes(" / ")),
  )[0];
  if (!best) return null;
  const { title, label = [], creator = [], publisher = [], extent = [], kdc = [] } = best.fields;
  const name = (title?.[0] ?? label[0]?.split(" / ")[0] ?? "").replace(/[\s.]+$/, "");
  if (!name) return null;
  const pages = extent.map((e) => /(\d+)\s*p\b/.exec(e)?.[1]).find(Boolean);
  return {
    title: best.volume ? `${name} ${best.volume}` : name,
    author: authorFrom(label[0] ?? "", creator),
    publisher: publisher.at(-1) ?? "",
    pages: pages ? Number(pages) : null,
    category: categoryFrom(kdc[0] ?? ""),
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const isbn = new URL(req.url).searchParams.get("isbn") ?? "";
  if (!/^97[89]\d{10}$/.test(isbn)) return Response.json({ error: "bad isbn" }, { status: 400, headers: CORS });
  try {
    const book = await lookup(isbn);
    return Response.json({ book }, { headers: { ...CORS, "Cache-Control": "public, max-age=86400" } });
  } catch (error) {
    console.error(error);
    return Response.json({ error: "unavailable" }, { status: 502, headers: CORS });
  }
});
