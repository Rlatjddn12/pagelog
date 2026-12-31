// 읽은 만큼 쌓이는 책더미. 한 권이 책등 하나이고, 읽은 쪽수만큼 두꺼워진다.
import { Bookmark } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export type PileBook = {
  id: number;
  title: string;
  color: string;
  readPages: number;
  reading: boolean;
};

const SHOWN = 10;
// 종이 한 장(2쪽)을 0.1mm로 본 어림값이다.
const CM_PER_PAGE = 0.005;
// 쪽수를 모르는 다 읽은 책은 얇은 동화책 정도로 친다.
const UNKNOWN_PAGES = 100;
const GOALS: [string, number][] = [
  ["지우개", 2],
  ["머그컵", 9],
  ["연필", 18],
  ["모니터", 40],
  ["책상", 72],
  ["현관문 손잡이", 100],
  ["냉장고", 180],
  ["농구 골대", 305],
  ["기린", 500],
];

function pagesOf(book: PileBook): number {
  return book.readPages || (book.reading ? 0 : UNKNOWN_PAGES);
}

/** 숫자가 이전 값에서 새 값까지 또르르 올라간다. */
function useCountUp(target: number): number {
  const [value, setValue] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = from.current;
    if (start === target) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      from.current = target;
      setValue(target);
      return;
    }
    const began = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, Math.max(0, now - began - 500) / 900);
      from.current = start + (target - start) * (1 - (1 - t) ** 3);
      setValue(from.current);
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return value;
}

export function BookPile({ books, onOpen }: { books: PileBook[]; onOpen: (id: number) => void }) {
  // 방금 늘어난 책만 위에서 떨어지게 한다. 처음 화면을 열 때는 움직이지 않는다.
  const known = useRef(new Set(books.map((b) => b.id)));
  const [dropped, setDropped] = useState<Set<number>>(new Set());
  // 값이 바뀔 때마다 더미가 위에서 아래로 한 번 출렁인다.
  const [wave, setWave] = useState(0);
  const [pulled, setPulled] = useState<number | null>(null);
  const topRef = useRef<HTMLElement>(null);
  const ids = books.map((b) => b.id).join(",");
  useEffect(() => {
    const fresh = books.filter((b) => !known.current.has(b.id)).map((b) => b.id);
    known.current = new Set(books.map((b) => b.id));
    if (fresh.length === 0) return;
    setDropped(new Set(fresh));
    setWave((n) => n + 1);
    topRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);

  // 나중에 기록한 책이 위로 오게 한다.
  const pile = [...books].sort((a, b) => b.id - a.id);
  const shown = pile.slice(0, SHOWN);
  const hidden = pile.length - shown.length;
  const pages = books.reduce((sum, b) => sum + pagesOf(b), 0);
  const done = books.filter((b) => !b.reading).length;
  const height = pages * CM_PER_PAGE;
  const shownHeight = useCountUp(height);
  const goal = GOALS.find(([, cm]) => cm > height);
  const passed = [...GOALS].reverse().find(([, cm]) => cm <= height);

  return (
    <section ref={topRef} aria-label="읽은 만큼 쌓인 책더미" className="scroll-mt-4 pt-8">
      <p className="font-display text-4xl">
        {books.length === 0 ? "첫 책을 기다리는 중" : <>약 {height < 10 ? shownHeight.toFixed(1) : Math.round(shownHeight)}cm 쌓았어요</>}
      </p>
      {books.length > 0 && (
        <p className="mt-1 text-lg font-semibold">
          {[
            done > 0 && `다 읽은 책 ${done}권`,
            done < books.length && `읽는 중 ${books.length - done}권`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      <p className="mt-1 text-lg text-[var(--dim)]">
        {books.length === 0
          ? "다 읽었거나 읽고 있는 책을 찍으면 여기에 한 권씩 쌓여요"
          : passed && `${passed[0]}보다 높아요. `}
        {books.length > 0 && goal && `${goal[0]} 높이까지 ${(goal[1] - height).toFixed(goal[1] - height < 10 ? 1 : 0)}cm 남았어요`}
      </p>

      <ol className="mt-4 flex flex-col items-center">
        {shown.map((book, i) => (
          <li
            key={book.id}
            className={`flex w-full justify-center ${dropped.has(book.id) ? "pile-drop" : ""}`}
          >
            <div
              key={wave}
              className={`flex w-full justify-center ${wave > 0 && !dropped.has(book.id) ? "pile-wave" : ""}`}
              style={{ animationDelay: `${(dropped.size > 0 ? 0.55 : 0) + i * 0.045}s` }}
            >
            <button
              type="button"
              onClick={() => {
                // 책이 더미에서 쏙 빠져나온 다음 기록을 연다.
                setPulled(book.id);
                setTimeout(() => {
                  setPulled(null);
                  onOpen(book.id);
                }, 220);
              }}
              aria-label={`${book.title}, ${book.reading ? `${book.readPages}쪽까지 읽는 중` : "다 읽음"}`}
              className={`pile-book relative flex items-center gap-2 overflow-hidden px-5 text-left text-white ${pulled === book.id ? "pile-pulled" : ""}`}
              style={{
                backgroundColor: book.color,
                // 두께는 읽은 쪽수에 비례하되, 제목을 읽고 누를 수 있는 범위로 둔다.
                height: Math.round(Math.min(64, 28 + pagesOf(book) * 0.07)),
                width: `${72 + ((book.id * 37) % 19)}%`,
                transform: `translateX(${((book.id * 53) % 13) - 6}px)`,
              }}
            >
              {book.reading && <Bookmark size={14} className="shrink-0" fill="currentColor" />}
              <span className="truncate text-lg font-semibold">{book.title}</span>
            </button>
            </div>
          </li>
        ))}
      </ol>
      <div className="h-1 rounded-full bg-[var(--text)]" aria-hidden />
      {books.length > 1 && (
        <button
          type="button"
          onClick={() => {
            setDropped(new Set());
            setWave((n) => n + 1);
          }}
          className="mx-auto mt-2 block px-3 text-base font-semibold text-[var(--dim)] underline underline-offset-4"
        >
          책더미 톡 치기
        </button>
      )}
      {hidden > 0 && (
        <p className="mt-2 text-center text-base text-[var(--dim)]">이 아래에 {hidden}권이 더 있어요</p>
      )}
    </section>
  );
}
