// Стирание по ст. 17: имя человека текстом у штрафа и у жалобы (вопрос 82, 14.11.2026).
// Запросы сверяются по цепочке вызовов: отказ здесь тихий — лишняя строка в фильтре или
// забытая проверка ошибки не дали бы ни исключения, ни упавшего экрана.
import { describe, expect, it } from "vitest";
import { ERASURE_NAME_TEXTS } from "./erasure";
import { eraseNameTextsOf } from "./erasure-names-server";

type Call = [method: string, ...args: unknown[]];
type Result = { data?: unknown; error: { message: string } | null };

function fakeAdmin(results: Result[]) {
  const chains: Call[][] = [];
  const client = {
    from(table: string) {
      const chain: Call[] = [["from", table]];
      chains.push(chain);
      const builder: Record<string, unknown> = {};
      for (const method of ["update", "eq", "neq", "select"]) {
        builder[method] = (...args: unknown[]) => {
          chain.push([method, ...args]);
          return builder;
        };
      }
      builder.then = (resolve: (r: Result) => unknown) => resolve(results.shift() ?? { data: [], error: null });
      return builder;
    },
  };
  return { client, chains };
}

describe("eraseNameTextsOf — имя текстом у штрафа и жалобы", () => {
  it("очищает имя только в строках этого человека и только где оно есть", async () => {
    const admin = fakeAdmin([]);
    expect(await eraseNameTextsOf(admin.client as never, "emp-1")).toBeNull();
    expect(admin.chains).toEqual(
      ERASURE_NAME_TEXTS.map((n) => [
        ["from", n.table],
        ["update", { [n.column]: "" }],
        ["eq", n.link, "emp-1"],
        // Пустое не трогаем: иначе у каждого штрафа человека сдвинулась бы отметка правки.
        ["neq", n.column, ""],
        ["select", "id"],
      ]),
    );
  });

  it("сбой любого запроса возвращается текстом — стирание обязано остановиться", async () => {
    const admin = fakeAdmin([{ data: [], error: null }, { data: null, error: { message: "denied" } }]);
    expect(await eraseNameTextsOf(admin.client as never, "emp-1")).toBe("denied");
  });
});
