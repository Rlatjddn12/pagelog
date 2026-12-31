// 가족이 읽은 쪽수를 세로 막대로 견주는 순위표. 많이 읽은 사람이 맨 왼쪽에 온다.
import { useState } from "react";
import { Crown } from "lucide-react";

export type Reader = { id: number; name: string; color: string };
export type ReadBook = {
  childId: number;
  readDate: string;
  /** 읽은 쪽수. 책의 쪽수를 몰라 셀 수 없으면 0 */
  pages: number;
  done: boolean;
};

export function Leaderboard({
  readers,
  books,
  month,
  selected,
  onSelect,
}: {
  readers: Reader[];
  books: ReadBook[];
  /** 이번 달. "2026-12" */
  month: string;
  selected: number | "all";
  onSelect: (id: number) => void;
}) {
  const [thisMonth, setThisMonth] = useState(false);
  // 견줄 사람이 있어야 순위표가 된다.
  if (readers.length < 2) return null;

  const counted = thisMonth ? books.filter((b) => b.readDate.startsWith(month)) : books;
  const totals = readers
    .map((reader) => ({
      ...reader,
      pages: counted.filter((b) => b.childId === reader.id).reduce((sum, b) => sum + b.pages, 0),
    }))
    .sort((a, b) => b.pages - a.pages);
  const most = totals[0]?.pages ?? 0;
  const uncounted = counted.filter((b) => b.done && b.pages === 0).length;

  return (
    <section aria-labelledby="leaderboard-title" className="pt-6">
      <div className="flex items-center justify-between gap-3">
        <h2 id="leaderboard-title" className="font-display text-2xl">누가 제일 많이 읽었을까?</h2>
        <div className="flex shrink-0 rounded-full bg-[var(--surface-alt)] p-1 text-base">
          {[false, true].map((value) => (
            <button
              key={String(value)}
              type="button"
              aria-pressed={thisMonth === value}
              onClick={() => setThisMonth(value)}
              className={`rounded-full px-3 ${thisMonth === value ? "bg-[var(--surface)] font-semibold shadow-sm" : "text-[var(--dim)]"}`}
            >
              {value ? "이번 달" : "지금까지"}
            </button>
          ))}
        </div>
      </div>

      {/* 사람이 많으면 막대를 찌그러뜨리지 않고 옆으로 민다. */}
      <div className="mt-3 overflow-x-auto">
        <ol className="flex justify-center gap-2" style={{ minWidth: `${totals.length * 4.5}rem` }}>
          {totals.map((reader) => {
            const rank = totals.findIndex((t) => t.pages === reader.pages) + 1;
            const first = rank === 1 && most > 0;
            return (
              // 순위가 바뀌어도 같은 사람의 막대가 이어서 자라도록 사람 번호를 key로 쓴다.
              <li key={reader.id} className="min-w-0 max-w-32 flex-1">
                <button
                  type="button"
                  onClick={() => onSelect(reader.id)}
                  aria-label={`${most > 0 ? `${rank}위 ` : ""}${reader.name} ${reader.pages.toLocaleString()}쪽, 책장 보기`}
                  className={`block w-full rounded-xl px-1 py-2 text-center ${selected === reader.id ? "bg-[var(--surface-alt)]" : ""}`}
                >
                  {/* 위 여백은 1등 막대 위에 왕관과 쪽수가 들어갈 자리 */}
                  <span className="flex h-52 flex-col items-center justify-end border-b-2 border-[var(--text)] pt-16">
                    {first && <Crown size={22} className="shrink-0 text-[var(--highlight)]" fill="currentColor" aria-hidden />}
                    <span className={`shrink-0 whitespace-nowrap text-lg tabular-nums ${first ? "font-bold" : ""}`}>
                      {reader.pages.toLocaleString()}쪽
                    </span>
                    <span
                      className="rank-bar block w-12 shrink-0 rounded-t-lg"
                      style={{
                        height: most > 0 ? `${(reader.pages / most) * 100}%` : 0,
                        minHeight: reader.pages > 0 ? "0.5rem" : 0,
                        backgroundColor: reader.color,
                      }}
                      aria-hidden
                    />
                  </span>
                  <span className="mt-1.5 block truncate text-lg font-semibold">{reader.name}</span>
                  <span className="block text-base text-[var(--dim)]">{most > 0 ? `${rank}등` : "–"}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
      {most === 0 && (
        <p className="mt-1 text-lg text-[var(--dim)]">
          {thisMonth ? "이번 달 첫 쪽의 주인공은 누구?" : "첫 책을 꽂는 사람이 1등이에요"}
        </p>
      )}
      {uncounted > 0 && (
        <p className="mt-1 text-base text-[var(--dim)]">
          쪽수가 비어 있는 책 {uncounted}권은 빠졌어요. 책을 눌러 쪽수를 적으면 더해져요.
        </p>
      )}
    </section>
  );
}
