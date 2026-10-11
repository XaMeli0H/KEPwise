import { cellText } from "@/lib/reports/document";
import { describe, expect, it } from "vitest";
import { messages } from "@/lib/i18n/messages";
import { createPeople } from "@/lib/reports/people";
import { dossierFixture, ctxFixture, fixturePeople } from "./fixtures";
import { buildSummary } from "./build-summary";
import { buildDrivers } from "./build-drivers";
import { buildDamage } from "./build-damage";
import { buildOdometer } from "./build-odometer";
import { sketchMarks } from "./sketch-marks";
import { emptyReason, makeContext, type BuildContext } from "./context";
import { fuelConsumption } from "./fuel";
import type { DossierParams } from "./params";
import type { VehicleDossierData } from "./data";

// Intl ставит неразрывный пробел между разрядами — сравниваем по смыслу.
const sp = (v: unknown) => JSON.parse(JSON.stringify(v).replace(/[\u00a0\u202f]/g, " "));

const base: DossierParams = { vehicleId: "veh", period: { from: null, to: null }, locale: "ru", format: "pdf", attachments: "none", showNames: false, sections: [] };

describe("пустота — три вида", () => {
  it("нет записей вообще / нет в периоде / есть", () => {
    expect(emptyReason(0, 0)).toBe("not_recorded");
    expect(emptyReason(5, 0)).toBe("none_in_period");
    expect(emptyReason(5, 2)).toBeNull();
  });
});

describe("день компании", () => {
  it("22:30 UTC 31.08 — это 1 сентября в Берлине и попадает в сентябрьский период", () => {
    const ctx = ctxFixture();
    expect(ctx.day("2026-08-31T22:30:00Z")).toBe("2026-09-01");
    expect(ctx.day("2026-08-31")).toBe("2026-08-31");
    expect(ctx.day(null)).toBeNull();
    const data = dossierFixture({ odometer: [{ odometer: 5000, recorded_at: "2026-08-31T22:30:00Z", source: "manual" }] });
    const sec = buildOdometer(data, { ...base, period: { from: "2026-09-01", to: "2026-09-30" }, sections: ["odometer"] }, ctx);
    const t = sec.blocks.find((b) => b.kind === "table");
    expect(t && t.kind === "table" ? t.rows.length : 0).toBe(1);
  });
  it("настоящий контекст: дата и пробег в языке документа", () => {
    const ctx = makeContext("de", "Europe/Berlin", "2026-09-15", createPeople(fixturePeople, { showNames: false, driverWord: "Fahrer", deletedWord: "gelöscht", unknownWord: "—" }));
    expect(ctx.date("2026-08-31T22:30:00Z")).toBe("01.09.2026");
    expect(ctx.date("2026-08-03")).toBe("03.08.2026");
    expect(ctx.date(null)).toBe("—");
  });
});

describe("сводка", () => {
  it("машина из импорта без года, VIN и пробега — прочерк «не внесён», а не 0 км", () => {
    const data = dossierFixture({ vehicle: { ...dossierFixture().vehicle, year: null, vin: null, current_odometer: 0 } });
    const s = buildSummary(data, base, ctxFixture());
    expect(s.facts.find((f) => f.label === "vin")?.value).toBe("rptNotRecorded");
    expect(s.facts.find((f) => f.label === "year")?.value).toBe("rptNotRecorded");
    expect(s.tiles.find((t) => t.label === "rptTileOdometer")?.value).toBe("rptNotRecorded");
    expect(JSON.stringify(s)).not.toContain("null");
  });
  it("сумма ремонтов и расход в сводке — только при отмеченных разделах", () => {
    const data = dossierFixture({ repairs: [{ id: "r1", occurred_on: "2026-05-01", description: "Öl", status: "done", kind: "repair", labor_cost: 100, odometer: null, invoice_number: "", is_external: false, service_name: "", cancel_reason: "" }] });
    const without = buildSummary(data, base, ctxFixture());
    expect(without.tiles.some((t) => t.label === "rptTileRepairs")).toBe(false);
    expect(without.tiles.some((t) => t.label === "rptTileConsumption")).toBe(false);
    const withRepairs = buildSummary(data, { ...base, sections: ["repairs", "fuel"] }, ctxFixture());
    expect(withRepairs.tiles.some((t) => t.label === "rptTileRepairs")).toBe(true);
    expect(withRepairs.tiles.some((t) => t.label === "rptTileConsumption")).toBe(true);
  });
  it("расход в плитке — литры и км месяцев периода, месяцы без км не в счёт", () => {
    const data = dossierFixture({
      fuel: [{ period_month: "2026-08-01", liters: 100, km: 1000, per100: 10, source: "transactions" as const, product: "diesel" as const, odometer: null }, { period_month: "2026-09-01", liters: 110, km: 1000, per100: 11, source: "transactions" as const, product: "diesel" as const, odometer: null }, { period_month: "2026-07-01", liters: 90, km: null, per100: null, source: "transactions" as const, product: "diesel" as const, odometer: null }],
    });
    const tile = buildSummary(data, { ...base, period: { from: "2026-08-01", to: "2026-09-30" }, sections: ["fuel"] }, ctxFixture()).tiles.find((t) => t.label === "rptTileConsumption");
    expect(tile?.value).toBe("10,5 fuelLitersUnit");
  });
  it("осмотры повреждений — разбивка вины, без слова «ДТП» и без «наша вина: 0» у старых", () => {
    const data = dossierFixture({
      inspections: [{ id: "i1", status: "submitted", created_at: "2026-07-28T10:00:00Z", submitted_at: "2026-07-28T11:00:00Z" }],
      completions: [{ inspection_id: "i1", fault: "unknown", culprit_employee_id: null, other_party_name: "", other_party_plate: "", other_party_insurer: "", repair_cost_estimate: null }],
    });
    const tile = buildSummary(data, base, ctxFixture()).tiles.find((t) => t.label === "rptTileDamage");
    expect(tile?.value).toBe("1");
    expect(tile?.note).toBe("rptFaultSplit(ours=0,third=0,unknown=1)");
    expect(tile?.tone).toBeUndefined();
    // Своя вина — пометка-предупреждение (в PDF красным).
    const ours = dossierFixture({ ...data, completions: [{ ...data.completions[0], fault: "ours" }] });
    expect(buildSummary(ours, base, ctxFixture()).tiles.find((t) => t.label === "rptTileDamage")?.tone).toBe("alert");
  });
  it("факты на конец периода и подпись об этом", () => {
    const s = buildSummary(dossierFixture(), { ...base, period: { from: "2026-08-03", to: "2026-08-03" } }, ctxFixture());
    expect(s.factsAsOf).toBe("rptFactsAsOf(date=2026-08-03)");
  });
  it("архивная машина — «выведена из парка», а не статус", () => {
    const v = { ...dossierFixture().vehicle, is_archived: true, archived_at: "2026-09-01T08:00:00Z", status: "out_of_service" };
    const s = buildSummary(dossierFixture({ vehicle: v }), base, ctxFixture());
    expect(s.facts.find((f) => f.label === "status")?.value).toBe("rptArchivedOn(date=2026-09-01)");
  });
  it("на конец периода: статус, водитель, локация и пробег того дня, а не сегодняшние", () => {
    const data = dossierFixture({
      vehicle: { ...dossierFixture().vehicle, status: "active", assigned_employee_id: "a", organization_id: "org2" },
      statusEvents: [{ previous_status: "active", new_status: "in_maintenance", event_type: "status_change", created_at: "2026-07-01T08:00:00Z" }, { previous_status: "in_maintenance", new_status: "active", event_type: "status_change", created_at: "2026-09-01T08:00:00Z" }],
      assignments: [{ id: "1", employee_id: "b", assigned_at: "2026-01-10T08:00:00Z", released_at: "2026-08-31T17:00:00Z", start_known: true, end_known: true }, { id: "2", employee_id: "a", assigned_at: "2026-09-01T08:00:00Z", released_at: null, start_known: true, end_known: true }],
      moves: [{ created_at: "2026-09-05T10:00:00Z", from: "org1", to: "org2" }],
      odometer: [{ odometer: 70000, recorded_at: "2026-07-15T08:00:00Z", source: "manual" }, { odometer: 71000, recorded_at: "2026-08-02T08:00:00Z", source: "manual" }, { odometer: 84000, recorded_at: "2026-09-10T08:00:00Z", source: "manual" }],
      documents: [{ doc_type: "tuv_hu", number: null, issued_on: "2025-05-01", expires_on: "2027-05-01", file_path: null }],
    });
    const s = buildSummary(data, { ...base, period: { from: "2026-08-01", to: "2026-08-03" } }, ctxFixture(true));
    const fact = (l: string) => s.facts.find((f) => f.label === l)?.value;
    expect(fact("status")).toBe("inMaintenance");
    expect(fact("driver")).toBe("Petru Ionescu");
    expect(fact("locCurrent")).toBe("Berlin");
    expect(fact("huUntil")).toBe("2027-05-01");
    expect(fact("vdocRegistration")).toBe("rptNotRecorded");
    const odo = s.tiles.find((t) => t.label === "rptTileOdometer");
    expect(sp(odo?.value)).toBe("71 000 km");
    expect(sp(odo?.note)).toBe("rptDrivenInPeriod(km=1 000 km)");
  });
});

describe("водители", () => {
  const assignments = [
    { id: "1", employee_id: "b", assigned_at: "2026-01-10T08:00:00Z", released_at: "2026-06-30T17:00:00Z", start_known: true, end_known: true },
    { id: "2", employee_id: "a", assigned_at: "2026-09-15T00:00:00Z", released_at: null, start_known: false, end_known: true },
  ];
  it("без галочки имён — «Водитель N», начало не записано подписано", () => {
    const sec = buildDrivers(dossierFixture({ assignments }), { ...base, sections: ["drivers"] }, ctxFixture(false)).section;
    const table = sec.blocks.find((b) => b.kind === "table");
    expect(table && table.kind === "table" ? table.rows.map((r) => r[0]) : []).toEqual(["Водитель 1", "Водитель 2"]);
    expect(table && table.kind === "table" ? table.rows[1][1] : null).toBe("rptStartNotRecorded");
    expect(sec.personal).toBe(true);
  });
  it("конец не записан (end_known = false, чистка 150): подпись вместо даты, но released_at — жёсткая граница периода", () => {
    const closedByCleanup = [{ id: "1", employee_id: "b", assigned_at: "2026-01-10T08:00:00Z", released_at: "2026-09-16T12:00:00Z", start_known: true, end_known: false }];
    const period = (from: string, to: string) => ({ ...base, sections: ["drivers" as const], period: { from, to } });
    // Сентябрь содержит released_at — строка есть, с подписью вместо даты.
    const sep = buildDrivers(dossierFixture({ assignments: closedByCleanup }), period("2026-09-01", "2026-09-30"), ctxFixture(true)).section;
    const table = sep.blocks.find((b) => b.kind === "table");
    expect(table && table.kind === "table" ? table.rows.map((r) => r.slice(1, 3)) : null).toEqual([["2026-01-10", "rptEndNotRecorded"]]);
    expect(buildSummary(dossierFixture({ assignments: closedByCleanup }), period("2026-09-01", "2026-09-30"), ctxFixture(true)).tiles.find((t) => t.label === "rptTileDrivers")?.value).toBe(ctxFixture(true).number(1));
    // Октябрь и позже — после released_at: строки нет.
    for (const [from, to] of [["2026-10-01", "2026-10-31"], ["2030-01-01", "2030-12-31"]]) {
      const later = buildDrivers(dossierFixture({ assignments: closedByCleanup }), period(from, to), ctxFixture(true)).section;
      expect(later.blocks.some((b) => b.kind === "table")).toBe(false);
      // Плитка «Водители» берёт тот же assignmentsInPeriod — строка вне периода не считается.
      const tile = buildSummary(dossierFixture({ assignments: closedByCleanup }), period(from, to), ctxFixture(true)).tiles.find((t) => t.label === "rptTileDrivers");
      expect(tile?.value).toBe(ctxFixture(true).number(0));
    }
  });
  it("водитель на дату в сводке по-прежнему считается по released_at и при end_known = false", () => {
    const data = dossierFixture({
      vehicle: { ...dossierFixture().vehicle, assigned_employee_id: null },
      assignments: [{ id: "1", employee_id: "b", assigned_at: "2026-01-10T08:00:00Z", released_at: "2026-03-01T08:00:00Z", start_known: true, end_known: false }],
    });
    const fact = (to: string) => buildSummary(data, { ...base, period: { from: null, to } }, ctxFixture(true)).facts.find((f) => f.label === "driver")?.value;
    expect(fact("2026-02-01")).toBe("Petru Ionescu");
    expect(fact("2026-04-01")).not.toBe("Petru Ionescu");
  });
  it("пересекающиеся закрепления помечены", () => {
    const overlap = [
      { id: "1", employee_id: "b", assigned_at: "2026-01-10T08:00:00Z", released_at: null, start_known: true, end_known: true },
      { id: "2", employee_id: "a", assigned_at: "2026-03-01T08:00:00Z", released_at: null, start_known: true, end_known: true },
    ];
    const sec = buildDrivers(dossierFixture({ assignments: overlap }), { ...base, sections: ["drivers"] }, ctxFixture(true)).section;
    const t = sec.blocks.find((b) => b.kind === "table");
    expect(t && t.kind === "table" ? t.rows.some((r) => r.includes("rptOverlap")) : false).toBe(true);
  });
  it("смена водителя в ту же минуту — не пересечение", () => {
    const seq = [
      { id: "1", employee_id: "b", assigned_at: "2026-01-10T08:00:00Z", released_at: "2026-03-01T08:00:00Z", start_known: true, end_known: true },
      { id: "2", employee_id: "a", assigned_at: "2026-03-01T08:00:00Z", released_at: null, start_known: true, end_known: true },
    ];
    const sec = buildDrivers(dossierFixture({ assignments: seq }), { ...base, sections: ["drivers"] }, ctxFixture(true)).section;
    expect(JSON.stringify(sec)).not.toContain("rptOverlap");
  });
  it("удалённый по ст. 17 — обезличен при любой галочке", () => {
    const sec = buildDrivers(dossierFixture({ assignments: [{ id: "1", employee_id: "x", assigned_at: "2026-01-01T00:00:00Z", released_at: null, start_known: true, end_known: true }] }), { ...base, sections: ["drivers"] }, ctxFixture(true)).section;
    const t = sec.blocks.find((b) => b.kind === "table");
    expect(t && t.kind === "table" ? t.rows[0][0] : null).toBe("сотрудник удалён");
  });
  it("нет закреплений вовсе — «в KEPwise не внесено»", () => {
    const sec = buildDrivers(dossierFixture(), { ...base, sections: ["drivers"] }, ctxFixture()).section;
    expect(sec.blocks).toEqual([{ kind: "empty", reason: "not_recorded", text: "rptEmptyNotRecorded" }]);
  });
  it("текущий водитель без открытого закрепления — «начало не записано»", () => {
    const data = dossierFixture({ vehicle: { ...dossierFixture().vehicle, assigned_employee_id: "a" } });
    const t = buildDrivers(data, { ...base, sections: ["drivers"] }, ctxFixture(true)).section.blocks.find((b) => b.kind === "table");
    expect(t && t.kind === "table" ? t.rows : []).toEqual([["Anna Nowak", "rptStartNotRecorded", "ongoing", ""]]);
  });
  it("передачи — причина, пробег, бак и SHA-256 акта; пустое не печатается как null", () => {
    const data = dossierFixture({
      assignments,
      handovers: [{ id: "h1", from_employee_id: "b", to_employee_id: null, odometer_km: 52000, reason: "archive_replacement", reason_note: null, fuel_percent: null, submitted_at: "2026-06-30T17:00:00Z" }],
      handoverHashes: [{ handover_id: "h1", report_html_sha256: "abc123" }],
    });
    const tables = buildDrivers(data, { ...base, sections: ["drivers"] }, ctxFixture(true)).section.blocks.filter((b) => b.kind === "table");
    const h = tables[1];
    expect(sp(h && h.kind === "table" ? h.rows[0].map(cellText) : null)).toEqual(["2026-06-30", "Petru Ionescu", "—", "52 000 km", "replaceReasonArchive", "—", "abc123"]);
    // Для Excel — сырые числа: пробег числом, бак не внесён — null.
    expect(h && h.kind === "table" ? [h.rows[0][3], h.rows[0][5]] : null).toMatchObject([{ n: 52000, fmt: "km" }, { n: null, fmt: "percent" }]);
  });
});

describe("повреждения", () => {
  const inspections = [{ id: "i1", status: "submitted", created_at: "2026-07-28T10:00:00Z", submitted_at: "2026-07-28T11:00:00Z" }];
  const completions = [{ inspection_id: "i1", fault: "third_party" as const, culprit_employee_id: "a", other_party_name: "Max Muster", other_party_plate: "M-XY 4411", other_party_insurer: "HUK", repair_cost_estimate: 1200 }];
  const marks = [{ id: "m1", inspection_id: "i1", view: "rear", zone_id: "", label: "1", severity: "medium", comment: null, photo_url: "org/damage-marks/p.jpg", damage_type: "dent", mark_kind: "point", points: [{ x: 10, y: 10 }] }];
  it("снимок передачи из связанной фирмы (237): подписан «перенесено из фирмы …», без вины и оценки, отметки — в досье", () => {
    const carried = [{ ...inspections[0], origin: "transfer" as const, carried_from: "Alpha GmbH" }];
    const { section } = buildDamage(
      dossierFixture({ inspections: carried, completions: [], marks }),
      { ...base, sections: ["damage", "repairs"] },
      ctxFixture(false),
    );
    const text = JSON.stringify(section);
    expect(text).toContain("lnkDmgCarried(name=Alpha GmbH)");
    expect(text).not.toContain("dmgFault");
    expect(text).not.toContain("rptEstimate");
    expect(section.blocks.some((b) => b.kind === "table")).toBe(true);
    const unknown = buildDamage(
      dossierFixture({ inspections: [{ ...carried[0], carried_from: null }], marks }),
      { ...base, sections: ["damage"] },
      ctxFixture(false),
    );
    expect(JSON.stringify(unknown.section)).toContain("lnkDmgCarriedUnknown");
  });
  it("без галочки имён данные второй стороны скрыты", () => {
    const { section } = buildDamage(dossierFixture({ inspections, completions, marks }), { ...base, sections: ["damage"] }, ctxFixture(false));
    expect(JSON.stringify(section)).not.toContain("M-XY 4411");
    expect(JSON.stringify(section)).not.toContain("Max Muster");
    expect(JSON.stringify(section)).not.toContain("null");
  });
  it("с галочкой — видны", () => {
    const { section } = buildDamage(dossierFixture({ inspections, completions, marks }), { ...base, showNames: true, sections: ["damage"] }, ctxFixture(true));
    expect(JSON.stringify(section)).toContain("M-XY 4411");
  });
  it("вложения: none — ни одной картинки; sketches — эскиз; all — эскиз и фото", () => {
    const d = dossierFixture({ inspections, completions, marks });
    expect(buildDamage(d, { ...base, sections: ["damage"] }, ctxFixture()).images).toEqual([]);
    expect(buildDamage(d, { ...base, attachments: "sketches", sections: ["damage"] }, ctxFixture()).images.map((i) => i.kind)).toEqual(["sketch"]);
    expect(buildDamage(d, { ...base, attachments: "all", sections: ["damage"] }, ctxFixture()).images.map((i) => i.kind).sort()).toEqual(["photo", "sketch"]);
  });
  it("подписи — только с галочкой имён и не удалённого по ст. 17", () => {
    const damageSignatures = [
      { id: "s1", parent_id: "i1", role: "driver", signer_employee_id: "a", signature_path: "org/sig/a.png", signed_at: "2026-07-28T11:00:00Z" },
      { id: "s2", parent_id: "i1", role: "inspector", signer_employee_id: "x", signature_path: "org/sig/x.png", signed_at: "2026-07-28T11:00:00Z" },
    ];
    const d = dossierFixture({ inspections, completions, marks, damageSignatures });
    const params = { ...base, attachments: "sketches" as const, sections: ["damage" as const] };
    expect(buildDamage(d, params, ctxFixture(false)).images.some((i) => i.kind === "signature")).toBe(false);
    const withNames = buildDamage(d, { ...params, showNames: true }, ctxFixture(true));
    expect(withNames.images.filter((i) => i.kind === "signature").map((i) => i.key)).toEqual(["sig:s1"]);
    const keys = withNames.section.blocks.flatMap((b) => (b.kind === "images" ? b.images.map((i) => i.key) : []));
    expect(keys).toEqual(expect.arrayContaining(["sketch:i1:rear", "sig:s1"]));
  });
  it("вина, оценка ремонта, ремонт повреждения и SHA-256 актов", () => {
    const d = dossierFixture({
      inspections, completions, marks,
      damageRepairs: [{ id: "dr1", repaired_at: "2026-08-10", actual_cost: null, note: null, mark_ids: ["m1"] }],
      damageHashes: [{ inspection_id: "i1", repair_id: null, sha256: "hash-i1" }, { inspection_id: null, repair_id: "dr1", sha256: "hash-dr1" }],
    });
    const s = JSON.stringify(buildDamage(d, { ...base, sections: ["damage"] }, ctxFixture()).section);
    for (const part of ["dmgFaultThird", "hash-i1", "hash-dr1", "damageTypeDent", "rptSeverityMedium", "viewRear", "Водитель 1"]) expect(s).toContain(part);
  });
  it("колонка «№» таблицы совпадает с номером метки на эскизе", () => {
    const many = [
      { ...marks[0], id: "a1", view: "front" },
      { ...marks[0], id: "b1", inspection_id: "i2", view: "rear" },
      { ...marks[0], id: "a2", view: "rear" },
      { ...marks[0], id: "a3", view: "front", mark_kind: "line", points: [{ x: 1, y: 1 }, { x: 5, y: 5 }] },
      { ...marks[0], id: "b2", inspection_id: "i2", view: "left" },
    ];
    const insp2 = [...inspections, { id: "i2", status: "submitted", created_at: "2026-07-29T10:00:00Z", submitted_at: "2026-07-29T11:00:00Z" }];
    const d = dossierFixture({ inspections: insp2, completions, marks: many });
    const { section } = buildDamage(d, { ...base, attachments: "sketches", sections: ["damage"] }, ctxFixture());
    const tables = section.blocks.filter((b) => b.kind === "table" && b.columns[0] === "rptColMarkNo");
    expect(tables).toHaveLength(2);
    const tableNo = new Map<string, string>();
    const perInspection = [many.filter((m) => m.inspection_id === "i1"), many.filter((m) => m.inspection_id === "i2")];
    tables.forEach((t, ti) => {
      if (t.kind !== "table") return;
      t.rows.forEach((row, ri) => tableNo.set(perInspection[ti][ri].id, String(row[0])));
    });
    const sketch = new Map<string, string>();
    for (const view of ["front", "rear", "left"]) {
      for (const insp of ["i1", "i2"]) {
        const ids = many.filter((m) => m.inspection_id === insp && m.view === view).map((m) => m.id);
        const nums = sketchMarks(d.marks, ids);
        ids.forEach((id, k) => sketch.set(id, String(nums[k].num)));
      }
    }
    expect(Object.fromEntries(tableNo)).toEqual({ a1: "1", a2: "2", a3: "3", b1: "1", b2: "2" });
    expect(Object.fromEntries(sketch)).toEqual(Object.fromEntries(tableNo));
  });
  it("осмотров нет в периоде — «за период записей нет»", () => {
    const { section } = buildDamage(dossierFixture({ inspections, completions, marks }), { ...base, period: { from: "2026-09-01", to: "2026-09-30" }, sections: ["damage"] }, ctxFixture());
    expect(section.blocks).toEqual([{ kind: "empty", reason: "none_in_period", text: "rptEmptyNoneInPeriod" }]);
  });
});

describe("пробег", () => {
  it("в PDF телематика сводится по месяцам, ручные — все; в Excel — все строки", () => {
    const odometer = [
      { odometer: 1000, recorded_at: "2026-08-01T02:00:00Z", source: "telematics" as const },
      { odometer: 1400, recorded_at: "2026-08-15T02:00:00Z", source: "telematics" as const },
      { odometer: 1500, recorded_at: "2026-08-20T12:00:00Z", source: "manual" as const },
      { odometer: 2100, recorded_at: "2026-09-02T02:00:00Z", source: "telematics" as const },
    ];
    const rowsOf = (fmt: "pdf" | "xlsx") => {
      const t = buildOdometer(dossierFixture({ odometer }), { ...base, format: fmt, sections: ["odometer"] }, ctxFixture()).blocks.find((b) => b.kind === "table");
      return t && t.kind === "table" ? t.rows : [];
    };
    expect(rowsOf("pdf").length).toBe(3); // авг-телематика (последнее), ручное, сент-телематика
    expect(sp(rowsOf("pdf")[0].map(cellText))).toEqual(["2026-08-15", "1 400 km", "rptSourceTelematics"]);
    expect(rowsOf("xlsx").length).toBe(4);
  });
  it("месячный обход подписан источником, а не словом «undefined»", () => {
    // 21:59 UTC = 23:59 по Берлину того же дня — момент точки месячного обхода (157).
    const odometer = [{ odometer: 3000, recorded_at: "2026-08-31T21:59:00Z", source: "monthly_round" as const }];
    const table = buildOdometer(dossierFixture({ odometer }), { ...base, format: "pdf", sections: ["odometer"] }, ctxFixture()).blocks.find((b) => b.kind === "table");
    const rows = table && table.kind === "table" ? table.rows : [];
    expect(sp(rows.map((r) => r.map(cellText)))).toEqual(sp([["2026-08-31", "3 000 km", "odoSourceRound"]]));
  });
  it("нет показаний — «в KEPwise не внесено»", () => {
    expect(buildOdometer(dossierFixture(), { ...base, sections: ["odometer"] }, ctxFixture()).blocks).toEqual([{ kind: "empty", reason: "not_recorded", text: "rptEmptyNotRecorded" }]);
  });
});

// Ключи построителей в основном динамические (карты, тернарники) — keys-exist.test их
// не видит. Прогоняем построители на богатых данных и сверяем каждый вызов tr со словарём.
describe("ключи построителей части 1 есть в словаре", () => {
  it("каждый использованный ключ существует в de", () => {
    const used = new Set<string>();
    const recording = (showNames: boolean): BuildContext => {
      const c = ctxFixture(showNames);
      return { ...c, tr: (key, params) => { used.add(key); return c.tr(key, params); } };
    };
    const data: VehicleDossierData = dossierFixture({
      vehicle: { ...dossierFixture().vehicle, is_archived: true, archived_at: "2026-09-01T08:00:00Z", assigned_employee_id: "a" },
      assignments: [{ id: "1", employee_id: "b", assigned_at: "2026-01-10T08:00:00Z", released_at: null, start_known: false, end_known: true }, { id: "2", employee_id: "a", assigned_at: "2026-03-01T08:00:00Z", released_at: "2026-04-01T08:00:00Z", start_known: true, end_known: true }],
      handovers: ["scheduled", "accident", "breakdown", "reassignment", "other", "archive_replacement"].map((reason, i) => ({ id: `h${i}`, from_employee_id: "a", to_employee_id: "b", odometer_km: 1000 + i, reason, reason_note: "x", fuel_percent: 50, submitted_at: "2026-05-01T08:00:00Z" })),
      inspections: ["ours", "third_party", "unknown"].map((_, i) => ({ id: `i${i}`, status: "submitted", created_at: "2026-07-28T10:00:00Z", submitted_at: null })),
      completions: (["ours", "third_party", "unknown"] as const).map((fault, i) => ({ inspection_id: `i${i}`, fault, culprit_employee_id: "a", other_party_name: "M", other_party_plate: "P", other_party_insurer: "I", repair_cost_estimate: 10 })),
      marks: (["light", "medium", "severe"] as const).flatMap((severity, i) => (["front", "rear", "left", "right", "top"] as const).map((view) => ({ id: `m${i}${view}`, inspection_id: `i${i}`, view, zone_id: "", label: "", severity, comment: "c", photo_url: "p", damage_type: ["scratch", "dent", "chip", "glass_crack", "rust", "other"][i], mark_kind: "zone", points: null }))),
      damageRepairs: [{ id: "dr1", repaired_at: "2026-08-10", actual_cost: 50, note: "n", mark_ids: ["m0front"] }],
      handoverPhotos: [{ id: "hp1", handover_id: "h0", photo_path: "org/handover/h0/1.jpg", note: "n" }],
      handoverSignatures: [{ id: "hs1", parent_id: "h0", role: "driver", signer_employee_id: "a", signature_path: "org/handover/h0/driver.png", signed_at: "2026-05-01T08:00:00Z" }],
      odometer: (["manual", "telematics", "handover"] as const).map((source, i) => ({ odometer: 1000 + i, recorded_at: `2026-0${i + 1}-15T08:00:00Z`, source })),
      repairs: [{ id: "r1", occurred_on: "2026-05-01", description: "Öl", status: "done", kind: "repair", labor_cost: 100, odometer: null, invoice_number: "", is_external: false, service_name: "", cancel_reason: "" }],
      repairParts: [{ repair_id: "r1", name: "Filter", quantity: 1, unit: "pcs", unit_price: 20, price_known: true }],
      fuel: [{ period_month: "2026-08-01", liters: 100, km: 1000, per100: 10, source: "transactions" as const, product: "diesel" as const, odometer: null }],
      documents: [{ doc_type: "tuv_hu", number: "1", issued_on: "2025-01-01", expires_on: "2027-01-01", file_path: null }, { doc_type: "registration", number: "ZB-1", issued_on: "2021-01-01", expires_on: null, file_path: null }],
      statusEvents: ["active", "at_base", "in_maintenance", "out_of_service", "reserved"].map((s) => ({ previous_status: null, new_status: s, event_type: "status_change", created_at: "2026-02-01T08:00:00Z" })),
    });
    for (const showNames of [false, true]) {
      for (const format of ["pdf", "xlsx"] as const) {
        const p: DossierParams = { ...base, format, showNames, attachments: "all", sections: ["repairs", "fuel"] };
        buildDrivers({ ...data, assignments: [] }, p, recording(showNames));
        const ctx = recording(showNames);
        buildSummary(data, p, ctx);
        buildSummary(dossierFixture(), p, ctx);
        buildSummary({ ...data, vehicle: { ...data.vehicle, fuel_type: "electric", is_archived: false } }, p, ctx);
        buildDrivers(data, p, ctx);
        buildDrivers(dossierFixture(), p, ctx);
        buildDamage(data, p, ctx);
        buildDamage(data, { ...p, period: { from: "2030-01-01", to: null } }, ctx);
        buildOdometer(data, p, ctx);
      }
    }
    expect(used.size).toBeGreaterThan(30);
    const missing = [...used].filter((k) => !(k in messages.de));
    expect(missing).toEqual([]);
  });
});

describe("фиксы раунда 1", () => {
  const inspections = [{ id: "i1", status: "submitted", created_at: "2026-07-28T10:00:00Z", submitted_at: "2026-07-28T11:00:00Z" }, { id: "i2", status: "submitted", created_at: "2026-07-29T10:00:00Z", submitted_at: "2026-07-29T11:00:00Z" }];
  const completions = [{ inspection_id: "i1", fault: "ours" as const, culprit_employee_id: null, other_party_name: "", other_party_plate: "", other_party_insurer: "", repair_cost_estimate: 1200 }];
  const marks = (["i1", "i2"] as const).map((insp) => ({ id: `m-${insp}`, inspection_id: insp, view: "rear", zone_id: "", label: "1", severity: null, comment: null, photo_url: null, damage_type: null, mark_kind: "point", points: null }));
  const damageRepairs = [{ id: "dr1", repaired_at: "2026-08-10", actual_cost: 900, note: null, mark_ids: ["m-i1", "m-i2"] }];

  it("деньги в повреждениях — только при разделе «Ремонты и расходы»", () => {
    const d = dossierFixture({ inspections, completions, marks, damageRepairs });
    const without = JSON.stringify(buildDamage(d, { ...base, sections: ["damage"] }, ctxFixture()).section);
    expect(without).not.toContain("rptEstimate");
    expect(without).not.toContain("rptColCost");
    expect(without).not.toContain("€");
    const withMoney = JSON.stringify(buildDamage(d, { ...base, sections: ["damage", "repairs"] }, ctxFixture()).section);
    expect(withMoney).toContain("rptEstimate");
    expect(withMoney).toContain("rptColCost");
    expect(withMoney).toContain("€");
  });

  it("ремонт, закрывший метки двух осмотров, печатается один раз", () => {
    const d = dossierFixture({ inspections, completions, marks, damageRepairs });
    const blocks = buildDamage(d, { ...base, sections: ["damage"] }, ctxFixture()).section.blocks;
    const repairs = blocks.filter((b) => b.kind === "kv" && b.rows[0].label === "dmgBodyRepair");
    expect(repairs.length).toBe(1);
  });

  it("водители: у таблиц есть заголовки", () => {
    const d = dossierFixture({
      assignments: [{ id: "1", employee_id: "b", assigned_at: "2026-01-10T08:00:00Z", released_at: null, start_known: true, end_known: true }],
      handovers: [{ id: "h1", from_employee_id: "b", to_employee_id: "a", odometer_km: 1000, reason: "scheduled", reason_note: null, fuel_percent: 80, submitted_at: "2026-05-01T08:00:00Z" }],
    });
    const titles = buildDrivers(d, { ...base, sections: ["drivers"] }, ctxFixture()).section.blocks.map((b) => (b.kind === "table" ? b.title : undefined));
    expect(titles).toEqual(["rptTableAssignments", "rptTableHandovers"]);
  });

  it("водители: фото актов — только при «all», подписи — с галочкой имён и не удалённого", () => {
    const d = dossierFixture({
      handovers: [{ id: "h1", from_employee_id: "b", to_employee_id: "x", odometer_km: 1000, reason: "scheduled", reason_note: null, fuel_percent: 80, submitted_at: "2026-05-01T08:00:00Z" }],
      handoverPhotos: [{ id: "p1", handover_id: "h1", photo_path: "org/handover/h1/1.jpg", note: null }],
      handoverSignatures: [
        { id: "s1", parent_id: "h1", role: "from", signer_employee_id: "b", signature_path: "org/handover/h1/from.png", signed_at: "2026-05-01T08:00:00Z" },
        { id: "s2", parent_id: "h1", role: "to", signer_employee_id: "x", signature_path: "org/handover/h1/to.png", signed_at: "2026-05-01T08:00:00Z" },
      ],
    });
    const p = { ...base, sections: ["drivers" as const] };
    expect(buildDrivers(d, p, ctxFixture(true)).images).toEqual([]);
    expect(buildDrivers(d, { ...p, attachments: "sketches" }, ctxFixture(false)).images).toEqual([]);
    expect(buildDrivers(d, { ...p, attachments: "sketches", showNames: true }, ctxFixture(true)).images).toEqual([
      { kind: "signature", bucket: "signatures", key: "hsig:s1", path: "org/handover/h1/from.png" },
    ]);
    const all = buildDrivers(d, { ...p, attachments: "all", showNames: true }, ctxFixture(true));
    expect(all.images).toEqual([
      { kind: "photo", bucket: "damage-photos", key: "hphoto:p1", path: "org/handover/h1/1.jpg" },
      { kind: "signature", bucket: "signatures", key: "hsig:s1", path: "org/handover/h1/from.png" },
    ]);
    const refs = all.section.blocks.flatMap((b) => (b.kind === "images" ? b.images.map((i) => i.key) : []));
    expect(refs).toEqual(["hphoto:p1", "hsig:s1"]);
  });

  it("закрепление без записанного начала попадает в более ранний период", () => {
    const d = dossierFixture({ assignments: [{ id: "1", employee_id: "a", assigned_at: "2026-09-15T00:00:00Z", released_at: null, start_known: false, end_known: true }] });
    const t = buildDrivers(d, { ...base, period: { from: "2026-03-01", to: "2026-03-31" }, sections: ["drivers"] }, ctxFixture()).section.blocks.find((b) => b.kind === "table");
    expect(t && t.kind === "table" ? t.rows : []).toEqual([["Водитель 1", "rptStartNotRecorded", "ongoing", ""]]);
  });

  it("расход: суммируются месяцы периода с пробегом; месяц без км и месяцы вне периода не в счёте", () => {
    const fuel = [
      { period_month: "2026-07-01", liters: 90, km: 1000, per100: 9, source: "transactions" as const, product: "diesel" as const, odometer: null },
      { period_month: "2026-08-01", liters: 100, km: null, per100: null, source: "transactions" as const, product: "diesel" as const, odometer: null },
      { period_month: "2026-09-01", liters: 110, km: 1000, per100: 11, source: "transactions" as const, product: "diesel" as const, odometer: null },
      { period_month: "2026-10-01", liters: 100, km: 1000, per100: 10, source: "transactions" as const, product: "diesel" as const, odometer: null },
    ];
    expect(fuelConsumption(fuel, { from: "2026-08-01", to: null })).toEqual({ km: 2000, liters: 210, per100: 10.5 });
    // Итог — по литрам, что стоят за расходом строк, а не по сумме заправок месяца (13 вместо 10 в примере ниже).
    const skew = [{ period_month: "2026-09-01", product: "diesel" as const, odometer: null, liters: 120, km: 775, per100: 7.096774193548387, source: "transactions" as const },
      { period_month: "2026-10-01", product: "diesel" as const, odometer: null, liters: 10, km: 225, per100: 20, source: "transactions" as const }];
    expect(fuelConsumption(skew, { from: null, to: null }).per100).toBeCloseTo(10, 6);
    // Нет ни одного месяца с пробегом — нет расхода.
    expect(fuelConsumption([{ period_month: "2026-08-01", liters: 100, km: null, per100: null, source: "transactions" as const, product: "diesel" as const, odometer: null }], { from: null, to: null }).per100).toBeNull();
  });

  it("дата без времени — день как есть, метка времени — в поясе компании", () => {
    // UTC+14: полдень UTC здесь уже следующий день — прежний приём T12:00Z сдвигал бы дату.
    const ctx = makeContext("de", "Pacific/Kiritimati", "2026-09-15", createPeople(fixturePeople, { showNames: false, driverWord: "Fahrer", deletedWord: "gelöscht", unknownWord: "—" }));
    expect(ctx.date("2026-08-03")).toBe("03.08.2026");
    expect(ctx.date("2026-08-03T11:00:00Z")).toBe("04.08.2026");
  });
});
