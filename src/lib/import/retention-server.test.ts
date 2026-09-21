// Чистка исходников читается по тексту файла, а не гоняется живьём: внутри
// служебный ключ и бакет Storage, поднимать их ради двух правил дороже, чем
// сторожить сами правила. Оба правила тихие — нарушение не даёт ни ошибки, ни
// падения теста: счёт просто исчез бы из бакета или каждую ночь падал бы в
// журнал чистки строкой «unexpected archive_path, skipped».
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync("src/lib/import/retention-server.ts", "utf8");
const sweep = src.slice(src.indexOf("export async function sweepFuelStatementFiles"));

describe("чистка исходников выписок", () => {
  it("счета исключены из чистки: они хранятся бессрочно", () => {
    // Решение владельца 21.09: счёт — бухгалтерский документ (HGB), срок 90 дней
    // относится только к выпискам Umsatzliste.
    expect(sweep).toContain('.eq("source_kind", "umsatzliste_xlsx")');
  });

  it("путь сверяется с учётом вида источника", () => {
    // Расширение пути зависит от вида (168): у счёта .pdf. Умолчание в
    // `fuelStatementArchivePath` совпало бы с выпиской по случайности.
    const call = sweep.slice(sweep.indexOf("fuelStatementArchivePath("));
    expect(call.slice(0, 200)).toContain('"umsatzliste_xlsx"');
  });
});
