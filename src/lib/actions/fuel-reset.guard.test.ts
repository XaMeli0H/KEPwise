import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Обнуление топлива стирает данные чужой фирмы безвозвратно, поэтому сторож
 * читает исходник: границы, которые тут проверяются, — решения владельца
 * (22.09) и уже принятые решения по хранению, а не стиль кода. Приём тот же,
 * что в fuel-invoices.guard.test.ts.
 */
const src = readFileSync("src/lib/actions/platform.ts", "utf8");

/** Тело одной функции: без границы слайс тянет весь остаток файла и проверки врут. */
function fn(name: string): string {
  const from = src.indexOf(`export async function ${name}`);
  expect(from).toBeGreaterThan(0);
  const next = src.indexOf("\nexport ", from + 1);
  return next > 0 ? src.slice(from, next) : src.slice(from);
}

const body = fn("resetFuelData");
const preview = fn("fuelResetPreview");

describe("обнуление топлива: границы", () => {
  it("вход закрыт платформенным гардом, и у просмотра тоже", () => {
    expect(body.slice(0, 300)).toContain("requirePlatform()");
    expect(preview.slice(0, 300)).toContain("requirePlatform()");
  });

  it("пишем служебным ключом: RLS чужую организацию иначе молча не тронет", () => {
    expect(body.slice(0, 500)).toContain("createAdminClient()");
    expect(body).toContain("serviceKeyMissing");
  });

  it("счета уходят только по отдельному выбору (хранятся бессрочно, HGB)", () => {
    expect(body).toContain("opts.withInvoices");
    // Без галочки в списке шагов нет ни итогов счетов, ни их строк журнала.
    const elseBranch = body.slice(body.indexOf("} else {"), body.indexOf("for (const [key, table, extra] of steps)"));
    expect(elseBranch.length).toBeGreaterThan(0);
    expect(elseBranch).not.toContain("fuel_invoices");
    expect(elseBranch).not.toContain("invoice_pdf");
  });

  it("цены и станции не трогаем: цена по станции ушла бы каскадом следом", () => {
    expect(body).not.toContain('"fuel_prices"');
    expect(body).not.toContain('"fuel_stations"');
  });

  it("исходные файлы в бакете не трогаем", () => {
    expect(body).not.toContain("storage");
  });

  it("одометр: только аннулируем точки месячных строк, ничего не удаляем (решение 28.09)", () => {
    // Показания обходов, актов и телематики снимал человек или прибор — их не трогаем.
    // Точки, которые породили удаляемые месячные строки, аннулируются помощником
    // voidMonthPointsForReset ДО удаления строк: после — не с чем сверять метки.
    expect(body).not.toContain('"vehicle_odometer_entries"');
    expect(body).toContain("voidMonthPointsForReset(");
    // 230: месячные записи уходят по локациям компании — точки каждой локации аннулируются
    // до удаления её строк.
    expect(body.indexOf("voidMonthPointsForReset(")).toBeLessThan(body.indexOf('await wipe("fuel_entries", loc.id)'));
    const helper = readFileSync("src/lib/fuel/reset-points.ts", "utf8");
    expect(helper).not.toMatch(/\.delete\(/);
    expect(helper).toContain('.eq("source", "manual")');
    expect(helper).toContain("fuelEntryPointTag");
    expect(helper).toContain("legacyMonthEndMoment");
    expect(helper).toContain('"обнуление топлива"');
    // S5 (QA 28.09): пробег машин запоминаем ДО аннулирования и возвращаем, если упал.
    expect(helper.indexOf("const before = await readOdometers()")).toBeGreaterThan(0);
    expect(helper.indexOf("const before = await readOdometers()")).toBeLessThan(helper.indexOf("void_reason: FUEL_RESET_POINT_REASON"));
    expect(helper).toContain("odometerRestores(before.rows, after.rows)");
  });

  it("порядок удаления — от зависимых к главным (внешние ключи restrict)", () => {
    const order = ["fuel_audit_findings", "fuel_transactions", "fuel_statements", "fuel_entries"];
    const at = order.map((t) => body.indexOf(`"${t}"`));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("журнал месяцев аудита уходит вместе с топливом, и первым", () => {
    // Иначе после обнуления и новой загрузки месяц показывал бы «Проверено» по событию
    // от стёртых данных. Первым — чтобы обрыв на середине оставил месяц открытым, а не
    // закрытым над полупустыми данными.
    expect(body).toContain('await wipe("fuel_audit_month_events", head)');
    expect(body.indexOf('"fuel_audit_month_events"')).toBeLessThan(body.indexOf('"fuel_audit_findings"'));
  });

  it("считаем удалённое точным счётчиком, а не строками ответа", () => {
    // `.select("id")` отдал бы не больше тысячи строк, и отчёт врал бы фирме
    // с годом заправок.
    expect(body).toContain('delete({ count: "exact" })');
  });

  it("отказ на середине не молчит: пишем, что успели снести", () => {
    expect(body).toContain("reset_fuel_failed");
    expect(body).toContain("снесено");
  });

  it("фирма видит причину: событие в её журнале, не только в платформенном", () => {
    expect(body).toContain("buildAuditEvent");
    expect(body).toContain('action: "fuel_reset"');
    expect(body).toContain("platform_access_log");
  });

  it("просмотр даёт числа и число депо — фирму узнают по ним, а не по названию", () => {
    expect(preview).toContain("countFuelRows");
    // Компания (голова и депо) — из `organizations` по parent_id (230).
    expect(preview).toContain("fuelResetScope(admin, orgId)");
    expect(src.slice(src.indexOf("async function fuelResetScope"))).toContain("parent_id.eq.${head}");
    expect(preview).toContain("depots: scope.locations.length - 1");
  });

  it("230: обнуление уровня компании — данные топлива из головы, месячные записи во всех локациях", () => {
    // Топливо одно на фирму и лежит в голове; нажатие на строке депо обнуляет его компанию
    // (просмотр называет это через `viaDepot`), а не ищет топливо в депо, где его нет.
    expect(body).toContain("const scope = await fuelResetScope(admin, orgId)");
    expect(body).toContain("const r = await wipe(table, head, extra)");
    expect(body).toContain("for (const loc of scope.locations)");
    expect(preview).toContain("viaDepot");
    // Событие для бухгалтера — в журнале головы; «соседей» пересчитывать больше не нужно.
    expect(body).toContain("organizationId: head");
    expect(body).not.toContain("recomputeCompanySiblingsQuietly");
  });
});
