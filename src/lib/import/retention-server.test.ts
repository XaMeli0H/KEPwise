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
    // Расширение пути зависит от вида (168): у счёта .pdf. Вид передаётся явно —
    // умолчание совпало бы с выпиской по случайности. С 230 сверка идёт через
    // `isFuelStatementArchivePath` (папка любой локации компании выписки).
    const at = sweep.indexOf("isFuelStatementArchivePath(");
    expect(at, "сверка пути исчезла из чистки").toBeGreaterThan(-1);
    expect(sweep.slice(at, at + 200)).toContain('"umsatzliste_xlsx"');
  });

  it("230: папка — только локации компании выписки, список из organizations, а не из пути", () => {
    // Выписка лежит в голове, её старый файл — в папке депо. Ключ сервиса видит весь
    // бакет: граница «своей компании» строится по parent_id головы, иначе путь чужой
    // фирмы в archive_path стёр бы чужие файлы.
    expect(sweep).toContain('.from("organizations").select("id, parent_id")');
    expect(sweep).toContain('.in("parent_id", heads)');
    expect(sweep).toContain("companyOrgs.get(s.organization_id as string)");
  });
});
