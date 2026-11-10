// Сторож журнала проверок оборудования (UVV).
//
// С миграции 255 ошибочную проверку отменяют строкой-отменой (`voids_id`): в таблице лежат
// и сама отмена (с результатом, скопированным с цели), и отменённая проверка. Читатель,
// который берёт журнал как есть, посчитает их пройденными проверками — срок UVV уедет на
// интервал вперёд, и напоминание промолчит. Ровно этот тихий отказ отмена и чинит.
//
// Правило: любой файл, читающий `workshop_equipment_checks`, пропускает строки через
// `liveChecks` из `src/lib/workshop/logic.ts` (или сам пишет в журнал и срок не считает —
// такие перечислены в WRITERS с причиной).

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** Только пишут в журнал или читают одну строку по id — срок по ним не считают. */
const WRITERS = new Set([
  "src/lib/actions/workshop.ts", // addEquipmentCheck / voidEquipmentCheck: вставка и чтение цели отмены
  "src/lib/demo/seed.ts", // демо-сид: вставка
  "src/lib/demo/year/workshop.ts", // демо-сид «год работы»: только вставляет проверки оборудования и считает их для итога
]);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("журнал проверок оборудования читают только через liveChecks", () => {
  const readers = sources("src").filter((p) => /["'`]workshop_equipment_checks["'`]/.test(readFileSync(p, "utf8")));

  it("читатели журнала найдены (сторож не ослеп)", () => {
    expect(readers).toEqual(expect.arrayContaining(["src/lib/workshop/query.ts", "src/lib/reminders/query.ts"]));
  });

  it("каждый читатель зовёт liveChecks", () => {
    const naked = readers
      .filter((p) => !WRITERS.has(p))
      .filter((p) => !/\b(?:liveChecks|wsLiveChecks)\(/.test(readFileSync(p, "utf8")));
    expect(
      naked,
      "Журнал workshop_equipment_checks содержит строки-отмены и отменённые проверки (миграция 255). " +
        "Пропусти строки через liveChecks из src/lib/workshop/logic.ts, иначе отменённая проверка сдвинет срок UVV.",
    ).toEqual([]);
  });
});
