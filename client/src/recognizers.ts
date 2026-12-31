// 실행 환경이 더 좋은 인식기를 제공할 때 끼우는 자리.
// 비어 있으면 Scanner가 기본 인식(기기 내장 → ZXing)만 쓴다. 웹앱은 web/src/recognize.ts에서 채운다.
export const recognizers: {
  /** 화면 한 장에서 책 바코드를 찾는다. attempt는 몇 번째 시도인지로, 시도마다 다른 방법을 쓸 수 있다. */
  barcode?: (canvas: HTMLCanvasElement, attempt: number) => Promise<string | null>;
  /** 화면 한 장에서 인쇄된 ISBN 숫자를 읽는다. 있으면 '숫자 읽기' 모드가 나타난다. */
  isbnText?: (canvas: HTMLCanvasElement) => Promise<string | null>;
  /** 숫자 읽기에 필요한 파일을 미리 받는다. */
  prepareText?: () => Promise<void>;
} = {};
