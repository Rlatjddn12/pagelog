import { QueryClient } from "@tanstack/react-query";
import type { z } from "zod";
import type { ActionsModule } from "./index";

export const spaceQueryClient = new QueryClient({
  // 데이터가 기기 안에 있으므로 오프라인에서도 그대로 동작해야 한다.
  defaultOptions: {
    queries: { networkMode: "always", retry: false },
    mutations: { networkMode: "always" },
  },
});

export type ActionClient<T extends ActionsModule> = {
  [K in keyof T]: (args: z.input<T[K]["request"]>) => Promise<z.output<T[K]["response"]>>;
};
export type ApiRequest<C, K extends keyof C> = C[K] extends (args: infer A) => unknown ? A : never;
export type ApiResponse<C, K extends keyof C> = C[K] extends (...args: never[]) => Promise<infer R>
  ? R
  : never;

type Runner = (name: string, args: unknown) => Promise<unknown>;
let runner: Runner | null = null;

/** web/src/main.tsx가 시작할 때 실제 실행기를 연결한다. */
export function setActionRunner(next: Runner) {
  runner = next;
}

export function createActionClient<T extends ActionsModule>(): ActionClient<T> {
  return new Proxy({} as ActionClient<T>, {
    get: (_target, name) => (args: unknown) => {
      if (!runner) return Promise.reject(new Error("앱이 아직 준비되지 않았어요."));
      return runner(String(name), args);
    },
  });
}

export function SafeAreaTopScrim({ backgroundColor }: { backgroundColor: string }) {
  return (
    <div aria-hidden style={{ height: "env(safe-area-inset-top)", background: backgroundColor }} />
  );
}
