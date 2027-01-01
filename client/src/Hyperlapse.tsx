// 독서 하이퍼랩스: 읽는 동안 몇 초 간격으로 화면을 찍어 짧은 영상으로
// 이어 붙인다. 타이머와 같이 켜지고, 다 읽으면 영상과 읽은 시간을 함께
// 남긴다. 찍는 동안 앱 화면이 켜져 있어야 한다(화면 꺼짐 방지 요청).
import { useEffect, useRef, useState } from "react";
import {
  Download,
  FastForward,
  Play,
  Square,
  SwitchCamera,
  Trash2,
  X,
} from "lucide-react";
import { bytesToBase64 } from "@hatch/space-sdk/client";
import { api, type ApiResponse } from "./api";

/** 누적 시간 표기: 45초 / 25분 / 1시간 5분 (ReadingTimer와 같은 표기) */
function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  if (seconds < 60) return `${seconds}초`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}분`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours}시간 ${rest}분` : `${hours}시간`;
}

export type HyperlapseItem = ApiResponse<typeof api, "getState">["hyperlapses"][number];

const FRAME_W = 540;
const FRAME_H = 720;
const FPS = 15;
const MAX_FRAMES = 900;

function todayISO(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function formatClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function pickMimeType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  const candidates = [
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
    "video/mp4",
  ];
  return candidates.find((c) => MediaRecorder.isTypeSupported(c)) ?? null;
}

async function blobToBase64(blob: Blob): Promise<string> {
  return bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
}

/* ---------- 저장된 하이퍼랩스 모아보기 ---------- */

export function HyperlapseGallery({
  items,
  onChanged,
}: {
  items: HyperlapseItem[];
  onChanged: (message: string) => void;
}) {
  const [openId, setOpenId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  const open = items.find((h) => h.id === openId) ?? null;
  if (items.length === 0) return null;

  const remove = async (id: number) => {
    setDeleting(true);
    try {
      await api.deleteHyperlapse({ hyperlapseId: id });
      setOpenId(null);
      onChanged("하이퍼랩스를 지웠어요.");
    } catch {
      onChanged("지우지 못했어요. 다시 눌러 주세요.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="mt-4">
      <h3 className="flex items-center gap-1.5 font-display text-lg">
        <FastForward size={17} className="text-[var(--brass)]" aria-hidden />
        하이퍼랩스 {items.length}편
      </h3>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {items.slice(0, 9).map((h) => (
          <button
            key={h.id}
            type="button"
            onClick={() => setOpenId(h.id)}
            aria-label={`${h.date} 하이퍼랩스 보기, ${formatDuration(h.seconds)} 읽은 기록`}
            className="relative overflow-hidden rounded-xl border border-[var(--border)] bg-black text-left"
          >
            {h.videoUrl ? (
              <video
                src={`${h.videoUrl}#t=0.1`}
                muted
                playsInline
                preload="metadata"
                className="aspect-[3/4] w-full object-cover"
              />
            ) : (
              <span className="flex aspect-[3/4] w-full items-center justify-center text-sm text-white/70">
                영상 없음
              </span>
            )}
            <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent px-2 pb-1.5 pt-5 text-xs font-medium text-white">
              {h.date.slice(5).replace("-", "/")} · {formatDuration(h.seconds)}
            </span>
            <span className="absolute inset-0 flex items-center justify-center">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white">
                <Play size={16} fill="currentColor" aria-hidden />
              </span>
            </span>
          </button>
        ))}
      </div>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="하이퍼랩스 재생"
        >
          <div className="sheet-up w-full max-w-sm rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 pb-safe-offset-4 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <p className="font-display text-lg">
                {open.date} · {formatDuration(open.seconds)} 읽었어요
              </p>
              <button
                type="button"
                aria-label="하이퍼랩스 닫기"
                onClick={() => setOpenId(null)}
                className="flex h-9 w-9 min-h-0 items-center justify-center rounded-full border border-[var(--border)]"
              >
                <X size={16} aria-hidden />
              </button>
            </div>
            {open.videoUrl ? (
              <video
                src={open.videoUrl}
                controls
                autoPlay
                loop
                playsInline
                className="mt-3 aspect-[3/4] w-full rounded-xl bg-black object-contain"
              />
            ) : (
              <p className="mt-3 rounded-xl bg-[var(--surface-alt)] p-6 text-center text-sm text-[var(--dim)]">
                영상을 불러오지 못했어요.
              </p>
            )}
            <div className="mt-3 flex gap-2">
              {open.videoUrl && (
                <a
                  href={open.videoUrl}
                  download={`pagelog-hyperlapse-${open.date}.${open.mimeType === "video/mp4" ? "mp4" : "webm"}`}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] px-4 py-2.5 font-medium"
                >
                  <Download size={16} aria-hidden />
                  영상 내려받기
                </a>
              )}
              <button
                type="button"
                onClick={() => void remove(open.id)}
                disabled={deleting}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] px-4 py-2.5 text-[var(--dim)] disabled:opacity-50"
              >
                <Trash2 size={16} aria-hidden />
                지우기
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- 하이퍼랩스 찍기 ---------- */

type Phase = "setup" | "recording" | "rendering" | "preview" | "error";

export function HyperlapseRecorder({
  childId,
  color,
  timerRunning,
  onClose,
  onChanged,
}: {
  childId: number;
  color: string;
  timerRunning: boolean;
  onClose: () => void;
  onChanged: (message: string) => void;
}) {
  const [phase, setPhase] = useState<Phase>("setup");
  const [intervalSec, setIntervalSec] = useState(5);
  const [front, setFront] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const [frameCount, setFrameCount] = useState(0);
  const [renderPct, setRenderPct] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [errorText, setErrorText] = useState("");
  const [saving, setSaving] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const framesRef = useRef<string[]>([]);
  const startedAtRef = useRef(0);
  const captureTimerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const tickTimerRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const resultBlobRef = useRef<Blob | null>(null);
  const resultMimeRef = useRef<"video/webm" | "video/mp4">("video/webm");
  const readSecondsRef = useRef(0);
  const frontRef = useRef(front);
  frontRef.current = front;

  const stopCamera = () => {
    clearInterval(captureTimerRef.current);
    clearInterval(tickTimerRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void wakeLockRef.current?.release().catch(() => undefined);
    wakeLockRef.current = null;
  };

  useEffect(
    () => () => {
      stopCamera();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const captureFrame = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    if (framesRef.current.length >= MAX_FRAMES) return;
    const canvas = document.createElement("canvas");
    canvas.width = FRAME_W;
    canvas.height = FRAME_H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const targetRatio = FRAME_W / FRAME_H;
    const srcRatio = video.videoWidth / video.videoHeight;
    let sw = video.videoWidth;
    let sh = video.videoHeight;
    if (srcRatio > targetRatio) sw = sh * targetRatio;
    else sh = sw / targetRatio;
    const sx = (video.videoWidth - sw) / 2;
    const sy = (video.videoHeight - sh) / 2;
    if (frontRef.current) {
      ctx.translate(FRAME_W, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, FRAME_W, FRAME_H);
    framesRef.current.push(canvas.toDataURL("image/jpeg", 0.72));
    setFrameCount(framesRef.current.length);
  };

  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorText("이 기기에서는 카메라를 열 수 없어요.");
      setPhase("error");
      return;
    }
    if (!pickMimeType()) {
      setErrorText("이 브라우저에서는 영상을 만들 수 없어요.");
      setPhase("error");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: front ? "user" : "environment" },
          width: { ideal: 1280 },
          height: { ideal: 960 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (!timerRunning) {
        await api.startTimer({ childId, date: todayISO() }).catch(() => undefined);
        onChanged("독서 타이머와 하이퍼랩스를 같이 켰어요.");
      }
      framesRef.current = [];
      setFrameCount(0);
      setElapsed(0);
      startedAtRef.current = Date.now();
      setPhase("recording");
      // 화면이 꺼지지 않게 요청한다(지원 기기에서만).
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
      };
      nav.wakeLock
        ?.request("screen")
        .then((lock) => {
          wakeLockRef.current = lock;
        })
        .catch(() => undefined);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
        setTimeout(captureFrame, 600);
      });
      captureTimerRef.current = setInterval(captureFrame, intervalSec * 1000);
      tickTimerRef.current = setInterval(
        () => setElapsed((Date.now() - startedAtRef.current) / 1000),
        1000,
      );
    } catch {
      setErrorText("카메라를 열지 못했어요. 카메라 권한을 허용했는지 확인해 주세요.");
      setPhase("error");
    }
  };

  const renderVideo = async () => {
    const frames = framesRef.current;
    readSecondsRef.current = Math.max(
      1,
      Math.round((Date.now() - startedAtRef.current) / 1000),
    );
    stopCamera();
    if (frames.length < 2) {
      setErrorText("너무 짧게 찍혔어요. 조금 더 읽고 다시 찍어 보세요.");
      setPhase("error");
      return;
    }
    setPhase("rendering");
    setRenderPct(0);
    try {
      const images = await Promise.all(
        frames.map(
          (src) =>
            new Promise<HTMLImageElement>((resolve, reject) => {
              const img = new Image();
              img.onload = () => resolve(img);
              img.onerror = reject;
              img.src = src;
            }),
        ),
      );
      const canvas = document.createElement("canvas");
      canvas.width = FRAME_W;
      canvas.height = FRAME_H;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("canvas");
      const mimeType = pickMimeType();
      if (!mimeType) throw new Error("recorder");
      resultMimeRef.current = mimeType.includes("mp4") ? "video/mp4" : "video/webm";
      const stream = canvas.captureStream(FPS);
      const recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: 1_800_000,
      });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      const done = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: resultMimeRef.current }));
      });
      recorder.start(200);
      for (let i = 0; i < images.length; i++) {
        const img = images[i];
        if (img) ctx.drawImage(img, 0, 0, FRAME_W, FRAME_H);
        setRenderPct(Math.round(((i + 1) / images.length) * 100));
        await new Promise((r) => setTimeout(r, 1000 / FPS));
      }
      recorder.stop();
      const blob = await done;
      resultBlobRef.current = blob;
      setPreviewUrl(URL.createObjectURL(blob));
      setPhase("preview");
    } catch {
      setErrorText("영상을 만들지 못했어요. 다시 찍어 보세요.");
      setPhase("error");
    }
  };

  const save = async (alsoStopTimer: boolean) => {
    const blob = resultBlobRef.current;
    if (!blob || saving) return;
    setSaving(true);
    try {
      await api.saveHyperlapse({
        childId,
        date: todayISO(),
        seconds: readSecondsRef.current,
        mimeType: resultMimeRef.current,
        dataBase64: await blobToBase64(blob),
      });
      if (alsoStopTimer) {
        const result = await api.stopTimer({ childId }).catch(() => ({ seconds: 0 }));
        onChanged(
          result.seconds > 0
            ? `하이퍼랩스를 저장했어요. ${formatDuration(result.seconds)} 읽은 기록도 남겼어요.`
            : "하이퍼랩스를 저장했어요.",
        );
      } else {
        onChanged("하이퍼랩스를 저장했어요. 타이머는 계속 흐르고 있어요.");
      }
      onClose();
    } catch {
      onChanged("하이퍼랩스를 저장하지 못했어요. 다시 눌러 주세요.");
      setSaving(false);
    }
  };

  const discard = () => {
    onChanged("하이퍼랩스를 버렸어요. 타이머는 그대로예요.");
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="독서 하이퍼랩스"
    >
      <div className="sheet-up max-h-[94dvh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-[var(--border)] bg-[var(--surface)] p-5 pb-safe-offset-5 shadow-2xl sm:rounded-2xl">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-display text-2xl">
            <FastForward size={22} className="text-[var(--brass)]" aria-hidden />
            하이퍼랩스
          </h2>
          {phase !== "recording" && phase !== "rendering" && (
            <button
              type="button"
              aria-label="하이퍼랩스 닫기"
              onClick={onClose}
              className="flex h-9 w-9 min-h-0 items-center justify-center rounded-full border border-[var(--border)]"
            >
              <X size={16} aria-hidden />
            </button>
          )}
        </div>

        {phase === "setup" && (
          <>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              읽는 동안 몇 초 간격으로 화면을 찍어 짧은 영상으로 이어 붙여요.
              {timerRunning
                ? " 지금 흐르는 타이머와 함께 찍혀요."
                : " 독서 타이머도 같이 켜져요."}{" "}
              찍는 동안 이 화면을 켜 둔 채로 두세요.
            </p>
            <p className="mt-4 text-sm font-medium">찍는 간격</p>
            <div className="mt-1.5 flex gap-2" role="group" aria-label="찍는 간격 고르기">
              {[3, 5, 10].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setIntervalSec(sec)}
                  aria-pressed={intervalSec === sec}
                  className={`flex-1 rounded-xl border px-3 py-2.5 font-medium ${
                    intervalSec === sec
                      ? "border-transparent text-[#f5ecd7]"
                      : "border-[var(--border)] text-[var(--dim)]"
                  }`}
                  style={intervalSec === sec ? { backgroundColor: color } : undefined}
                >
                  {sec}초마다
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-[var(--dim)]">
              30분 읽으면 약 {Math.round((30 * 60) / intervalSec / FPS)}초 영상이 돼요.
            </p>
            <p className="mt-4 text-sm font-medium">카메라</p>
            <div className="mt-1.5 flex gap-2" role="group" aria-label="카메라 고르기">
              <button
                type="button"
                onClick={() => setFront(true)}
                aria-pressed={front}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 font-medium ${
                  front
                    ? "border-transparent text-[#f5ecd7]"
                    : "border-[var(--border)] text-[var(--dim)]"
                }`}
                style={front ? { backgroundColor: color } : undefined}
              >
                <SwitchCamera size={16} aria-hidden />
                앞 카메라 (읽는 모습)
              </button>
              <button
                type="button"
                onClick={() => setFront(false)}
                aria-pressed={!front}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 font-medium ${
                  !front
                    ? "border-transparent text-[#f5ecd7]"
                    : "border-[var(--border)] text-[var(--dim)]"
                }`}
                style={!front ? { backgroundColor: color } : undefined}
              >
                <SwitchCamera size={16} aria-hidden />
                뒤 카메라 (책 쪽)
              </button>
            </div>
            <button
              type="button"
              onClick={() => void start()}
              className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl border border-[#dcbc6a]/60 bg-[linear-gradient(180deg,#c9a44e,#a87f34)] px-6 py-3 font-display text-xl tracking-wide text-[#2a1a10] shadow-[0_6px_16px_rgba(42,26,16,0.3)]"
            >
              <Play size={22} fill="currentColor" aria-hidden />
              하이퍼랩스 켜고 읽기 시작
            </button>
          </>
        )}

        {phase === "recording" && (
          <>
            <div className="relative mt-3 overflow-hidden rounded-2xl bg-black">
              <video
                ref={videoRef}
                muted
                playsInline
                autoPlay
                aria-label="하이퍼랩스 카메라 화면"
                className="aspect-[3/4] w-full object-cover"
                style={front ? { transform: "scaleX(-1)" } : undefined}
              />
              <span className="absolute left-3 top-3 flex items-center gap-1.5 rounded-full bg-black/55 px-2.5 py-1 text-xs font-bold text-white">
                <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" aria-hidden />
                찍는 중
              </span>
              <span className="absolute right-3 top-3 rounded-full bg-black/55 px-2.5 py-1 text-xs font-bold tabular-nums text-white">
                {frameCount}장 · 약 {Math.max(1, Math.round(frameCount / FPS))}초 영상
              </span>
            </div>
            <p
              className="mt-3 text-center font-display text-5xl tabular-nums tracking-wide"
              style={{ color }}
              aria-label={`읽는 중, ${formatDuration(elapsed)} 지났어요`}
            >
              {formatClock(elapsed)}
            </p>
            <p className="mt-1 text-center text-sm text-[var(--dim)]">
              {frameCount >= MAX_FRAMES
                ? "찍을 수 있는 장수를 다 채웠어요. 마무리해 주세요."
                : "읽는 중이에요. 다 읽으면 아래 버튼을 눌러 주세요."}
            </p>
            <button
              type="button"
              onClick={() => void renderVideo()}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl px-6 py-3 font-display text-xl tracking-wide text-[#f5ecd7] shadow-[0_6px_16px_rgba(42,26,16,0.3)]"
              style={{ backgroundColor: color }}
            >
              <Square size={20} fill="currentColor" aria-hidden />
              다 읽었어요 · 영상 만들기
            </button>
          </>
        )}

        {phase === "rendering" && (
          <div className="py-10 text-center">
            <FastForward size={36} className="mx-auto animate-pulse text-[var(--brass)]" aria-hidden />
            <p className="mt-3 font-display text-xl">영상으로 이어 붙이는 중이에요…</p>
            <div
              className="mx-auto mt-4 h-2.5 w-full max-w-xs overflow-hidden rounded-full bg-[var(--surface-alt)]"
              role="progressbar"
              aria-valuenow={renderPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="영상 만드는 진행률"
            >
              <div
                className="h-full rounded-full transition-[width] duration-150"
                style={{ width: `${renderPct}%`, backgroundColor: color }}
              />
            </div>
            <p className="mt-2 text-sm tabular-nums text-[var(--dim)]">{renderPct}%</p>
          </div>
        )}

        {phase === "preview" && previewUrl && (
          <>
            <video
              src={previewUrl}
              controls
              autoPlay
              loop
              playsInline
              aria-label="만들어진 하이퍼랩스 미리보기"
              className="mt-3 aspect-[3/4] w-full rounded-2xl bg-black object-contain"
            />
            <p className="mt-2 text-center text-sm text-[var(--dim)]">
              {formatDuration(readSecondsRef.current)} 읽은 모습이{" "}
              {Math.max(1, Math.round(frameCount / FPS))}초 영상이 됐어요.
            </p>
            <button
              type="button"
              onClick={() => void save(true)}
              disabled={saving}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl px-6 py-3 font-display text-xl tracking-wide text-[#f5ecd7] shadow-[0_6px_16px_rgba(42,26,16,0.3)] disabled:opacity-50"
              style={{ backgroundColor: color }}
            >
              {saving ? "저장하는 중…" : "저장하고 다 읽었어요"}
            </button>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => void save(false)}
                disabled={saving}
                className="flex-1 rounded-xl border border-[var(--border)] px-4 py-2.5 font-medium disabled:opacity-50"
              >
                영상만 저장하고 계속 읽기
              </button>
              <button
                type="button"
                onClick={discard}
                disabled={saving}
                className="rounded-xl border border-[var(--border)] px-4 py-2.5 text-[var(--dim)] disabled:opacity-50"
              >
                버리기
              </button>
            </div>
          </>
        )}

        {phase === "error" && (
          <>
            <p className="mt-3 rounded-xl bg-[var(--surface-alt)] p-4 text-center text-sm leading-relaxed">
              {errorText}
            </p>
            <button
              type="button"
              onClick={() => setPhase("setup")}
              className="mt-3 w-full rounded-xl border border-[var(--border)] px-4 py-2.5 font-medium"
            >
              다시 해보기
            </button>
          </>
        )}
      </div>
    </div>
  );
}
