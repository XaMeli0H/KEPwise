// Срок жизни снимков импорта и их стирание вместе с человеком (вопрос 77, 14.11.2026).
//
// Что здесь сторожится — всё тихое: ни одна из этих ошибок не дала бы исключения.
//  • Чистка, задевшая отметки `before is null`, молча сломала бы три отчёта:
//    численность перестала бы помечать «должность из файла», а список машин и
//    досье — «заведена загрузкой, которую откатили».
//  • Чистка раньше срока отката оставила бы кнопку «Откатить», которая ничего
//    не возвращает.
//  • Стирание без снимков оставило бы Steuer-ID и IBAN стёртого человека в базе,
//    а откат загрузки вернул бы их в карточку.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ROLLBACK_DAYS } from "./rollback";
import {
  SNAPSHOT_CONTENT_DAYS,
  SNAPSHOT_PERSON_KEY,
  snapshotContentCutoff,
  snapshotErasureFilters,
} from "./snapshot-retention";

type Call = [method: string, ...args: unknown[]];
type Result = { data?: unknown; count?: number | null; error: { message: string } | null };

/** Клиент-заглушка: пишет цепочку вызовов и отвечает очередным заготовленным результатом. */
function fakeAdmin(results: Result[]) {
  const chains: Call[][] = [];
  const client = {
    from(table: string) {
      const chain: Call[] = [["from", table]];
      chains.push(chain);
      const builder: Record<string, unknown> = {};
      for (const method of ["delete", "eq", "not", "lt", "select", "in", "is"]) {
        builder[method] = (...args: unknown[]) => {
          chain.push([method, ...args]);
          return builder;
        };
      }
      builder.then = (resolve: (r: Result) => unknown) => resolve(results.shift() ?? { data: [], count: 0, error: null });
      return builder;
    },
  };
  return { client, chains };
}

let admin: ReturnType<typeof fakeAdmin>;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin.client }));
vi.mock("@/lib/fuel-audit/archive-path", () => ({ isFuelStatementArchivePath: () => true }));

const { sweepImportSnapshots } = await import("./retention-server");
const { eraseImportSnapshotsOf } = await import("./snapshot-erasure-server");

describe("срок жизни содержимого снимка", () => {
  it("дольше срока отката: откат, начатый в последний час, дочитывает снимки", () => {
    expect(SNAPSHOT_CONTENT_DAYS).toBeGreaterThan(ROLLBACK_DAYS);
  });

  it("граница — ровно столько суток назад", () => {
    expect(snapshotContentCutoff(new Date("2026-12-15T03:00:00.000Z"))).toBe("2026-11-14T03:00:00.000Z");
  });
});

describe("sweepImportSnapshots — ночная чистка", () => {
  beforeEach(() => {
    admin = fakeAdmin([{ count: 7, error: null }]);
  });

  it("удаляет только снимки с содержимым старше границы", async () => {
    const now = new Date("2026-12-15T03:00:00.000Z");
    expect(await sweepImportSnapshots(now)).toEqual({ deleted: 7, errors: [] });
    expect(admin.chains).toHaveLength(1);
    expect(admin.chains[0]).toEqual([
      ["from", "import_row_snapshots"],
      ["delete", { count: "exact" }],
      // Без этого условия ушли бы отметки «строку создал импорт» — их читают отчёты.
      ["not", "before", "is", null],
      ["lt", "created_at", snapshotContentCutoff(now)],
    ]);
  });

  it("ошибка базы — в errors, а не исключение и не зелёный прогон", async () => {
    admin = fakeAdmin([{ count: null, error: { message: "boom" } }]);
    expect(await sweepImportSnapshots()).toEqual({ deleted: 0, errors: ["boom"] });
  });

  it("нечего удалять — ноль без ошибки", async () => {
    admin = fakeAdmin([{ count: 0, error: null }]);
    expect(await sweepImportSnapshots()).toEqual({ deleted: 0, errors: [] });
  });

  it("стоит в ночном кроне, и его сбой виден «Здоровью»", () => {
    const route = readFileSync("src/app/api/platform/subscriptions-sweep/route.ts", "utf8");
    expect(route).toContain("sweepImportSnapshots()");
    const done = /const done = \{([^}]*)\}/.exec(route)?.[1] ?? "";
    expect(done, "результат чистки снимков не попал в запись прогона").toContain("importSnapshots");
  });
});

describe("снимки и стирание человека по ст. 17", () => {
  it("у каждой таблицы импорта есть решение", () => {
    // Комментарии — долой до разбора: в них есть точка с запятой, на которой кончается тип.
    const writer = readFileSync("src/lib/import/archive-writer.ts", "utf8").replace(/\/\/.*$/gm, "");
    const union = /export type TrackedTable =([\s\S]*?);/.exec(writer)?.[1] ?? "";
    const tables = [...union.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]).sort();
    expect(tables.length).toBeGreaterThan(0);
    expect(Object.keys(SNAPSHOT_PERSON_KEY).sort()).toEqual(tables);
  });

  it("строка сотрудника ищется по id записи, принадлежащее человеку — по ключу в before", () => {
    expect(snapshotErasureFilters()).toEqual([
      { table: "employees", column: "record_id" },
      { table: "employee_documents", column: "before->>employee_id" },
      { table: "fines", column: "before->>driver_id" },
    ]);
  });

  it("удаляет содержимое по каждому фильтру и не трогает отметки", async () => {
    admin = fakeAdmin([]);
    expect(await eraseImportSnapshotsOf(admin.client as never, "emp-1")).toBeNull();
    expect(admin.chains).toEqual(
      snapshotErasureFilters().map((f) => [
        ["from", "import_row_snapshots"],
        ["delete"],
        ["eq", "table_name", f.table],
        ["eq", f.column, "emp-1"],
        ["not", "before", "is", null],
        ["select", "id"],
      ]),
    );
  });

  it("сбой любого запроса возвращается текстом — стирание обязано остановиться", async () => {
    admin = fakeAdmin([{ data: [], error: null }, { data: null, error: { message: "denied" } }]);
    expect(await eraseImportSnapshotsOf(admin.client as never, "emp-1")).toBe("denied");
  });

  it("стирание зовёт чистку снимков ДО удаления и обезличивания строки", () => {
    const action = readFileSync("src/lib/actions/employee-data.ts", "utf8");
    const body = action.slice(action.indexOf("export async function deleteEmployeeData"));
    const scrub = body.indexOf("eraseImportSnapshotsOf(admin, employeeId)");
    expect(scrub, "стирание не чистит снимки импорта").toBeGreaterThan(-1);
    // Сбой чистки должен оставить всё как было: повтор доделает. После удаления
    // строки повторить было бы нечем — человека в списке уже нет.
    const rowDelete = body.indexOf('.from("employees")\n      .delete()');
    const rowScrub = body.indexOf("erasedEmployeePatch(");
    expect(rowDelete, "в действии не найдено удаление строки").toBeGreaterThan(-1);
    expect(rowScrub, "в действии не найдено обезличивание строки").toBeGreaterThan(-1);
    expect(scrub).toBeLessThan(rowDelete);
    expect(scrub).toBeLessThan(rowScrub);
    // И ПОСЛЕ чата — последнего общего шага, который может отказать: иначе его сбой
    // оставил бы человека нестёртым, а снимки — удалёнными, и откат загрузки молча
    // не вернул бы ему прежние значения.
    const chat = body.indexOf('"chat_erase_user"');
    expect(chat, "в действии не найден шаг чата").toBeGreaterThan(-1);
    expect(scrub).toBeGreaterThan(chat);
  });
});
