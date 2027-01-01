// 책 읽기 타이머: 시작할 때 누르고 끝나면 눌러, 오늘·이번 달 누적 시간을 쌓는다.
// 시작·끝 시각은 보여주지 않고 걸린 시간만 기록한다. 켜 둔 채 앱을 닫아도
// 서버에 시작 시점이 남아 있어 다시 열면 이어서 흐른다.
import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { FastForward, Play, Square, Timer, X } from "lucide-react";
import { api, type ApiResponse } from "./api";
import {
  HyperlapseGallery,
  HyperlapseRecorder,
  type HyperlapseItem,
} from "./Hyperlapse";

export type ReadingSession = ApiResponse<typeof api, "getState">["sessions"][number];

/** 누적 시간 표기: 45초 / 25분 / 1시간 5분 */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  if (seconds < 60) return `${seconds}초`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}분`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours}시간 ${rest}분` : `${hours}시간`;
}

/** 흐르는 타이머 표기: 07:32 / 1:07:32 */
function formatClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function todayISO(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function ReadingTimer({
  childId,
  color,
  sessions,
  hyperlapses,
  onChanged,
}: {
  childId: number;
  color: string;
  sessions: ReadingSession[];
  hyperlapses: HyperlapseItem[];
  onChanged: (message: string) => void;
}) {
  const [hyperlapseOpen, setHyperlapseOpen] = useState(false);
  const mine = sessions.filter((s) => s.childId === childId);
  const running = mine.find((s) => s.running) ?? null;

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const elapsed = running ? Math.max(0, (now - running.startedAt) / 1000) : 0;
  const today = todayISO();
  const month = today.slice(0, 7);
  const doneSeconds = (match: (s: ReadingSession) => boolean) =>
    mine.filter((s) => !s.running && match(s)).reduce((sum, s) => sum + s.seconds, 0);
  const todayTotal =
    doneSeconds((s) => s.date === today) + (running?.date === today ? elapsed : 0);
  const monthTotal =
    doneSeconds((s) => s.date.startsWith(month)) +
    (running?.date.startsWith(month) ? elapsed : 0);

  const start = useMutation({
    mutationFn: () => api.startTimer({ childId, date: todayISO() }),
    onSuccess: () => onChanged("독서 타이머 시작! 다 읽으면 눌러 주세요."),
    onError: () => onChanged("타이머를 시작하지 못했어요. 다시 눌러 주세요."),
  });
  const stop = useMutation({
    mutationFn: () => api.stopTimer({ childId }),
    onSuccess: (result) =>
      onChanged(
        result.seconds > 0
          ? `${formatDuration(result.seconds)} 읽었어요. 오늘 누적에 더했어요.`
          : "켜진 타이머가 없었어요.",
      ),
    onError: () => onChanged("기록하지 못했어요. 다시 눌러 주세요."),
  });
  const cancel = useMutation({
    mutationFn: () => api.cancelTimer({ childId }),
    onSuccess: () => onChanged("타이머를 기록하지 않고 껐어요."),
    onError: () => onChanged("끄지 못했어요. 다시 눌러 주세요."),
  });
  const busy = start.isPending || stop.isPending || cancel.isPending;

  return (
    <section
      aria-label="독서 타이머"
      className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-display text-xl">
          <Timer size={20} className="text-[var(--brass)]" aria-hidden />
          독서 타이머
        </h2>
        <div className="flex gap-4 text-right">
          <div>
            <p className="font-display text-xl leading-tight tabular-nums">
              {formatDuration(todayTotal)}
            </p>
            <p className="text-xs text-[var(--dim)]">오늘</p>
          </div>
          <div>
            <p className="font-display text-xl leading-tight tabular-nums">
              {formatDuration(monthTotal)}
            </p>
            <p className="text-xs text-[var(--dim)]">이번 달</p>
          </div>
        </div>
      </div>

      {running ? (
        <>
          <p
            className="mt-2 text-center font-display text-5xl tabular-nums tracking-wide"
            style={{ color }}
            aria-label={`읽는 중, ${formatDuration(elapsed)} 지났어요`}
          >
            {formatClock(elapsed)}
          </p>
          <p className="mt-1 text-center text-sm text-[var(--dim)]">
            {elapsed > 6 * 3600
              ? "타이머가 오래 켜져 있어요. 끄는 걸 잊었다면 기록하지 않고 끌 수 있어요."
              : "읽는 중이에요. 다 읽으면 아래 버튼을 눌러 주세요."}
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => stop.mutate()}
              disabled={busy}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl px-6 py-3 font-display text-xl tracking-wide text-[#f5ecd7] shadow-[0_6px_16px_rgba(42,26,16,0.3)] disabled:opacity-50"
              style={{ backgroundColor: color }}
            >
              <Square size={20} fill="currentColor" aria-hidden />
              다 읽었어요 · 기록하기
            </button>
            <button
              type="button"
              onClick={() => cancel.mutate()}
              disabled={busy}
              aria-label="타이머 기록하지 않고 끄기"
              className="flex items-center justify-center gap-1 rounded-xl border border-[var(--border)] px-3 py-3 text-sm text-[var(--dim)] disabled:opacity-50"
            >
              <X size={16} aria-hidden />
              기록 없이 끄기
            </button>
          </div>
        </>
      ) : (
        <button
          type="button"
          onClick={() => start.mutate()}
          disabled={busy}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-[#dcbc6a]/60 bg-[linear-gradient(180deg,#c9a44e,#a87f34)] px-6 py-3 font-display text-xl tracking-wide text-[#2a1a10] shadow-[0_6px_16px_rgba(42,26,16,0.3)] disabled:opacity-50"
        >
          <Play size={22} fill="currentColor" aria-hidden />
          읽기 시작
        </button>
      )}

      <button
        type="button"
        onClick={() => setHyperlapseOpen(true)}
        className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] px-6 py-2.5 font-display text-lg tracking-wide"
      >
        <FastForward size={19} className="text-[var(--brass)]" aria-hidden />
        {running ? "하이퍼랩스 켜기" : "하이퍼랩스로 찍으며 읽기"}
      </button>

      <HyperlapseGallery
        items={hyperlapses.filter((h) => h.childId === childId)}
        onChanged={onChanged}
      />

      {hyperlapseOpen && (
        <HyperlapseRecorder
          childId={childId}
          color={color}
          timerRunning={running !== null}
          onClose={() => setHyperlapseOpen(false)}
          onChanged={onChanged}
        />
      )}
    </section>
  );
}
