import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Любая запись vehicles.assigned_employee_id должна оставлять след в истории
 * закреплений. 15.09 импорт, переезды и сиды ставили водителя молча, и досье машины
 * печатало бы водителя, который «ездит по сей день» (спек досье § 6.5).
 *
 * Правило: файл, где в `.update({...})` или `.insert({...})` таблицы vehicles есть
 * `assigned_employee_id`, обязан упоминать `syncVehicleAssignment` или
 * `vehicle_assignments`. Грубо, но ловит новый путь в тот же день.
 *
 * Слепые зоны (сознательно, ради простоты регекса — проверено на 15.09):
 *   — `.insert(переменная)` / `.insert(массив.map(...))` не матчатся вовсе
 *     (нужен литеральный `{` сразу после `insert(`/`update(`) — так прошли
 *     мимо сторожа оба сида (`seed-pilot.ts`, `seed-demo.ts`), их пришлось
 *     проверять и чинить руками, без сторожа;
 *   — окна `{0,200}` между `from("vehicles")` и `.update(/.insert(`, и `{0,400}`
 *     до `assigned_employee_id` — запись дальше этих окон не матчится;
 *   — проверка идёт на уровне ФАЙЛА целиком: как только где-то в файле
 *     встретится `syncVehicleAssignment` или `vehicle_assignments` (хоть в
 *     соседней несвязанной функции), весь файл считается «ведёт историю» —
 *     конкретная строка записи с этим не сверяется.
 */
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

const WRITES_DRIVER = /from\("vehicles"\)[\s\S]{0,200}?\.(update|insert)\(\{[\s\S]{0,400}?assigned_employee_id/;
const TRACKS_HISTORY = /syncVehicleAssignment|followVehicleAssignment|vehicle_assign_by_handover|vehicle_assignments/;

describe("запись водителя машины оставляет историю", () => {
  it("каждый файл, пишущий vehicles.assigned_employee_id, ведёт vehicle_assignments", () => {
    const files = [...walk("src"), ...walk("scripts")].filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"));
    const offenders = files.filter((f) => {
      const src = readFileSync(f, "utf8");
      return WRITES_DRIVER.test(src) && !TRACKS_HISTORY.test(src);
    });
    expect(offenders, `пишут водителя без истории закреплений:\n${offenders.join("\n")}`).toEqual([]);
  });
});
