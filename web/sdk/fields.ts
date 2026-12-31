// 빌드할 때 한 번 실행되는 Bun 매크로. 액션의 입력 규칙(최대 길이)을
// <input maxLength>로 옮긴다. zod와 DB 코드를 화면 쪽에서 다시 읽지 않아도 된다.
import type { z } from "zod";
import type { ActionsModule } from "./index";

type FieldTree<T> = NonNullable<T> extends string | number | boolean | unknown[]
  ? { maxLength?: number }
  : { [K in keyof NonNullable<T>]-?: FieldTree<NonNullable<T>[K]> };
type Fields<T extends ActionsModule> = { [K in keyof T]: FieldTree<z.input<T[K]["request"]>> };

function walk(type: any): unknown {
  while (typeof type?.unwrap === "function" && !type.shape) type = type.unwrap();
  if (type?.shape) {
    return Object.fromEntries(Object.entries(type.shape).map(([k, v]) => [k, walk(v)]));
  }
  const max = type?.def?.type === "string" ? type.maxLength : null;
  return typeof max === "number" && Number.isFinite(max) ? { maxLength: max } : {};
}

export async function buildFields() {
  const { Actions } = (await import(`${process.cwd()}/.build/server/src/actions.ts`)) as {
    Actions: ActionsModule;
  };
  return Object.fromEntries(Object.entries(Actions).map(([k, a]) => [k, walk(a.request)]));
}

// 화면 코드는 동기 함수로 쓰지만, Bun이 매크로의 Promise를 빌드 때 풀어 값으로 넣는다.
export const actionFields = buildFields as unknown as <T extends ActionsModule>() => Fields<T>;
