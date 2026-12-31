// Muse SDK(@hatch/space-sdk)에서 이 앱이 쓰는 부분만 브라우저용으로 구현한 것.
// server/src/actions.ts를 고치지 않고 그대로 실행하기 위한 껍데기다.
import type { SQLJsDatabase } from "drizzle-orm/sql-js";
import { z } from "zod";

export { z };

export type Ctx = {
  db<T extends Record<string, unknown>>(): SQLJsDatabase<T> & {
    batch(queries: PromiseLike<unknown>[]): Promise<unknown[]>;
  };
  blobs: {
    put(key: string, bytes: ArrayBuffer, options: { contentType: string }): Promise<void>;
    getUrl(key: string): Promise<string>;
  };
  invalidateQueries(): void;
};

export type Action<Req extends z.ZodType, Res extends z.ZodType> = {
  description: string;
  request: Req;
  response: Res;
  handler(ctx: Ctx, args: z.output<Req>): Promise<z.input<Res>>;
};

export type ActionsModule = Record<string, Action<any, any>>;

export function defineAction<Req extends z.ZodType, Res extends z.ZodType>(
  action: Action<Req, Res>,
): Action<Req, Res> {
  return action;
}
