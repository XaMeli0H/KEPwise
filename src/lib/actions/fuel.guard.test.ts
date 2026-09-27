import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Ручное топливо (ночной аудит 27.09) — по исходнику: эти правки не видны в типах, а
 * их откат вернул бы ровно те тихие ошибки, что нашёл аудит.
 */
const actions = readFileSync("src/lib/actions/fuel.ts", "utf8");
const upd = actions.slice(actions.indexOf("export async function updateFuelEntry"), actions.indexOf("export async function deleteFuelEntry"));
const del = actions.slice(actions.indexOf("export async function deleteFuelEntry"));
const add = actions.slice(actions.indexOf("export async function addFuelEntry"), actions.indexOf("export async function updateFuelEntry"));
const row = readFileSync("src/components/fuel/fuel-history-row.tsx", "utf8");
const form = readFileSync("src/components/fuel/fuel-entry-form.tsx", "utf8");
const page = readFileSync("src/app/(app)/fuel/[vehicleId]/page.tsx", "utf8");
const overview = readFileSync("src/app/(app)/fuel/page.tsx", "utf8");

describe("месячная строка и её точка журнала (H1, M1)", () => {
  it("правка пробега аннулирует прежнюю точку строки, а не добавляет вторую с тем же моментом", () => {
    expect(upd).toContain("voidEntryPoints(");
    expect(upd).toContain("keepId");
  });
  it("удаление строки аннулирует её точку и отличает отказ от успеха", () => {
    expect(del).toContain("voidEntryPoints(");
    expect(del).toMatch(/\.delete\(\)[\s\S]{0,200}\.select\(/);
    expect(del).toContain('ActionError("not_found")');
  });
  it("будущий месяц запрещён, точка текущего месяца — моментом ввода", () => {
    expect(add).toContain("checkPeriod(");
    expect(actions).toContain('"fuelMonthInFuture"');
    expect(actions).toContain("monthPointMoment(");
    expect(form).toMatch(/type="month"[^>]*max=\{currentMonth\(\)\}/);
  });
});

describe("отказы строки — причиной, а не «Нет данных» (M5, M6)", () => {
  it("дубль месяца — fuelMonthExists, сырой текст БД клиенту не уходит", () => {
    expect(actions).toContain('"23505"');
    expect(actions).toContain('"fuelMonthExists"');
    expect(actions).not.toContain("throw new Error(error.message)");
  });
  it("потолок MAX_ODOMETER на пути топлива", () => {
    expect(add).toContain("fuelNumbersProblem(");
    expect(upd).toContain("fuelNumbersProblem(");
  });
  it("форма показывает текст по коду ошибки", () => {
    expect(form).toContain("tError(errorCode(err))");
    expect(form).not.toContain('t("fuelNoData")');
  });
});

describe("строка истории (M4)", () => {
  it("без права записи строка — не кнопка; отказы видны; удаление с подтверждением", () => {
    expect(row).toContain("canEdit: boolean");
    expect(row).toContain("if (!canEdit)");
    expect(row).not.toContain("/* no-op */");
    expect(row).toContain('confirm(t("fuelDeleteMonthConfirm"))');
    expect(page).toMatch(/<FuelHistoryRow[^>]*canEdit=\{canEdit\}/);
  });
  it("пустое поле пробега — «не трогаем», а не ноль", () => {
    expect(row).not.toContain("Number(odometer) || 0");
  });
  it("экран машины даёт аннулировать ручное показание роли «Топливо»", () => {
    expect(page).toContain("getManualOdometerPoints(");
    expect(page).toContain("<OdometerJournal");
  });
  it("архивная машина открывается только на чтение", () => {
    expect(page).toContain("fuelVehicleArchivedNote");
    expect(page).toMatch(/const canEdit = canEditModule\(session, "fuel"\) && !archived/);
  });
});

describe("обзор /fuel: литры и кВт·ч раздельно (M2)", () => {
  it("сводка по роду энергии, единица «худшей» — своей группы", () => {
    expect(overview).toContain("summarizeFleetFuelByEnergy(");
    expect(overview).toContain('fuelUnitKeys("electric").per100');
    expect(overview).toContain("t(locale, g.per100)");
  });
});

describe("акт передачи машины: потолок пробега общий (H5б)", () => {
  it("MAX_ODOMETER вместо 5 000 000 и свой код причины", () => {
    const src = readFileSync("src/lib/actions/vehicle-handover-actions.ts", "utf8");
    expect(src).not.toContain("5_000_000");
    expect(src).toMatch(/km > MAX_ODOMETER\) return "odometer_too_high"/);
    expect(readFileSync("src/lib/i18n/action-errors.ts", "utf8")).toContain('odometer_too_high: "odoTooHigh"');
  });
});

describe("ассистент называет единицы топлива (L3/L9)", () => {
  it("обзор и тренды отдают род энергии и единицу; окно трендов — по поясу фирмы", () => {
    const src = readFileSync("src/lib/assistant/execute.ts", "utf8");
    const overviewTool = src.slice(src.indexOf('case "list_fuel_overview"'), src.indexOf('case "fuel_trends"'));
    expect(overviewTool).toContain("per100Unit");
    const trends = src.slice(src.indexOf('case "fuel_trends"'), src.indexOf('case "list_vehicle_tasks"'));
    expect(trends).toContain("per100Unit");
    expect(trends).toContain("todayIn(tzWindow)");
    expect(trends).not.toContain("toISOString().slice(0, 10)");
  });
});
