import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * `vehicles.current_odometer` — производная, а не колонка, которую правят руками.
 * Её держит триггер 157 (`vehicle_odometer_sync_current`) равной максимуму живых
 * точек журнала `vehicle_odometer_entries`.
 *
 * Своя правка колонки спорит с триггером: триггер на вставке поднимает счётчик
 * только вверх, а ручной `update` умел уронить его вниз — и `km_until_service`
 * вместе с напоминанием о ТО прыгали без видимой причины. Хуже того, число,
 * записанное мимо журнала, не видно ни истории машины, ни расчёту расхода, и
 * первое же аннулирование точки этой машины стирало его пересчётом.
 *
 * Слепые зоны (сознательно, как у сторожа истории закреплений): `.update(`
 * с переменной вместо литерала не матчится, окна между `from("vehicles")` и
 * `.update({` ограничены, вставка новой строки (`insert`) разрешена — у новой
 * машины живых точек ещё нет, и триггеру нечего стирать.
 */
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

// `current_odometer` именно как записываемый КЛЮЧ: `(?<![\w.])` отсекает чтение
// колонки в правой части — `update({ last_service_odometer: vo.current_odometer })`
// в maintenance.ts ставит точку отсчёта ТО от уже посчитанного триггером пробега
// и правилу не противоречит.
const UPDATES_ODOMETER = /from\("vehicles"\)[\s\S]{0,200}?\.update\(\{[\s\S]{0,400}?(?<![\w.])current_odometer\s*:/;

/**
 * Исключения — только ВОЗВРАТ прежнего пробега после массового аннулирования, которое
 * пробег опустило (не новое число мимо журнала, а то, что было до шага). Каждое — с причиной.
 */
const ALLOWED: Record<string, string> = {
  "src/lib/fuel/reset-points.ts":
    "обнуление топлива (QA 28.09, S5): аннулирование точек месячных строк не должно опускать пробег — возвращаем прежний, как миграция 196",
};

describe("пробег машины считает триггер, а не код", () => {
  it("ни один файл не правит vehicles.current_odometer своим update", () => {
    const files = [...walk("src"), ...walk("scripts")];
    const offenders = files
      .filter((f) => UPDATES_ODOMETER.test(readFileSync(f, "utf8")))
      .map((f) => f.replace(/^.*?(src|scripts)\//, "$1/"))
      .filter((f) => !ALLOWED[f]);
    expect(
      offenders,
      `правят пробег мимо журнала (нужна точка vehicle_odometer_entries):\n${offenders.join("\n")}`,
    ).toEqual([]);
  });
});
