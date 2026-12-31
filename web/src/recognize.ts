// 웹앱용 인식기. 바코드는 zxing-cpp, 인쇄된 숫자는 Tesseract로 읽는다.
// 두 프로그램 모두 우리 사이트에서 내려받아 기기 안에서 돌고, 사진은 밖으로 나가지 않는다.
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import type { Worker } from "tesseract.js";
import { findIsbnInText } from "../client/src/isbn";
import { recognizers } from "../client/src/recognizers";
import { rotate, toGray } from "./scan-image";

prepareZXingModule({ overrides: { locateFile: () => new URL("./zxing_reader.wasm", document.baseURI).href } });

// 똑바로 → 오른쪽으로 기운 것 → 왼쪽으로 기운 것 순서로 돌아가며 본다.
const ANGLES = [0, 35, -35];

recognizers.barcode = async (canvas, attempt) => {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  let image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const angle = ANGLES[attempt % ANGLES.length] ?? 0;
  if (angle !== 0) {
    const gray = rotate(toGray(image), angle);
    const data = new Uint8ClampedArray(gray.data.length * 4);
    for (let i = 0, p = 0; i < gray.data.length; i++, p += 4) {
      data[p] = data[p + 1] = data[p + 2] = gray.data[i]!;
      data[p + 3] = 255;
    }
    image = new ImageData(data, gray.width, gray.height);
  }
  const found = await readBarcodes(image, { formats: ["EAN13"], tryHarder: true, maxNumberOfSymbols: 4 });
  return found.map((f) => f.text).find((t) => /^97[89]/.test(t)) ?? null;
};

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

let ocr: Promise<Worker> | undefined;
function loadOcr(): Promise<Worker> {
  ocr ??= (async () => {
    const { createWorker, PSM } = await import("tesseract.js");
    const base = new URL("./ocr/", document.baseURI).href;
    // 파일을 못 받으면 라이브러리가 끝없이 기다리므로 시간을 정해 둔다.
    const worker = await withTimeout(createWorker("eng", 1, {
      workerPath: `${base}worker.min.js`,
      corePath: base,
      langPath: base,
      workerBlobURL: false,
    }), 60_000);
    await worker.setParameters({
      tessedit_char_whitelist: "0123456789ISBNXx-: ",
      tessedit_pageseg_mode: PSM.SPARSE_TEXT,
    });
    return worker;
  })().catch((error: unknown) => {
    ocr = undefined; // 내려받다 끊기면 다음에 다시 받는다.
    throw error;
  });
  return ocr;
}

recognizers.prepareText = async () => void (await loadOcr());

recognizers.isbnText = async (canvas) => {
  const worker = await loadOcr();
  const { data } = await worker.recognize(canvas);
  return findIsbnInText(data.text);
};
