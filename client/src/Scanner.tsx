import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { BarcodeFormat, DecodeHintType } from "@zxing/library";
import { Camera, Flashlight, FlashlightOff, ImageUp, Keyboard, ScanLine, X } from "lucide-react";
import { isBookIsbn, isIsbn10 } from "./isbn";
import { recognizers } from "./recognizers";

function makeReader() {
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13]);
  hints.set(DecodeHintType.TRY_HARDER, true);
  return new BrowserMultiFormatReader(hints);
}

// 기기 내장 바코드 인식(안드로이드 크롬 등)이 있으면 그쪽이 훨씬 빠르다.
// iOS 사파리는 없어서 ZXing으로 넘어간다.
type Mode = "barcode" | "text";

type DetectorLike = {
  detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]>;
};

function makeDetector(): DetectorLike | null {
  const ctor = (
    window as unknown as {
      BarcodeDetector?: new (options: { formats: string[] }) => DetectorLike;
    }
  ).BarcodeDetector;
  if (!ctor) return null;
  try {
    return new ctor({ formats: ["ean_13"] });
  } catch {
    return null;
  }
}

// 캔버스 한 장에서 ISBN을 찾는다. 내장 인식 → ZXing 순서.
async function decodeCanvas(
  canvas: HTMLCanvasElement,
  detector: DetectorLike | null,
  reader: BrowserMultiFormatReader,
  attempt: number,
): Promise<string | null> {
  if (detector) {
    try {
      const found = await detector.detect(canvas);
      for (const item of found) {
        const code = item.rawValue.replace(/\D/g, "");
        if (isBookIsbn(code)) return code;
      }
    } catch {
      // 내장 인식이 실패하면 ZXing으로 계속 시도한다.
    }
  }
  if (recognizers.barcode) {
    const code = await recognizers.barcode(canvas, attempt).catch(() => null);
    return code && isBookIsbn(code) ? code : null;
  }
  try {
    const code = reader.decodeFromCanvas(canvas).getText().replace(/\D/g, "");
    return isBookIsbn(code) ? code : null;
  } catch {
    return null;
  }
}

// 원본에서 잘라낸 영역을 캔버스로 만든다. 너무 크면 디코딩이 느려져 폭을 제한한다.
function cropCanvas(
  source: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  maxWidth: number,
  enlarge = 1,
): HTMLCanvasElement {
  const scale = Math.min(enlarge, maxWidth / sw);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx?.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// 화면에 실제로 보이는 부분(4:3)만 잘라낸 좌표. 세로로 든 폰은 영상 위아래가 많이 잘려 보인다.
function visibleArea(w: number, h: number) {
  const sw = Math.min(w, (h * 4) / 3);
  const sh = Math.min(h, (w * 3) / 4);
  return { x: (w - sw) / 2, y: (h - sh) / 2, w: sw, h: sh };
}

function rotated90(source: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = source.height;
  canvas.height = source.width;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx?.translate(canvas.width / 2, canvas.height / 2);
  ctx?.rotate(Math.PI / 2);
  ctx?.drawImage(source, -source.width / 2, -source.height / 2);
  return canvas;
}

// 정지 화면(촬영·사진) 한 장을 꼼꼼히 본다: 전체 → 가운데 → 옆으로 돌리기 → 겹치는 조각.
async function decodeStillImage(
  source: CanvasImageSource,
  width: number,
  height: number,
  mode: Mode,
): Promise<string | null> {
  if (mode === "text") {
    return (await recognizers.isbnText?.(cropCanvas(source, 0, 0, width, height, 2400))) ?? null;
  }
  const detector = makeDetector();
  const reader = makeReader();
  const crops: (() => HTMLCanvasElement)[] = [
    () => cropCanvas(source, 0, 0, width, height, 2000),
    () => cropCanvas(source, width * 0.15, height * 0.2, width * 0.7, height * 0.6, 2000),
    () => rotated90(cropCanvas(source, 0, 0, width, height, 2000)),
  ];
  // 책 뒤표지 전체를 찍으면 바코드가 작으므로 네 귀퉁이를 원본 크기로 다시 본다.
  for (const x of [0, 0.4]) {
    for (const y of [0.4, 0]) {
      crops.push(() => cropCanvas(source, width * x, height * y, width * 0.6, height * 0.6, 2400));
    }
  }
  for (const crop of crops) {
    const canvas = crop();
    // 비스듬한 각도까지 세 가지 방법으로 본다.
    for (let attempt = 0; attempt < (recognizers.barcode ? 3 : 1); attempt++) {
      const code = await decodeCanvas(canvas, detector, reader, attempt);
      if (code) return code;
    }
  }
  return null;
}

async function openCamera(): Promise<MediaStream> {
  // 해상도를 지정하지 않으면 휴대폰 기본값(640×480)으로 켜져 바코드 줄을 못 읽는다.
  // 후면 카메라 고해상도를 먼저 요청하고, 안 되면 단계적으로 낮춘다.
  const attempts: MediaStreamConstraints[] = [
    {
      video: {
        facingMode: { ideal: "environment" },
        // 작은 바코드는 화소가 많을수록 멀리서도 읽힌다.
        width: { ideal: 3840 },
        height: { ideal: 2160 },
      },
      audio: false,
    },
    { video: { facingMode: { ideal: "environment" } }, audio: false },
    { video: true, audio: false },
  ];
  let lastError: unknown = null;
  for (const constraints of attempts) {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (error) {
      lastError = error;
      const name = error instanceof DOMException ? error.name : "";
      // 권한 거부는 다시 요청해도 마찬가지라 바로 중단한다.
      if (name === "NotAllowedError" || name === "SecurityError") break;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("camera");
}

export function Scanner({
  onDetected,
  onClose,
}: {
  onDetected: (isbn: string) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const detectedRef = useRef(false);
  const [cameraState, setCameraState] = useState<"starting" | "on" | "error">("starting");
  const [cameraError, setCameraError] = useState("");
  const [hint, setHint] = useState("");
  const [mode, setMode] = useState<Mode>("barcode");
  const modeRef = useRef<Mode>("barcode");
  const [showTips, setShowTips] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);
  const [maxZoom, setMaxZoom] = useState(1);
  const [reading, setReading] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [manual, setManual] = useState("");
  const [manualError, setManualError] = useState("");

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const detector = makeDetector();
    const reader = makeReader();
    let attempt = 0;

    function succeed(code: string) {
      if (detectedRef.current) return;
      detectedRef.current = true;
      navigator.vibrate?.(80);
      onDetected(code);
    }

    // 흔들린 화면에서 숫자를 잘못 읽을 수 있어, 같은 번호가 두 번 나와야 받아들인다.
    let candidate = "";
    async function scanLoop() {
      if (cancelled || detectedRef.current) return;
      const video = videoRef.current;
      const current = modeRef.current;
      if (video && video.readyState >= 2 && video.videoWidth > 0) {
        const w = video.videoWidth;
        const h = video.videoHeight;
        const area = visibleArea(w, h);
        attempt += 1;
        let code: string | null;
        if (current === "text") {
          // 숫자 읽기는 가운데 띠만 본다.
          const strip = cropCanvas(video, area.x + area.w * 0.04, area.y + area.h * 0.36, area.w * 0.92, area.h * 0.28, 1400);
          code = (await recognizers.isbnText?.(strip).catch(() => null)) ?? null;
        } else {
          // 보이는 부분 전체와, 작은 바코드용으로 두 배 키운 가운데를 번갈아 본다.
          // 인식기가 시도마다 각도를 바꾸므로 세 번씩 묶어서 바꾼다.
          const round = Math.floor(attempt / 3);
          const canvas =
            round % 6 === 5
              ? cropCanvas(video, 0, 0, w, h, 1600)
              : round % 2 === 0
                ? cropCanvas(video, area.x, area.y, area.w, area.h, 1600)
                : cropCanvas(video, area.x + area.w * 0.2, area.y + area.h * 0.2, area.w * 0.6, area.h * 0.6, 1600, 2);
          code = await decodeCanvas(canvas, detector, reader, attempt);
        }
        if (cancelled) return;
        if (code && current === modeRef.current) {
          if (code === candidate) {
            succeed(code);
            return;
          }
          candidate = code;
        }
      }
      if (!cancelled && !detectedRef.current) {
        timer = setTimeout(() => void scanLoop(), candidate ? 20 : 40);
      }
    }

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        if (!cancelled) {
          setCameraError("이 기기에서는 카메라를 쓸 수 없어요.");
          setCameraState("error");
        }
        return;
      }
      try {
        const stream = await openCamera();
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => undefined);
        }
        const track = stream.getVideoTracks()[0];
        if (track) {
          // 파이어폭스 등에는 이 기능이 없다. 없으면 확대·손전등만 숨긴다.
          const caps = (track.getCapabilities?.() ?? {}) as unknown as {
            torch?: boolean;
            zoom?: { min: number; max: number };
          };
          if (!cancelled) setTorchSupported(Boolean(caps.torch));
          // 초점이 계속 바코드를 따라가게 한다(지원 기기만).
          await track
            .applyConstraints({
              advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet],
            })
            .catch(() => undefined);
          // 폰 카메라는 너무 가까우면 초점이 안 맞는다. 2배로 확대해 두면
          // 한 뼘 넘게 떨어져서도 바코드가 네모에 차서 또렷하게 찍힌다.
          if (caps.zoom && caps.zoom.max >= 2) {
            if (!cancelled) setMaxZoom(caps.zoom.max);
            await track
              .applyConstraints({ advanced: [{ zoom: 2 } as MediaTrackConstraintSet] })
              .then(() => !cancelled && setZoom(2))
              .catch(() => undefined);
          }
        }
        if (!cancelled) {
          setCameraState("on");
          void scanLoop();
        }
      } catch (error) {
        if (cancelled) return;
        const name = error instanceof DOMException ? error.name : "";
        setCameraError(
          name === "NotAllowedError" || name === "SecurityError"
            ? "카메라 권한이 꺼져 있어요. 앱·브라우저 설정에서 카메라를 허용해 주세요."
            : "카메라를 켤 수 없어요.",
        );
        setCameraState("error");
      }
    }

    void start();
    const tipTimer = setTimeout(() => {
      if (!cancelled && !detectedRef.current) setShowTips(true);
    }, 7000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(tipTimer);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
    // onDetected는 부모에서 안정적으로 유지된다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  }

  async function toggleZoom() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || zoom === null) return;
    // 1 → 2 → 3 → 4배(기기가 되는 데까지) → 다시 1배
    const next = zoom + 1 > Math.min(4, maxZoom) ? 1 : zoom + 1;
    try {
      await track.applyConstraints({ advanced: [{ zoom: next } as MediaTrackConstraintSet] });
      setZoom(next);
    } catch {
      setZoom(null);
    }
  }

  function changeMode(next: Mode) {
    modeRef.current = next;
    setMode(next);
    setHint("");
    setShowTips(false);
    setManualError("");
    if (next === "text" && recognizers.prepareText) {
      setPreparing(true);
      recognizers
        .prepareText()
        .catch(() =>
          setManualError("숫자 읽기를 준비하지 못했어요. 인터넷을 확인하거나 숫자를 직접 입력해 주세요."),
        )
        .finally(() => setPreparing(false));
    }
  }

  function refocus() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    void track
      .applyConstraints({ advanced: [{ focusMode: "single-shot" } as MediaTrackConstraintSet] })
      .then(() =>
        track.applyConstraints({
          advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet],
        }),
      )
      .catch(() => undefined);
  }

  // 라이브 인식이 안 될 때 지금 화면을 한 장 찍어 정밀하게 읽는다.
  async function captureFrame() {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    setHint("화면을 읽는 중이에요…");
    const code = await decodeStillImage(video, video.videoWidth, video.videoHeight, mode).catch(() => null);
    if (code) {
      if (!detectedRef.current) {
        detectedRef.current = true;
        navigator.vibrate?.(80);
        onDetected(code);
      }
    } else {
      setShowTips(true);
      setHint("아직 못 읽었어요. 조금 떨어져서 다시 비춰 주세요");
    }
  }

  async function handlePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setManualError("");
    setReading(true);
    try {
      let code: string | null = null;
      if ("createImageBitmap" in window) {
        const bitmap = await createImageBitmap(file);
        code = await decodeStillImage(bitmap, bitmap.width, bitmap.height, mode);
        bitmap.close();
      } else {
        const url = URL.createObjectURL(file);
        try {
          const img = new Image();
          await new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = () => reject(new Error("image"));
            img.src = url;
          });
          code = await decodeStillImage(img, img.naturalWidth, img.naturalHeight, mode);
        } finally {
          URL.revokeObjectURL(url);
        }
      }
      if (code) {
        if (!detectedRef.current) {
          detectedRef.current = true;
          navigator.vibrate?.(80);
          onDetected(code);
        }
      } else {
        setManualError(mode === "text" ? "사진에서 ISBN 숫자를 찾지 못했어요. 숫자가 크고 반듯하게 보이게 찍어 주세요." : "사진에서 바코드를 찾지 못했어요. 바코드가 크게 보이게 찍어 주세요.");
      }
    } catch {
      setManualError("사진을 읽지 못했어요. 다른 사진으로 다시 해 주세요.");
    } finally {
      setReading(false);
    }
  }

  function submitManual() {
    const digits = manual.replace(/[^0-9Xx]/g, "");
    if (digits.length !== 13 && digits.length !== 10) {
      setManualError("ISBN 13자리(또는 10자리) 숫자를 입력해 주세요.");
      return;
    }
    if (digits.length === 13 && !isBookIsbn(digits)) {
      setManualError("ISBN 숫자를 다시 확인해 주세요. 978이나 979로 시작해요.");
      return;
    }
    if (digits.length === 10 && !isIsbn10(digits.toUpperCase())) {
      setManualError("ISBN 숫자를 다시 확인해 주세요. 한 자리가 다른 것 같아요.");
      return;
    }
    onDetected(digits);
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-[var(--deep)] text-[var(--on-deep)]">
      <div className="pt-safe flex items-center justify-between px-4 py-3">
        <p className="font-display text-xl">책 찾기</p>
        <button
          type="button"
          aria-label="스캔 닫기"
          onClick={onClose}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10"
        >
          <X size={22} />
        </button>
      </div>

      {recognizers.isbnText && (
        <div className="mx-4 mb-3 grid shrink-0 grid-cols-2 gap-1 rounded-xl bg-white/10 p-1" role="group" aria-label="찾는 방법">
          {(["barcode", "text"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => changeMode(m)}
              className={`rounded-lg py-2 text-lg font-semibold ${mode === m ? "bg-[var(--on-deep)] text-[#2a1a10]" : ""}`}
            >
              {m === "barcode" ? "바코드" : "ISBN 숫자"}
            </button>
          ))}
        </div>
      )}

      <div
        className="relative mx-4 shrink-0 overflow-hidden rounded-2xl bg-black"
        style={{ aspectRatio: "4 / 3" }}
      >
        <video
          ref={videoRef}
          className="h-full w-full object-cover"
          playsInline
          muted
          autoPlay
          onClick={refocus}
        />
        {cameraState !== "error" && (
          <>
            <div
              className="pointer-events-none absolute inset-x-8 top-1/2 -translate-y-1/2 rounded-2xl border-2 border-white/80"
              style={{ height: mode === "text" ? "24%" : "46%" }}
            >
              <div className="scan-line absolute inset-x-3 h-0.5 rounded bg-[var(--brass-bright)]" />
            </div>
            <p className="absolute inset-x-0 bottom-3 px-4 text-center text-sm font-medium text-white drop-shadow">
              {cameraState === "starting"
                ? "카메라를 켜는 중이에요…"
                : preparing && mode === "text"
                  ? "숫자 읽기를 처음 준비하고 있어요…"
                  : hint ||
                  (mode === "text"
                    ? "‘ISBN’ 글자와 숫자를 네모 안에 맞춰 주세요"
                    : "책 뒷면 바코드를 네모 안에 맞춰 주세요")}
            </p>
            {zoom !== null && cameraState === "on" && (
              <button
                type="button"
                aria-label={`확대 ${zoom}배, 눌러서 바꾸기`}
                onClick={() => void toggleZoom()}
                className="absolute left-3 top-3 flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-base font-bold text-white"
              >
                {zoom}×
              </button>
            )}
            {torchSupported && cameraState === "on" && (
              <button
                type="button"
                aria-label={torchOn ? "손전등 끄기" : "손전등 켜기"}
                onClick={() => void toggleTorch()}
                className="absolute right-3 top-3 flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white"
              >
                {torchOn ? <FlashlightOff size={20} /> : <Flashlight size={20} />}
              </button>
            )}
          </>
        )}
        {cameraState === "error" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center">
            <Camera size={36} className="opacity-70" />
            <p className="text-sm leading-relaxed">
              {cameraError}
              <br />
              아래에서 ISBN을 직접 입력하거나 바코드 사진을 올려 주세요.
            </p>
          </div>
        )}
      </div>

      {showTips && cameraState === "on" && (
        <p className="mx-4 mt-3 rounded-2xl bg-white/10 px-4 py-3 text-sm leading-relaxed">
          {mode === "text"
            ? "숫자가 반듯하게 놓이도록 맞추고 잠깐 멈춰 주세요. ISBN은 책 뒤표지 아래나 맨 앞·뒤 안쪽 장에 적혀 있어요."
            : "바코드가 작아도 가까이 대지 말고 한 뼘 넘게 떨어져 주세요. 왼쪽 위 배율 버튼이 보이면 눌러서 키울 수 있어요. 반사되면 책을 살짝 기울여 보세요. 그래도 안 되면 아래에서 사진을 찍어 주세요."}
        </p>
      )}

      <div className="mt-4 space-y-3 px-4 pb-safe-offset-4">
        {cameraState === "on" && (
          <button
            type="button"
            onClick={() => void captureFrame()}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] px-4 py-3 font-display text-lg text-[var(--on-accent)]"
          >
            <ScanLine size={20} />
            지금 화면으로 찾기
          </button>
        )}

        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-2xl bg-white/10 px-4 py-3 font-medium">
          <ImageUp size={20} />
          {reading ? "사진을 읽는 중이에요…" : "사진을 찍어서 찾기"}
          <input
            type="file"
            accept="image/*"
            aria-label="사진 올리기"
            className="sr-only"
            onChange={handlePhoto}
          />
        </label>

        <div className="rounded-2xl bg-white/10 p-3">
          <label htmlFor="isbn-manual" className="mb-2 flex items-center gap-2 text-sm font-medium">
            <Keyboard size={18} /> ISBN 직접 입력
          </label>
          <div className="flex gap-2">
            <input
              id="isbn-manual"
              inputMode="text"
              placeholder="13자리 또는 10자리"
              value={manual}
              onChange={(e) => {
                setManual(e.target.value);
                setManualError("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitManual();
              }}
              className="min-w-0 flex-1 rounded-xl bg-white px-3 py-2.5 text-base text-[#2e2118] outline-none"
            />
            <button
              type="button"
              onClick={submitManual}
              className="shrink-0 rounded-xl bg-[var(--accent)] px-4 font-display text-lg text-[var(--on-accent)]"
            >
              찾기
            </button>
          </div>
          {manualError && (
            <p role="alert" className="mt-2 text-sm text-[#ffb4a6]">
              {manualError}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
