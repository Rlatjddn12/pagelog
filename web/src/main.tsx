import { setActionRunner, spaceQueryClient } from "@hatch/space-sdk/client";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { api } from "../client/src/api";
import { App } from "../client/src/App";
import { PREVIEW } from "./preview";
import { platform } from "../client/src/platform";
import "../client/src/theme.css";
import "./web.css";
import { AppMenu, Welcome } from "./Shell";
import "./recognize";
import { runAction } from "./run";
import { keepInSync } from "./sync";

setActionRunner(runAction);
platform.updatesItself = true;
localStorage.removeItem("pagelog.aladinKey"); // 종료된 알라딘 API용 키


function Root() {
  const state = useQuery({ queryKey: ["state"], queryFn: () => api.getState({}) });
  // 책장 주인이 없으면 기록을 남길 수 없으므로 이름부터 받는다.
  if (state.data?.children.length === 0) return <Welcome />;
  return (
    <>
      {PREVIEW && (
        <p className="bg-[var(--brass-bright)] px-4 py-2 text-center text-base font-semibold text-[#2a1a10]">
          미리보기예요. 예시 책이 들어 있고 카메라, 책 정보 찾기, 가족 공유는 꺼져 있어요.
        </p>
      )}
      <App />
      <AppMenu />
    </>
  );
}

if (PREVIEW) await (await import("./sample")).addSamples();
else keepInSync();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={spaceQueryClient}>
      <Root />
    </QueryClientProvider>
  </StrictMode>,
);
