// 읽는 중인 책만 모아, 책장을 열자마자 오늘 읽은 쪽수를 적는 곳.
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { BookOpen } from "lucide-react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api } from "./api";

const FIELDS = actionFields<typeof Actions>();

export type OpenBook = { id: number; title: string; currentPage: number; pages: number | null };

export function ReadingNow({
  books,
  color,
  onOpen,
  onSaved,
}: {
  books: OpenBook[];
  color: string;
  onOpen: (id: number) => void;
  onSaved: (message: string) => void;
}) {
  if (books.length === 0) return null;
  return (
    <section aria-labelledby="reading-now-title" className="pt-5">
      <h2 id="reading-now-title" className="flex items-center gap-2 font-display text-2xl">
        <BookOpen size={20} className="text-[var(--brass)]" aria-hidden /> 읽는 중인 책 {books.length}권
      </h2>
      <ul className="mt-2 space-y-2">
        {books.map((book) => (
          // 다른 곳에서 쪽수가 바뀌면 입력칸도 새 값으로 시작한다.
          <Row key={`${book.id}-${book.currentPage}`} book={book} color={color} onOpen={onOpen} onSaved={onSaved} />
        ))}
      </ul>
    </section>
  );
}

function Row({
  book,
  color,
  onOpen,
  onSaved,
}: {
  book: OpenBook;
  color: string;
  onOpen: (id: number) => void;
  onSaved: (message: string) => void;
}) {
  const [page, setPage] = useState(book.currentPage > 0 ? String(book.currentPage) : "");
  const save = useMutation({
    mutationFn: () => api.updateProgress({ recordId: book.id, currentPage: Number(page) || 0 }),
    onSuccess: (result) =>
      onSaved(
        result.status === "done"
          ? "마지막 쪽까지 다 읽었어요! 완독한 책이 됐어요."
          : `${result.currentPage.toLocaleString()}쪽까지 저장했어요.`,
      ),
  });
  const percent = book.pages ? Math.min(100, Math.round((book.currentPage / book.pages) * 100)) : null;
  const changed = page !== "" && Number(page) !== book.currentPage;

  return (
    <li className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <button type="button" onClick={() => onOpen(book.id)} className="min-w-0 truncate text-left text-lg font-semibold">
          {book.title}
        </button>
        {percent !== null && <span className="shrink-0 text-lg tabular-nums text-[var(--dim)]">{percent}%</span>}
      </div>
      {percent !== null && (
        <div className="mb-2.5 h-2.5 overflow-hidden rounded-full bg-[var(--surface-alt)]" aria-hidden>
          <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${percent}%`, backgroundColor: color }} />
        </div>
      )}
      <form
        className="flex items-center gap-2 text-lg"
        onSubmit={(event) => {
          event.preventDefault();
          if (changed) save.mutate();
        }}
      >
        <input
          aria-label={`${book.title} 지금까지 읽은 쪽수`}
          inputMode="numeric"
          {...FIELDS.updateProgress.currentPage}
          value={page}
          placeholder="쪽수"
          onFocus={(e) => e.target.select()}
          onChange={(e) => setPage(e.target.value.replace(/\D/g, ""))}
          className="w-20 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-center outline-none focus:border-[var(--brass)]"
        />
        <span className="min-w-0 flex-1 text-[var(--dim)]">{book.pages ? `/ ${book.pages.toLocaleString()}쪽` : "쪽까지 읽었어요"}</span>
        <button
          type="submit"
          disabled={!changed || save.isPending}
          className="shrink-0 rounded-lg bg-[var(--accent)] px-4 font-semibold text-[var(--on-accent)] disabled:opacity-40"
        >
          쪽수 저장
        </button>
      </form>
      {save.isError && <p role="alert" className="mt-1.5 text-base text-[#a03a2a]">저장하지 못했어요. 다시 눌러 주세요.</p>}
    </li>
  );
}
