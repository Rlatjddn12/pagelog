// 미리보기에만 들어가는 예시 기록. 실제 앱에는 포함되지 않는다.
import { runAction } from "./run";

const SAMPLES: [string, string, number, string, "done" | "reading", number][] = [
  ["어린 왕자", "생텍쥐페리", 140, "이야기·문학", "done", 5],
  ["톰 소여의 모험", "마크 트웨인", 380, "이야기·문학", "done", 4],
  ["이상한 나라의 앨리스", "루이스 캐럴", 220, "이야기·문학", "done", 5],
  ["비밀의 화원", "프랜시스 호지슨 버넷", 420, "이야기·문학", "done", 4],
  ["파브르 곤충기", "장 앙리 파브르", 260, "과학", "done", 3],
  ["해저 2만리", "쥘 베른", 540, "이야기·문학", "reading", 180],
];

export async function addSamples() {
  const state = (await runAction("getState", {})) as { children: unknown[] };
  if (state.children.length > 0) return;
  const { child } = (await runAction("addChild", { name: "예시", color: "#a44a3f" })) as { child: { id: number } };
  const month = new Date().toISOString().slice(0, 8);
  for (const [i, [title, author, pages, category, status, n]] of SAMPLES.entries()) {
    await runAction("saveRecord", {
      childId: child.id,
      book: { isbn: null, title, author, publisher: "", pages, description: "", language: "ko", category, coverBlobKey: null },
      status,
      rating: status === "done" ? n : 0,
      currentPage: status === "reading" ? n : 0,
      memo: "",
      readDate: `${month}0${i + 1}`,
    });
  }
}
