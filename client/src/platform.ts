// 앱이 돌아가는 곳에 따라 다른 점. 웹앱은 web/src/main.tsx에서 바꾼다.
export const platform = {
  /** 새로고침만 하면 최신이 되는 곳이면 true. '새 버전 확인' 표시를 숨긴다. */
  updatesItself: false,
};
