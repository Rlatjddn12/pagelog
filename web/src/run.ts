// 화면이 부른 액션을 기기 안에서 실행한다.
import { eq } from "drizzle-orm";
import type { ActionsModule, Ctx } from "@hatch/space-sdk";
import { Actions, normalizeIsbn } from "../server/src/actions";
import * as schema from "../server/src/schema";
import { lookupOnWeb } from "./lookup";
import { withDb } from "./store";
import { fetchMissingCovers, runAndQueue } from "./sync";

// 기록을 바꾸지 않는 액션. 나머지는 가족 책장에도 전한다.
const READ_ONLY = new Set(["getState", "lookupIsbn", "checkLatestVersion"]);

export async function runAction(name: string, args: unknown): Promise<unknown> {
  const action = (Actions as ActionsModule)[name];
  if (!action) throw new Error(`알 수 없는 동작: ${name}`);
  const input: unknown = action.request.parse(args);

  if (name === "lookupIsbn") {
    const isbn = normalizeIsbn((input as { isbn: string }).isbn);
    // 이미 저장된 책은 원래 액션이 처리하고, 새 책만 브라우저용 조회로 찾는다.
    const known =
      !isbn ||
      (await withDb(async (ctx) => {
        const rows = await ctx.db().select().from(schema.books).where(eq(schema.books.isbn, isbn)).limit(1);
        return rows.length > 0;
      }));
    if (!known) {
      // 네트워크를 기다리는 동안에는 DB를 잡아 두지 않는다.
      return action.response.parse(await lookupOnWeb(isbn));
    }
  }
  const run = (ctx: Ctx) => action.handler(ctx, input);
  if (!READ_ONLY.has(name)) {
    return action.response.parse(await runAndQueue(name, input as Record<string, unknown>, run));
  }
  const result = await withDb(run);
  if (name === "getState") void fetchMissingCovers();
  return action.response.parse(result);
}
