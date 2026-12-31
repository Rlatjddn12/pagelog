import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { BarcodeFormat, DecodeHintType } from "@zxing/library";
import { Camera, Flashlight, FlashlightOff, ImageUp, Keyboard, ScanLine, X } from "lucide-react";

// 책 바코드(EAN-13, 978/979로 시작하는 ISBN)만 받아들인다.
// 한국 책에는 부가기호 5자리 바코드가 함께 있어 그건 무시하고 계속 스캔한다.
export function isBookIsbn(code: string): boolean {
  if (!/^97[89]\d{10}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(code[i] ?? 0) * (i % 2 === 0 ? 1 : 3);
  return String((10 - (sum % 10)) % 10) === code[12];
}

function makeReader() {
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13]);
  hints.set(DecodeHintType.TRY_HARDER, true);
  return new BrowserMultiFormatReader(hints);
}

// 기기 내장 바코드 인식(안드로이드 크롬 등)이 있으면 그쪽이 훨씬 빠르다.
// iOS 사파리는 없어서 ZXing으로 넘어간다.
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
): HTMLCanvasElement {
  const scale = Math.min(1, maxWidth / sw);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx?.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// 정지 화면(촬영·사진) 한 장을 여러 방식으로 시도한다: 전체 → 가운데 확대 → 90도 회전.
async function decodeStillImage(
  source: CanvasImageSource,
  width: number,
  height: number,
): Promise<string | null> {
  const detector = makeDetector();
  const reader = makeReader();
  const attempts: HTMLCanvasElement[] = [
    cropCanvas(source, 0, 0, width, height, 2000),
    cropCanvas(source, width * 0.04, height * 0.2, width * 0.92, height * 0.6, 2000),
  ];
  const rotated = document.createElement("canvas");
  const rScale = Math.min(1, 2000 / height);
  rotated.width = Math.max(1, Math.round(height * rScale));
  rotated.height = Math.max(1, Math.round(width * rScale));
  const rCtx = rotated.getContext("2d", { willReadFrequently: true });
  if (rCtx) {
    rCtx.translate(rotated.width / 2, rotated.height / 2);
    rCtx.rotate(Math.PI / 2);
    rCtx.drawImage(source, -rotated.height / 2, -rotated.width / 2, rotated.height, rotated.width);
    attempts.push(rotated);
  }
  for (const canvas of attempts) {
    const code = await decodeCanvas(canvas, detector, reader);
    if (code) return code;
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
        width: { ideal: 1920 },
        height: { ideal: 1080 },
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
  const [hint, setHint] = useState("책 뒷면 바코드를 네모 안에 맞춰 주세요");
  const [showTips, setShowTips] = useState(false);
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

    async function scanLoop() {
      if (cancelled || detectedRef.current) return;
      const video = videoRef.current;
      if (video && video.readyState >= 2 && video.videoWidth > 0) {
        const w = video.videoWidth;
        const h = video.videoHeight;
        attempt += 1;
        // 가이드 네모 안쪽(가운데)을 주로 보고, 가끔 전체 화면도 본다.
        const canvas =
          attempt % 4 === 0
            ? cropCanvas(video, 0, 0, w, h, 1280)
            : cropCanvas(video, w * 0.04, h * 0.2, w * 0.92, h * 0.6, 1600);
        const code = await decodeCanvas(canvas, detector, reader);
        if (code) {
          succeed(code);
          return;
        }
      }
      if (!cancelled && !detectedRef.current) {
        timer = setTimeout(() => void scanLoop(), 120);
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
          const caps = track.getCapabilities() as unknown as { torch?: boolean };
          if (!cancelled) setTorchSupported(Boolean(caps.torch));
          // 초점이 계속 바코드를 따라가게 한다(지원 기기만).
          await track
            .applyConstraints({
              advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet],
            })
            .catch(() => undefined);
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
    const code = await decodeStillImage(video, video.videoWidth, video.videoHeight);
    if (code) {
      if (!detectedRef.current) {
        detectedRef.current = true;
        navigator.vibrate?.(80);
        onDetected(code);
      }
    } else {
      setShowTips(true);
      setHint("아직 못 읽었어요. 바코드를 네모에 꽉 차게, 15~20cm 거리에서 비춰 주세요");
    }
  }

  async function handlePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setManualError("");
    try {
      let code: string | null = null;
      if ("createImageBitmap" in window) {
        const bitmap = await createImageBitmap(file);
        code = await decodeStillImage(bitmap, bitmap.width, bitmap.height);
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
          code = await decodeStillImage(img, img.naturalWidth, img.naturalHeight);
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
        setManualError("사진에서 ISBN 바코드를 찾지 못했어요. 바코드가 크게 보이게 찍어 주세요.");
      }
    } catch {
      setManualError("사진에서 바코드를 찾지 못했어요. 바코드가 크게 보이게 찍어 주세요.");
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
    onDetected(digits);
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-[var(--deep)] text-[var(--on-deep)]">
      <div className="pt-safe flex items-center justify-between px-4 py-3">
        <p className="font-display text-xl">바코드 찍기</p>
        <button
          type="button"
          aria-label="스캔 닫기"
          onClick={onClose}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10"
        >
          <X size={22} />
        </button>
      </div>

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
              style={{ height: "46%" }}
            >
              <div className="scan-line absolute inset-x-3 h-0.5 rounded bg-[var(--brass-bright)]" />
            </div>
            <p className="absolute inset-x-0 bottom-3 px-4 text-center text-sm font-medium text-white drop-shadow">
              {cameraState === "starting" ? "카메라를 켜는 중이에요…" : hint}
            </p>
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
          잘 안 읽히면 바코드가 네모에 꽉 차도록 15~20cm 거리에서 천천히 움직여 보세요.
          빛 반사가 심하면 책을 살짝 기울이고, 화면을 누르면 초점을 다시 맞춰요.
          978로 시작하는 긴 바코드를 비춰 주세요.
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
          바코드 사진으로 찾기
          <input
            type="file"
            accept="image/*"
            aria-label="바코드 사진 올리기"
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
              inputMode="numeric"
              placeholder="978으로 시작하는 13자리"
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
