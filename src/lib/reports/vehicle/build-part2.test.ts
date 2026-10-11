import { cellText, type TableCell } from "@/lib/reports/document";
import { describe, expect, it } from "vitest";
import { messages } from "@/lib/i18n/messages";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";
import { dossierFixture, ctxFixture } from "./fixtures";
import { buildRepairs } from "./build-repairs";
import { buildFuel } from "./build-fuel";
import { buildDocuments } from "./build-documents";
import { buildInsurance } from "./build-insurance";
import { buildChecks } from "./build-checks";
import { buildStatuses } from "./build-statuses";
import { buildServicePlan } from "./build-service-plan";
import { buildTimeline } from "./build-timeline";
import { buildVehicleDossier } from "./build";
import { buildSummary } from "./build-summary";
import type { BuildContext } from "./context";
import type { VehicleDossierData, PolicyRow } from "./data";
import { VEHICLE_SECTIONS, type DossierParams, type VehicleSectionId } from "./params";

// Intl ставит неразрывный пробел между разрядами — сравниваем по смыслу.
const sp = (v: unknown) => JSON.stringify(v).replace(/[  ]/g, " ");

const base: DossierParams = { vehicleId: "veh", period: { from: null, to: null }, locale: "ru", format: "pdf", attachments: "none", showNames: false, sections: [] };
const tablesOf = (sec: { blocks: { kind: string }[] }) => sec.blocks.filter((b) => b.kind === "table") as unknown as { title?: string; columns: string[]; rows: TableCell[][] }[];
// Текст ячеек — то, что печатает PDF; сырые числа проверяются отдельно.
const rowsOf = (sec: { blocks: { kind: string }[] }) => (tablesOf(sec)[0]?.rows ?? []).map((r) => r.map(cellText));
const ALL: VehicleSectionId[] = VEHICLE_SECTIONS.map((s) => s.id);

const repair = (over: Partial<VehicleDossierData["repairs"][number]> = {}) => ({ id: "r1", occurred_on: "2026-05-01", description: "Öl", status: "done" as const, kind: "repair" as const, labor_cost: 100, odometer: null, invoice_number: "", is_external: false, service_name: "", cancel_reason: "", ...over });
const part = (over: Partial<VehicleDossierData["repairParts"][number]> = {}): VehicleDossierData["repairParts"][number] => ({ repair_id: "r1", name: "Filter", quantity: 1, unit: "pcs", unit_price: 20, price_known: true, ...over });
const policy = (over: Partial<PolicyRow>): PolicyRow => ({ id: "p", organization_id: "org1", scope: "vehicle", vehicle_id: "veh", kind: "kfz_vollkasko", insurer: "Allianz", policy_number: "1", starts_on: "2026-01-01", expires_on: null, status: "active", coverage_amount: 1000000, deductible: 500, ...over });
const planItem = (over: Partial<ServicePlanItem> = {}): ServicePlanItem => ({ id: "it1", company_id: "org1", make: "Mercedes-Benz", model: "Sprinter", make_key: "mercedesbenz", model_key: "sprinter", title: "Zahnriemen", title_key: "zahnriemen", icon: "belt" as ServicePlanItem["icon"], year_from: null, year_to: null, interval_km: 150000, interval_months: null, archived_at: null, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z", ...over });
const point = (over: Partial<VehicleServicePoint> = {}): VehicleServicePoint => ({ company_id: "org1", vehicle_id: "veh", item_id: "it1", last_done_odometer: 0, last_done_on: "2025-01-01", set_by_repair_id: null, skipped_at: null, skip_reason: "", created_at: "2025-01-01T00:00:00Z", updated_at: "2025-01-01T00:00:00Z", ...over });

describe("ремонты", () => {
  it("все статусы, как плитка сводки; статус строкой; суммы и итог; внутренний", () => {
    const data = dossierFixture({
      repairs: [repair(), repair({ id: "r2", occurred_on: "2026-06-01", status: "new", labor_cost: 0, description: "Bremse" })],
      repairParts: [part()],
    });
    const p = { ...base, sections: ["repairs"] as VehicleSectionId[] };
    const sec = buildRepairs(data, p, ctxFixture());
    expect(sec.internal).toBe(true);
    const rows = rowsOf(sec);
    // Два ремонта + строка запчасти + итог.
    expect(rows).toHaveLength(4);
    const tile = buildSummary(data, p, ctxFixture()).tiles.find((t) => t.label === "rptTileRepairs");
    expect(tile?.value).toBe("2");
    const json = sp(sec);
    expect(json).toContain("repairStageDone");
    expect(json).toContain("repairStageNew");
    expect(json).toContain("120,00 €");
    // Плановый ремонт без цены — прочерк, а не «0 €».
    expect(rows[2].slice(4, 7)).toEqual(["—", "—", "—"]);
    // Excel: суммы — числа, без цены — пустая ячейка.
    expect(tablesOf(sec)[0].rows[0].slice(4, 7)).toMatchObject([{ n: 20, fmt: "money" }, { n: 100, fmt: "money" }, { n: 120, fmt: "money" }]);
    expect(tablesOf(sec)[0].rows[2][6]).toMatchObject({ n: null, fmt: "money" });
  });
  it("отменённый ремонт виден с причиной, но не входит ни в сумму, ни в плитку", () => {
    const data = dossierFixture({
      repairs: [repair(), repair({ id: "r2", status: "cancelled", cancel_reason: "Doppelt", labor_cost: 500, description: "Bremse" })],
      repairParts: [part(), part({ repair_id: "r2", name: "Scheibe", unit_price: 300 })],
    });
    const p = { ...base, sections: ["repairs"] as VehicleSectionId[] };
    const sec = buildRepairs(data, p, ctxFixture());
    const json = sp(sec);
    expect(json).toContain("repairCancelledReason");
    expect(json).toContain("Doppelt");
    expect(json).toContain("rptRepairsCancelledNote");
    // Запчасти отменённого не перечислены; итог = 100 + 20.
    expect(json).not.toContain("Scheibe");
    const total = tablesOf(sec)[0].rows.at(-1)!;
    expect(total[6]).toMatchObject({ n: 120 });
    expect(buildSummary(data, p, ctxFixture()).tiles.find((t) => t.label === "rptTileRepairs")?.value).toBe("1");
  });
  it("запчасть без цены названа неизвестной и в сумму не входит, под таблицей — пояснение", () => {
    const data = dossierFixture({
      repairs: [repair({ labor_cost: 0 })],
      repairParts: [part({ unit_price: 20, quantity: 2 }), part({ name: "Dichtung", unit_price: 0, price_known: false })],
    });
    const sec = buildRepairs(data, { ...base, sections: ["repairs"] as VehicleSectionId[] }, ctxFixture());
    const json = sp(sec);
    expect(json).toContain("Dichtung");
    expect(json).toContain("repairPartPriceUnknown");
    expect(json).toContain("repairTotalsUnknown");
    expect(tablesOf(sec)[0].rows.at(-1)![6]).toMatchObject({ n: 40 });
  });
  it("выполненная работа помечена", () => {
    const sec = buildRepairs(dossierFixture({ repairs: [repair({ kind: "recorded" })] }), { ...base, sections: ["repairs"] as VehicleSectionId[] }, ctxFixture());
    expect(sp(sec)).toContain("repairKindRecorded");
  });
  it("нет ремонтов / не в периоде", () => {
    expect(buildRepairs(dossierFixture(), base, ctxFixture()).blocks[0]).toMatchObject({ kind: "empty", reason: "not_recorded" });
    const d = dossierFixture({ repairs: [repair()] });
    expect(buildRepairs(d, { ...base, period: { from: "2026-06-01", to: null } }, ctxFixture()).blocks[0]).toMatchObject({ kind: "empty", reason: "none_in_period" });
  });
});

describe("топливо", () => {
  it("итог месяца: литры, км и расход месяца — как посчитаны по заправкам", () => {
    const data = dossierFixture({
      fuel: [{ period_month: "2026-08-01", liters: 120, km: 1000, per100: 12, source: "transactions" as const, product: "diesel" as const, odometer: null }],
    });
    const sec = buildFuel(data, { ...base, period: { from: "2026-08-01", to: null }, sections: ["fuel"] }, ctxFixture());
    expect(sec.internal).toBe(true);
    expect(sp(rowsOf(sec)[0])).toContain("12,0"); // 120 л / 1000 км × 100
    expect(tablesOf(sec)[0].rows[0].slice(1)).toMatchObject([{ n: 120, fmt: "decimal" }, { n: 1000, fmt: "km" }, { n: 12, fmt: "decimal" }]);
  });
  it("месяц без пробега показан с литрами, но без км и расхода; в итог расхода не входит", () => {
    const data = dossierFixture({ fuel: [
      { period_month: "2026-06-01", liters: 90, km: 1000, per100: 9, source: "transactions" as const, product: "diesel" as const, odometer: null },
      { period_month: "2026-07-01", liters: 50, km: null, per100: null, source: "transactions" as const, product: "diesel" as const, odometer: null },
      { period_month: "2026-08-01", liters: 50, km: 1000, per100: 5, source: "transactions" as const, product: "diesel" as const, odometer: null },
    ] });
    const rows = rowsOf(buildFuel(data, { ...base, sections: ["fuel"] }, ctxFixture()));
    expect(rows[1][3]).toBe("—");
    expect(sp(rows[2][3])).toContain("5,0");
    expect(sp(rows[3][3])).toContain("7,0"); // итог: (90 + 50) л / 2000 км, месяц без км не в счёте
  });
  it("только AdBlue — раздел не пуст, строка с названием продукта и литрами, без км и итога", () => {
    const data = dossierFixture({ fuel: [{ period_month: "2026-08-01", product: "adblue", odometer: null, liters: 12, km: null, per100: null, source: "transactions" }] });
    const sec = buildFuel(data, { ...base, sections: ["fuel"] }, ctxFixture());
    const rows = rowsOf(sec);
    expect(rows).toHaveLength(1);
    expect(sp(rows[0][0])).toContain("fuelAdblue");
    expect(tablesOf(sec)[0].rows[0][1]).toMatchObject({ n: 12 });
    expect(rows[0][2]).toBe("—");
  });
  it("смешанный месяц — строка основного и строка AdBlue; итог расхода только по основному", () => {
    const data = dossierFixture({ fuel: [
      { period_month: "2026-08-01", product: "diesel", odometer: null, liters: 100, km: 1000, per100: 10, source: "transactions" },
      { period_month: "2026-08-01", product: "adblue", odometer: null, liters: 5, km: null, per100: null, source: "transactions" },
    ] });
    const rows = rowsOf(buildFuel(data, { ...base, sections: ["fuel"] }, ctxFixture()));
    expect(rows).toHaveLength(3);
    expect(sp(rows[1][0])).toContain("fuelAdblue");
    expect(sp(rows[2][1])).toContain("100"); // итог литров — без AdBlue
    expect(sp(rows[2][3])).toContain("10,0");
  });
  it("хронология: у старого месяца показание остаётся, у месяца по заправкам нет", () => {
    const data = dossierFixture({ fuel: [
      { period_month: "2026-05-01", product: "diesel", odometer: 54321, liters: 90, km: null, per100: null, source: "entries" },
      { period_month: "2026-06-01", product: "diesel", odometer: null, liters: 80, km: null, per100: null, source: "transactions" },
    ] });
    const text = sp(buildTimeline(data, { ...base, sections: ["timeline", "fuel"] }, ctxFixture()));
    expect(text).toContain("54");
    expect(text.match(/54/g)).toHaveLength(1);
  });
  it("электро — кВт·ч, не литры", () => {
    const v = { ...dossierFixture().vehicle, fuel_type: "electric" as const };
    const sec = buildFuel(dossierFixture({ vehicle: v, fuel: [{ period_month: "2026-08-01", liters: 200, km: 1000, per100: 20, source: "transactions" as const, product: "diesel" as const, odometer: null }] }), { ...base, sections: ["fuel"] }, ctxFixture());
    expect(tablesOf(sec)[0].columns).toContain("rptColKwh");
    expect(tablesOf(sec)[0].columns).not.toContain("rptColLiters");
    expect(tablesOf(sec)[0].columns).toContain("rptColPer100Kwh");
  });
});

describe("документы", () => {
  it("состояние пересекает период; статус по дате; файл — только отметкой", () => {
    const data = dossierFixture({ documents: [
      { doc_type: "tuv_hu", number: null, issued_on: "2024-01-01", expires_on: "2025-01-01", file_path: "org/doc.pdf" },
      { doc_type: "registration", number: "ZB-1", issued_on: "2021-01-01", expires_on: null, file_path: null },
    ] });
    const sec = buildDocuments(data, { ...base, period: { from: "2026-01-01", to: null } }, ctxFixture());
    const rows = rowsOf(sec);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("noExpiry");
    const all = rowsOf(buildDocuments(data, base, ctxFixture()));
    expect(all.find((r) => r[0] === "vdocTuvHu")).toEqual(["vdocTuvHu", "—", "2024-01-01", "2025-01-01", "docExpired", "rptFileAttached"]);
    expect(sp(sec)).not.toContain("org/doc.pdf");
  });
});

describe("страховки", () => {
  it("полис машины — всегда; парка — блоком, если действовал и в локации машины; компании — никогда", () => {
    const policies = [
      policy({ id: "p1", organization_id: "org-a", vehicle_id: "veh", insurer: "Allianz", expires_on: "2026-12-31" }),
      policy({ id: "p2", organization_id: "org-a", scope: "fleet", vehicle_id: null, kind: "kfz_haftpflicht", insurer: "HUK" }),
      policy({ id: "p3", organization_id: "org-other", scope: "fleet", vehicle_id: null, kind: "kfz_haftpflicht", insurer: "Ergo" }),
      policy({ id: "p4", organization_id: "org-a", scope: "company", vehicle_id: null, insurer: "Gothaer" }),
    ];
    const data = dossierFixture({ policies, vehicle: { ...dossierFixture().vehicle, organization_id: "org-a" } });
    const sec = buildInsurance(data, { ...base, period: { from: "2026-08-03", to: "2026-08-03" }, sections: ["insurance"] }, ctxFixture());
    const json = sp(sec);
    expect(json).toContain("Allianz");
    expect(json).toContain("HUK");
    expect(json).not.toContain("Ergo");
    expect(json).not.toContain("Gothaer");
    expect(tablesOf(sec).map((t) => t.title)).toEqual(["rptVehiclePolicy", "rptFleetPolicy"]);
    // Суммы полиса — деньги; досье их не печатает вне ремонтов.
    expect(json).not.toContain("€");
  });
  it("полис парка — той локации, где машина была в период, а не где она сейчас", () => {
    const policies = [
      policy({ id: "old", organization_id: "org1", scope: "fleet", vehicle_id: null, insurer: "Berlin-Police" }),
      policy({ id: "new", organization_id: "org2", scope: "fleet", vehicle_id: null, insurer: "Hamburg-Police" }),
    ];
    // Машина переехала org1 → org2 1 июля; сейчас числится в org2.
    const data = dossierFixture({ policies, vehicle: { ...dossierFixture().vehicle, organization_id: "org2" }, moves: [{ created_at: "2026-07-01T08:00:00Z", from: "org1", to: "org2" }] });
    const june = sp(buildInsurance(data, { ...base, period: { from: "2026-06-01", to: "2026-06-30" } }, ctxFixture()));
    expect(june).toContain("Berlin-Police");
    expect(june).not.toContain("Hamburg-Police");
    const aug = sp(buildInsurance(data, { ...base, period: { from: "2026-08-01", to: "2026-08-31" } }, ctxFixture()));
    expect(aug).toContain("Hamburg-Police");
    expect(aug).not.toContain("Berlin-Police");
    // Полис парка старой локации, начатый после переезда, машину не покрывал.
    const late = dossierFixture({ ...data, policies: [policy({ id: "late", organization_id: "org1", scope: "fleet", vehicle_id: null, insurer: "Late", starts_on: "2026-08-01" })] });
    expect(sp(buildInsurance(late, base, ctxFixture()))).not.toContain("Late");
  });
  it("истёкший по дате полис — статус по дате, а не по полю", () => {
    const policies = [policy({ id: "p1", organization_id: "org-a", starts_on: "2025-01-01", expires_on: "2025-12-31" })];
    const data = dossierFixture({ policies, vehicle: { ...dossierFixture().vehicle, organization_id: "org-a" } });
    const json = sp(buildInsurance(data, { ...base, sections: ["insurance"] }, ctxFixture()));
    expect(json).toContain("insStatusExpired");
    // На конец периода, когда полис ещё действовал, — активен.
    expect(sp(buildInsurance(data, { ...base, period: { from: null, to: "2025-06-01" } }, ctxFixture()))).toContain("insStatusActive");
  });
});

describe("регламент", () => {
  it("модель без плана — «не применимо», а не «записей нет»", () => {
    const sec = buildServicePlan(dossierFixture(), { ...base, sections: ["service_plan"] }, ctxFixture());
    expect(sec.blocks[0]).toMatchObject({ kind: "empty", reason: "not_applicable" });
    expect(sp(sec)).toContain("rptNoPlanForModel");
  });
  it("пункт с годами, у машины года нет — «не применимо» с причиной про год", () => {
    const data = dossierFixture({ vehicle: { ...dossierFixture().vehicle, year: null }, servicePlanItems: [planItem({ year_from: 2019 })] });
    const sec = buildServicePlan(data, base, ctxFixture());
    expect(sec.blocks[0]).toMatchObject({ kind: "empty", reason: "not_applicable" });
    expect(sp(sec)).toContain("rptNoYear");
  });
  it("срок по dueFor: не задано, не нужно, выше пробега, осталось", () => {
    const items = [planItem(), planItem({ id: "it2", title: "Öl" }), planItem({ id: "it3", title: "Kette" }), planItem({ id: "it4", title: "Filter", interval_km: 30000, interval_months: 12 })];
    const points = [
      point({ item_id: "it2", skipped_at: "2026-01-01T00:00:00Z" }),
      point({ item_id: "it3", last_done_odometer: 90000 }),
      point({ item_id: "it4", last_done_odometer: 60000, last_done_on: "2026-01-31" }),
    ];
    const rows = rowsOf(buildServicePlan(dossierFixture({ servicePlanItems: items, servicePoints: points }), base, ctxFixture()));
    const byTitle = new Map(rows.map((r) => [r[0], r]));
    expect(byTitle.get("Zahnriemen")![2]).toBe("rptNotRecorded");
    expect(byTitle.get("Öl")![2]).toBe("rptSkipped");
    expect(byTitle.get("Kette")![2]).toBe("rptAhead");
    // 60 000 + 30 000 − 84 000 = 6 000 км; срок по времени 31.01 + 12 мес.
    expect(sp(byTitle.get("Filter")![2])).toContain("rptDueInKm(km=6 000 km)");
    expect(sp(byTitle.get("Filter")![2])).toContain("rptDueDate(date=2027-01-31)");
  });
});

describe("проверки и статусы", () => {
  it("проверки — дата, пробег, оценка, заметки; ноль пробега — «не внесён»", () => {
    const data = dossierFixture({ checks: [{ inspected_on: "2026-03-01", odometer: null, condition: 8, notes: "Reifen" }] });
    expect(rowsOf(buildChecks(data, base, ctxFixture()))[0]).toEqual(["2026-03-01", "rptNotRecorded", "8/10", "Reifen"]);
  });
  it("статусы и переезды — одним списком по времени", () => {
    const data = dossierFixture({
      statusEvents: [{ previous_status: "active", new_status: "in_maintenance", event_type: "breakdown", created_at: "2026-05-01T08:00:00Z" }],
      moves: [{ created_at: "2026-04-01T08:00:00Z", from: "org1", to: "org2" }],
    });
    const rows = rowsOf(buildStatuses(data, base, ctxFixture()));
    expect(rows).toEqual([
      ["2026-04-01", "rptEvMove", "Berlin → Hamburg"],
      ["2026-05-01", "reasonBreakdown", "active → inMaintenance"],
    ]);
  });
});

describe("хронология", () => {
  it("внутренние события — только при отмеченном разделе", () => {
    const data = dossierFixture({
      repairs: [repair()],
      fuel: [{ period_month: "2026-05-01", liters: 90, km: null, per100: null, source: "transactions" as const, product: "diesel" as const, odometer: null }],
    });
    const without = sp(buildTimeline(data, { ...base, sections: ["timeline"] }, ctxFixture()));
    expect(without).not.toContain("Öl");
    expect(without).not.toContain("rptEvFuelMonth");
    const withRepairs = sp(buildTimeline(data, { ...base, sections: ["timeline", "repairs", "fuel"] }, ctxFixture()));
    expect(withRepairs).toContain("Öl");
    expect(withRepairs).toContain("rptEvFuelMonth");
    // Деньги в хронологии не печатаются даже при отмеченных внутренних разделах.
    expect(withRepairs).not.toContain("€");
  });
  it("события по возрастанию даты", () => {
    const data = dossierFixture({ odometer: [
      { odometer: 2000, recorded_at: "2026-09-01T10:00:00Z", source: "manual" },
      { odometer: 1000, recorded_at: "2026-02-01T10:00:00Z", source: "manual" },
    ], checks: [{ inspected_on: "2026-05-01", odometer: 1500, condition: null, notes: "" }] });
    const sec = buildTimeline(data, { ...base, sections: ["timeline"] }, ctxFixture());
    const tl = sec.blocks.find((b) => b.kind === "timeline") as { items: { date: string }[] };
    expect(tl.items.map((i) => i.date)).toEqual(["2026-02-01", "2026-05-01", "2026-09-01"]);
  });
  it("снимок передачи из связанной фирмы (237) в хронологии — «перенесено из фирмы …», без вины и без красного", () => {
    const marks = [{ id: "m1", inspection_id: "i1", view: "rear", zone_id: "", label: "1", severity: null, comment: null, photo_url: null, damage_type: "dent", mark_kind: "point", points: [] }];
    const carried = { id: "i1", status: "submitted", created_at: "2026-07-28T10:00:00Z", submitted_at: "2026-07-28T10:00:00Z", origin: "transfer" as const };
    const named = buildTimeline(dossierFixture({ inspections: [{ ...carried, carried_from: "Alpha GmbH" }], marks }), base, ctxFixture())
      .blocks[0] as { items: { kindLabel: string; text: string; tone: string }[] };
    expect(named.items).toHaveLength(1);
    expect(named.items[0].kindLabel).toBe("lnkDmgCarried(name=Alpha GmbH)");
    expect(named.items[0].tone).toBe("default");
    expect(named.items[0].text).not.toContain("rptFault");
    expect(named.items[0].text).toContain("historyDamageCount(count=1)");
    const unknown = buildTimeline(dossierFixture({ inspections: [{ ...carried, carried_from: null }], marks }), base, ctxFixture())
      .blocks[0] as { items: { kindLabel: string }[] };
    expect(unknown.items[0].kindLabel).toBe("lnkDmgCarriedUnknown");
  });
  it("плитка «Повреждения»: снимок передачи не считается ни в числе, ни в разбивке вины", () => {
    const inspections = [
      { id: "i1", status: "submitted", created_at: "2026-07-28T10:00:00Z", submitted_at: "2026-07-28T10:00:00Z", origin: "transfer" as const, carried_from: "Alpha GmbH" },
      { id: "i2", status: "submitted", created_at: "2026-08-02T10:00:00Z", submitted_at: "2026-08-02T10:00:00Z" },
    ];
    const dmg = buildSummary(dossierFixture({ inspections }), base, ctxFixture()).tiles.find((t) => t.label === "rptTileDamage")!;
    expect(dmg.value).toBe("1");
    expect(dmg.note).toBe("rptFaultSplit(ours=0,third=0,unknown=1)");
    // Только снимок — осмотров повреждений не было: «не внесено», как у пустой машины, без разбивки.
    const dmg2 = buildSummary(dossierFixture({ inspections: [inspections[0]] }), base, ctxFixture()).tiles.find((t) => t.label === "rptTileDamage")!;
    expect(dmg2.value).toBe("rptNotRecorded");
    expect(dmg2.note).toBeUndefined();
  });
  it("точка месячного обхода подписана источником, а не словом «undefined»", () => {
    const data = dossierFixture({ odometer: [{ odometer: 8000, recorded_at: "2026-08-31T21:59:00Z", source: "monthly_round" }] });
    const tl = buildTimeline(data, { ...base, sections: ["timeline"] }, ctxFixture()).blocks[0] as { items: { kindLabel: string; text: string }[] };
    expect(tl.items).toHaveLength(1);
    expect(tl.items[0].text).toContain("odoSourceRound");
    expect(tl.items[0].text).not.toContain("undefined");
  });
  it("без дублей: показание от передачи не повторяет саму передачу; телематика — последняя за месяц", () => {
    const data = dossierFixture({
      handovers: [{ id: "h1", from_employee_id: "a", to_employee_id: "b", odometer_km: 5000, reason: "scheduled", reason_note: null, fuel_percent: null, submitted_at: "2026-05-01T08:00:00Z" }],
      handoverHashes: [{ handover_id: "h1", report_html_sha256: "abc123" }],
      odometer: [
        { odometer: 5000, recorded_at: "2026-05-01T08:00:00Z", source: "handover" },
        { odometer: 5100, recorded_at: "2026-05-10T08:00:00Z", source: "telematics" },
        { odometer: 5200, recorded_at: "2026-05-20T08:00:00Z", source: "telematics" },
      ],
    });
    const tl = buildTimeline(data, base, ctxFixture()).blocks[0] as { kind: string; items: { kindLabel: string; text: string; hash?: string }[] };
    expect(tl.items.map((i) => i.kindLabel)).toEqual(["handoverHistoryEntry", "odometer"]);
    expect(tl.items[0].hash).toBe("abc123");
    expect(sp(tl.items[1].text)).toContain("5 200");
    // Имена — по правилу имён.
    expect(tl.items[0].text).toContain("Водитель 1");
    expect(tl.items[0].text).not.toContain("Anna");
  });
  it("подпись передачи — только с именами и вложениями; удалённого — никогда", () => {
    const data = dossierFixture({
      handovers: [{ id: "h1", from_employee_id: "x", to_employee_id: "b", odometer_km: 5000, reason: "scheduled", reason_note: null, fuel_percent: null, submitted_at: "2026-05-01T08:00:00Z" }],
      handoverSignatures: [
        { id: "s-x", parent_id: "h1", role: "from", signer_employee_id: "x", signature_path: "x.png", signed_at: "2026-05-01T08:00:00Z" },
        { id: "s-b", parent_id: "h1", role: "to", signer_employee_id: "b", signature_path: "b.png", signed_at: "2026-05-01T08:00:00Z" },
      ],
    });
    const item = (p: DossierParams) => (buildTimeline(data, p, ctxFixture(p.showNames)).blocks[0] as { items: { signature?: { key: string } }[] }).items[0];
    expect(item({ ...base, attachments: "sketches" }).signature).toBeUndefined();
    expect(item({ ...base, showNames: true }).signature).toBeUndefined();
    expect(item({ ...base, showNames: true, attachments: "sketches" }).signature?.key).toBe("hsig:s-b");
  });
  it("пустая машина — «не внесено», период мимо — «за период нет»", () => {
    expect(buildTimeline(dossierFixture(), base, ctxFixture()).blocks[0]).toMatchObject({ kind: "empty", reason: "not_recorded" });
    const d = dossierFixture({ checks: [{ inspected_on: "2026-03-01", odometer: null, condition: null, notes: "" }] });
    expect(buildTimeline(d, { ...base, period: { from: "2026-04-01", to: null } }, ctxFixture()).blocks[0]).toMatchObject({ kind: "empty", reason: "none_in_period" });
  });
});

describe("документ целиком", () => {
  it("разделы в порядке реестра, у внутренних флаг internal", () => {
    const { document } = buildVehicleDossier(dossierFixture(), { ...base, sections: ["fuel", "drivers", "repairs"] }, ctxFixture());
    expect(document.sections.map((s) => [s.id, s.internal])).toEqual([["drivers", false], ["repairs", true], ["fuel", true]]);
    expect(document.summary.tiles.length).toBeGreaterThan(0);
  });
  it("ни один раздел не падает на пустой машине", () => {
    expect(() => buildVehicleDossier(dossierFixture(), { ...base, sections: ALL, attachments: "all", showNames: true }, ctxFixture(true))).not.toThrow();
  });
  it("картинки из повреждений, передач и хронологии — без повторов ключей и все разрешены в запрос", () => {
    const data = dossierFixture({
      handovers: [{ id: "h1", from_employee_id: "a", to_employee_id: "b", odometer_km: 5000, reason: "scheduled", reason_note: null, fuel_percent: null, submitted_at: "2026-05-01T08:00:00Z" }],
      handoverSignatures: [{ id: "hs1", parent_id: "h1", role: "to", signer_employee_id: "b", signature_path: "b.png", signed_at: "2026-05-01T08:00:00Z" }],
      handoverPhotos: [{ id: "hp1", handover_id: "h1", photo_path: "h1/1.jpg", note: null }],
      inspections: [{ id: "i1", status: "submitted", created_at: "2026-06-01T08:00:00Z", submitted_at: "2026-06-01T09:00:00Z" }],
      marks: [{ id: "m1", inspection_id: "i1", view: "rear", zone_id: "", label: "1", severity: null, comment: null, photo_url: "i1/m1.jpg", damage_type: null, mark_kind: "point", points: null }],
      damageSignatures: [{ id: "ds1", parent_id: "i1", role: "driver", signer_employee_id: "a", signature_path: "a.png", signed_at: "2026-06-01T09:00:00Z" }],
    });
    const { document, images } = buildVehicleDossier(data, { ...base, sections: ["timeline", "drivers", "damage"], attachments: "all", showNames: true }, ctxFixture(true));
    const keys = images.map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(expect.arrayContaining(["hsig:hs1", "hphoto:hp1", "sketch:i1:rear", "photo:m1", "sig:ds1"]));
    // Каждая картинка, на которую ссылается документ, есть в запросе.
    const refs = new Set<string>();
    for (const s of document.sections) for (const b of s.blocks) {
      if (b.kind === "images") b.images.forEach((i) => refs.add(i.key));
      if (b.kind === "timeline") for (const it of b.items) { it.images?.forEach((i) => refs.add(i.key)); if (it.signature) refs.add(it.signature.key); }
    }
    expect([...refs].filter((k) => !keys.includes(k))).toEqual([]);
    // Только хронология отмечена — её картинки всё равно запрашиваются.
    const onlyTimeline = buildVehicleDossier(data, { ...base, sections: ["timeline"], attachments: "all", showNames: true }, ctxFixture(true)).images.map((i) => i.key);
    expect(onlyTimeline).toEqual(expect.arrayContaining(["hsig:hs1", "sketch:i1:rear", "photo:m1"]));
  });
  it("подписи для рендереров — из словаря языка документа", () => {
    const { document } = buildVehicleDossier(dossierFixture(), base, ctxFixture());
    expect([document.summaryTitle, document.factsTitle, document.internalShort, document.photoUnavailable]).toEqual(["rptSummary", "rptFactsTitle", "rptInternalShort", "rptPhotoUnavailable"]);
    expect(document.timelineColumns).toEqual(["rptColDate", "rptColType", "rptColText"]);
    expect(document.subjectShort).toBe("B-KP 1001 · № K-001");
  });
  it("период в шапке: вся история или границы", () => {
    const whole = buildVehicleDossier(dossierFixture(), base, ctxFixture()).document;
    expect(whole.period).toBe("rptWholeHistory(from=2025-01-01,to=2026-09-15)");
    const part = buildVehicleDossier(dossierFixture(), { ...base, period: { from: "2026-08-01", to: null } }, ctxFixture()).document;
    expect(part.period).toBe("2026-08-01 – 2026-09-15");
  });
});

describe("ключи досье есть в словаре", () => {
  it("заголовки и описания всех разделов реестра", () => {
    const missing = VEHICLE_SECTIONS.flatMap((s) => [s.titleKey, s.descKey]).filter((k) => !(k in messages.de));
    expect(missing).toEqual([]);
  });
  it("каждый ключ построителей части 2 существует в de", () => {
    const used = new Set<string>();
    const recording = (showNames: boolean): BuildContext => {
      const c = ctxFixture(showNames);
      return { ...c, tr: (key, params) => { used.add(key); return c.tr(key, params); } };
    };
    const data: VehicleDossierData = dossierFixture({
      assignments: [{ id: "1", employee_id: "b", assigned_at: "2026-01-10T08:00:00Z", released_at: "2026-02-10T08:00:00Z", start_known: true, end_known: true }],
      handovers: [{ id: "h1", from_employee_id: null, to_employee_id: "b", odometer_km: 1000, reason: "accident", reason_note: "x", fuel_percent: 50, submitted_at: "2026-05-01T08:00:00Z" }],
      handoverSignatures: [{ id: "hs1", parent_id: "h1", role: "to", signer_employee_id: "b", signature_path: "b.png", signed_at: "2026-05-01T08:00:00Z" }],
      inspections: [{ id: "i1", status: "submitted", created_at: "2026-06-01T08:00:00Z", submitted_at: null }],
      completions: [{ inspection_id: "i1", fault: "third_party", culprit_employee_id: null, other_party_name: "", other_party_plate: "", other_party_insurer: "", repair_cost_estimate: null }],
      marks: [{ id: "m1", inspection_id: "i1", view: "rear", zone_id: "", label: "1", severity: null, comment: null, photo_url: "p", damage_type: null, mark_kind: "point", points: null }],
      damageRepairs: [{ id: "dr1", repaired_at: "2026-06-10T08:00:00Z", actual_cost: 10, note: null, mark_ids: ["m1"] }],
      odometer: (["manual", "telematics", "handover"] as const).map((source, i) => ({ odometer: 1000 + i, recorded_at: `2026-0${i + 1}-15T08:00:00Z`, source })),
      repairs: ["new", "in_progress", "done", "cancelled", "weird"].map((status, i) => repair({ id: `r${i}`, status: status as never, cancel_reason: "x", kind: i === 2 ? "recorded" : "repair", is_external: true, service_name: "Werkstatt", invoice_number: "R-1", odometer: 1000 })),
      repairParts: [part({ repair_id: "r2" }), part({ repair_id: "r2", unit: "set", price_known: false }), part({ repair_id: "r2", unit: "liter" })],
      servicePlanItems: [planItem(), planItem({ id: "it2" }), planItem({ id: "it3" }), planItem({ id: "it4", interval_km: 1000, interval_months: 1 })],
      servicePoints: [point({ item_id: "it2", skipped_at: "2026-01-01T00:00:00Z" }), point({ item_id: "it3", last_done_odometer: 99999999 }), point({ item_id: "it4", last_done_odometer: 1000, last_done_on: "2020-01-01" })],
      fuel: [{ period_month: "2026-07-01", liters: 10, km: null, per100: null, source: "transactions" as const, product: "diesel" as const, odometer: null }, { period_month: "2026-08-01", liters: 100, km: 1000, per100: 10, source: "transactions" as const, product: "diesel" as const, odometer: null }],
      documents: ["registration", "accounting_control", "insurance", "tuv_hu", "leasing", "warranty", "maintenance_package", "other", "unknown"].map((doc_type, i) => ({ doc_type, number: "1", issued_on: "2025-01-01", expires_on: [null, "2025-02-01", "2026-10-01", "2030-01-01"][i % 4], file_path: i % 2 ? "f" : null })),
      policies: [policy({ id: "p1", status: "cancelled" }), policy({ id: "p2", expires_on: "2025-01-01", starts_on: "2024-01-01", kind: "nonsense" }), policy({ id: "p3", scope: "fleet", vehicle_id: null })],
      checks: [{ inspected_on: "2026-03-01", odometer: 1000, condition: 7, notes: "" }],
      statusEvents: ["status_change", "breakdown", "accident", "scheduled", "archived", "restored", "manual", "repair_started", "repaired"].map((event_type, i) => ({ previous_status: i ? "active" : null, new_status: ["active", "at_base", "in_maintenance", "out_of_service", "reserved", "mystery"][i % 6], event_type, created_at: "2026-02-01T08:00:00Z" })),
      moves: [{ created_at: "2026-04-01T08:00:00Z", from: "org1", to: "unknown-org" }],
    });
    const builders = [buildRepairs, buildFuel, buildDocuments, buildInsurance, buildChecks, buildStatuses, buildServicePlan, buildTimeline];
    for (const showNames of [false, true]) {
      for (const attachments of ["none", "all"] as const) {
        const p: DossierParams = { ...base, showNames, attachments, sections: ALL };
        const ctx = recording(showNames);
        for (const b of builders) {
          b(data, p, ctx);
          b(dossierFixture(), p, ctx);
          b(data, { ...p, period: { from: "2031-01-01", to: null } }, ctx);
        }
        buildFuel({ ...data, vehicle: { ...data.vehicle, fuel_type: "electric" } }, p, ctx);
        buildServicePlan({ ...data, vehicle: { ...data.vehicle, year: null }, servicePlanItems: [planItem({ year_to: 2020 })] }, p, ctx);
        buildVehicleDossier(data, p, ctx);
        buildVehicleDossier(data, { ...p, period: { from: "2026-01-01", to: "2026-12-31" } }, ctx);
        buildVehicleDossier({ ...data, servicePlanItems: [...data.servicePlanItems, planItem({ id: "it9", year_from: 2030 })], vehicle: { ...data.vehicle, year: null, fuel_type: "electric" } }, { ...p, period: { from: "2024-01-01", to: "2025-06-01" } }, ctx);
      }
    }
    expect(used.size).toBeGreaterThan(40);
    expect([...used].filter((k) => !(k in messages.de))).toEqual([]);
  });
});

describe("фиксы раунда 1 (задача 10)", () => {
  const notes = (sec: { blocks: { kind: string }[] }) => (sec.blocks.filter((b) => b.kind === "note") as unknown as { text: string }[]).map((b) => b.text);

  it("«Водитель N» — по первому появлению в документе: скрытый периодом водитель номер не забирает", () => {
    // b ездил в январе (вне периода), a закреплён с июня и ездит сейчас.
    const data = dossierFixture({
      vehicle: { ...dossierFixture().vehicle, assigned_employee_id: "a" },
      assignments: [
        { id: "1", employee_id: "b", assigned_at: "2026-01-10T08:00:00Z", released_at: "2026-02-10T08:00:00Z", start_known: true, end_known: true },
        { id: "2", employee_id: "a", assigned_at: "2026-06-01T08:00:00Z", released_at: null, start_known: true, end_known: true },
      ],
    });
    const { document } = buildVehicleDossier(data, { ...base, period: { from: "2026-06-01", to: null }, sections: ["timeline", "drivers"] }, ctxFixture());
    const json = JSON.stringify(document);
    expect(json).toContain("Водитель 1");
    expect(json).not.toContain("Водитель 2");
    const factDriver = document.summary.facts.find((f) => f.label === "driver")?.value;
    const drivers = document.sections.find((s) => s.id === "drivers")!;
    expect(factDriver).toBe("Водитель 1");
    expect(rowsOf(drivers)[0][0]).toBe(factDriver);
  });

  it("регламент — на сегодня; у прошлого периода пометка", () => {
    const items = [planItem({ interval_km: 30000, interval_months: 12 })];
    const points = [point({ last_done_odometer: 60000, last_done_on: "2025-09-01" })];
    const data = dossierFixture({ servicePlanItems: items, servicePoints: points });
    const past = buildServicePlan(data, { ...base, period: { from: "2025-01-01", to: "2025-12-31" } }, ctxFixture());
    expect(notes(past)).toEqual(["rptServicePlanAsOfToday"]);
    // Срок 01.09.2026 уже прошёл на сегодня (15.09.2026), хотя на конец периода 2025 — нет.
    expect(sp(rowsOf(past)[0][2])).toContain("rptOverdueSince(date=2026-09-01)");
    expect(notes(buildServicePlan(data, base, ctxFixture()))).toEqual([]);
  });

  it("срок по времени в будущем — «срок», в прошлом — «просрочено с»", () => {
    const item = planItem({ interval_km: 30000, interval_months: 12 });
    const future = rowsOf(buildServicePlan(dossierFixture({ servicePlanItems: [item], servicePoints: [point({ last_done_odometer: 60000, last_done_on: "2026-01-31" })] }), base, ctxFixture()));
    expect(sp(future[0][2])).toContain("rptDueDate(date=2027-01-31)");
    const overdue = rowsOf(buildServicePlan(dossierFixture({ servicePlanItems: [item], servicePoints: [point({ last_done_odometer: 60000, last_done_on: "2025-01-31" })] }), base, ctxFixture()));
    expect(sp(overdue[0][2])).toContain("rptOverdueSince(date=2026-01-31)");
    expect(sp(overdue[0][2])).not.toContain("rptDueDate");
  });

  it("пункты с годами при машине без года не пропадают молча рядом с таблицей", () => {
    const data = dossierFixture({ vehicle: { ...dossierFixture().vehicle, year: null }, servicePlanItems: [planItem(), planItem({ id: "it2", year_from: 2019 })] });
    const sec = buildServicePlan(data, base, ctxFixture());
    expect(sec.blocks.map((b) => b.kind)).toEqual(["table", "note"]);
    expect(notes(sec)).toEqual(["rptNoYear"]);
  });

  it("топливо: пояснение, когда месяц без пробега; без него — нет", () => {
    const carry = dossierFixture({ fuel: [
      { period_month: "2026-06-01", liters: 90, km: 1000, per100: 9, source: "transactions" as const, product: "diesel" as const, odometer: null },
      { period_month: "2026-07-01", liters: 50, km: null, per100: null, source: "transactions" as const, product: "diesel" as const, odometer: null },
    ] });
    expect(notes(buildFuel(carry, base, ctxFixture()))).toEqual(["rptFuelCarryNote"]);
    const ev = { ...carry, vehicle: { ...carry.vehicle, fuel_type: "electric" as const }, fuel: carry.fuel.map((r) => ({ ...r, product: "electric" as const })) };
    expect(notes(buildFuel(ev, base, ctxFixture()))).toEqual(["rptFuelCarryNoteKwh"]);
    const clean = dossierFixture({ fuel: [{ period_month: "2026-08-01", liters: 120, km: 1000, per100: 12, source: "transactions" as const, product: "diesel" as const, odometer: null }] });
    expect(notes(buildFuel(clean, { ...base, period: { from: "2026-08-01", to: null } }, ctxFixture()))).toEqual([]);
  });

  it("топливо: оценочный месяц — «~» перед км и расходом и пояснение, почему тройка не делится", () => {
    const row = { period_month: "2026-09-01", liters: 120, km: 700, per100: 6, source: "transactions" as const, product: "diesel" as const, odometer: null };
    const est = dossierFixture({ fuel: [{ ...row, estimated: true }, { ...row, period_month: "2026-10-01", estimated: false }] });
    const sec = buildFuel(est, base, ctxFixture());
    const [first, second] = rowsOf(sec).map((r) => r.map(String));
    expect(first[2].startsWith("~ ")).toBe(true);
    expect(first[3].startsWith("~ ")).toBe(true);
    expect(first[1].startsWith("~")).toBe(false);
    expect(second[2].startsWith("~")).toBe(false);
    expect(second[3].startsWith("~")).toBe(false);
    expect(notes(sec)).toEqual(["rptFuelEstimatedNote"]);
    const ev = { ...est, vehicle: { ...est.vehicle, fuel_type: "electric" as const }, fuel: est.fuel.map((r) => ({ ...r, product: "electric" as const })) };
    expect(notes(buildFuel(ev, base, ctxFixture()))).toEqual(["rptFuelEstimatedNoteKwh"]);
  });

  it("страховки: расторгнутый полис в прошлом периоде — статус «на сегодня»", () => {
    const data = dossierFixture({ policies: [policy({ id: "p1", status: "cancelled", starts_on: "2024-01-01" })] });
    expect(sp(buildInsurance(data, { ...base, period: { from: null, to: "2025-06-01" } }, ctxFixture()))).toContain("insStatusCancelled (rptAsOfToday)");
    const now = sp(buildInsurance(data, base, ctxFixture()));
    expect(now).toContain("insStatusCancelled");
    expect(now).not.toContain("rptAsOfToday");
  });

  it("хронология: передача и смена закрепления в ту же минуту — одна строка; раздел водителей закрепления сохраняет", () => {
    const data = dossierFixture({
      assignments: [
        { id: "1", employee_id: "a", assigned_at: "2026-03-01T08:00:00Z", released_at: "2026-05-01T08:00:20Z", start_known: true, end_known: true },
        { id: "2", employee_id: "b", assigned_at: "2026-05-01T08:00:40Z", released_at: null, start_known: true, end_known: true },
      ],
      handovers: [{ id: "h1", from_employee_id: "a", to_employee_id: "b", odometer_km: 5000, reason: "scheduled", reason_note: null, fuel_percent: null, submitted_at: "2026-05-01T08:00:30Z" }],
    });
    const p = { ...base, sections: ["timeline", "drivers"] as VehicleSectionId[] };
    const tl = buildTimeline(data, p, ctxFixture()).blocks[0] as unknown as { items: { kindLabel: string }[] };
    expect(tl.items.map((i) => i.kindLabel)).toEqual(["rptEvAssigned", "handoverHistoryEntry"]);
    const { document } = buildVehicleDossier(data, p, ctxFixture());
    expect(rowsOf(document.sections.find((s) => s.id === "drivers")!)).toHaveLength(2);
  });

  it("хронология: конец без записи (end_known = false) — не событие, начало остаётся", () => {
    const data = dossierFixture({
      assignments: [{ id: "1", employee_id: "a", assigned_at: "2026-03-01T08:00:00Z", released_at: "2026-09-16T12:00:00Z", start_known: true, end_known: false }],
    });
    const tl = buildTimeline(data, { ...base, sections: ["timeline"] as VehicleSectionId[] }, ctxFixture()).blocks[0] as unknown as { items: { kindLabel: string }[] };
    expect(tl.items.map((i) => i.kindLabel)).toEqual(["rptEvAssigned"]);
    const known = dossierFixture({ assignments: [{ ...data.assignments[0], end_known: true }] });
    const tl2 = buildTimeline(known, { ...base, sections: ["timeline"] as VehicleSectionId[] }, ctxFixture()).blocks[0] as unknown as { items: { kindLabel: string }[] };
    expect(tl2.items.map((i) => i.kindLabel)).toEqual(["rptEvAssigned", "rptEvReleased"]);
  });

  it("хронология: осмотр печатается тем же моментом, по которому сортируется", () => {
    // Начат 31.08 в Берлине, завершён 01.09 — день и печать берут завершение.
    const data = dossierFixture({ inspections: [{ id: "i1", status: "submitted", created_at: "2026-08-31T10:00:00Z", submitted_at: "2026-08-31T22:30:00Z" }] });
    const sec = buildTimeline(data, { ...base, period: { from: "2026-09-01", to: null } }, ctxFixture());
    const tl = sec.blocks[0] as unknown as { items: { date: string }[] };
    expect(tl.items.map((i) => i.date)).toEqual(["2026-09-01"]);
  });
});
