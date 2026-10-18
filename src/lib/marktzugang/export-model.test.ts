import { describe, expect, it } from "vitest";
import {
  coverStatusDe,
  entryNumbers,
  ekCategory,
  ekColumn,
  ekYears,
  fileSlug,
  fleetCount,
  packageComplete,
  fleetEmpty,
  bnetzaStaff,
  packageEntries,
  packageFiles,
  type PackageDoc,
} from "./export-model";
import type { Tracker } from "./trackers";

describe("Eigenerklärung — категории", () => {
  it("PGR важнее типа занятости", () => {
    expect(ekCategory({ category: "full_time", personengruppe: "102" })).toBe("andere");
    expect(ekCategory({ category: "full_time", personengruppe: "109" })).toBe("minijob");
    expect(ekCategory({ category: "part_time", personengruppe: "110" })).toBe("voruebergehend");
    expect(ekCategory({ category: "full_time", personengruppe: "101" })).toBe("vollzeit");
  });
  it("тип не указан — пробел, а не «andere»", () => {
    expect(ekCategory({ category: "unknown", personengruppe: null })).toBeNull();
    expect(ekCategory({ category: "managing_director", personengruppe: null })).toBe("gf");
  });
});

describe("Eigenerklärung — колонка", () => {
  const rows = [
    { category: "full_time", personengruppe: null, kep: true, headcount: 10.5 },
    { category: "full_time", personengruppe: null, kep: false, headcount: 2 },
    { category: "mini_job", personengruppe: null, kep: true, headcount: 3 },
    { category: "unknown", personengruppe: null, kep: true, headcount: 4 },
  ];
  it("суммы, KEP и неразнесённые", () => {
    const c = ekColumn(2025, rows);
    expect(c.source).toBe("average");
    expect(c.cells.vollzeit).toEqual({ total: 12.5, kep: 10.5 });
    expect(c.cells.minijob).toEqual({ total: 3, kep: 3 });
    expect(c.sum).toEqual({ total: 15.5, kep: 13.5 });
    expect(c.unclassified).toBe(4);
  });
  it("ручные цифры года заменяют посчитанные целиком", () => {
    const c = ekColumn(2024, rows, [
      { year: 2024, category: "vollzeit", total: 20, kep: 18 },
      { year: 2024, category: "minijob", total: 2, kep: null },
    ]);
    expect(c.source).toBe("manual");
    expect(c.cells.vollzeit).toEqual({ total: 20, kep: 18 });
    expect(c.cells.minijob).toEqual({ total: 2, kep: null });
    // «В KEP» не внесено хоть у одной категории — сумма KEP неизвестна.
    expect(c.sum).toEqual({ total: 22, kep: null });
    expect(c.unclassified).toBe(0);
  });
  it("Σ — из точных долей, не из округлённых строк", () => {
    const tiny = [1, 2, 3, 4, 5].map((i) => ({ category: i % 2 ? "full_time" : "part_time", personengruppe: String(100 + i), kep: false, headcount: 1 / 12 }));
    // Пять групп по 1/12 — 0,4, а не 5 × 0,1.
    expect(ekColumn(2025, tiny).sum.total).toBe(0.4);
  });
  it("aktuell — на сегодня, ручные к нему не применяются", () => {
    const c = ekColumn(null, rows, [{ year: 2026, category: "vollzeit", total: 1, kep: 1 }]);
    expect(c.source).toBe("today");
    expect(c.cells.vollzeit.total).toBe(12.5);
  });
  it("годы формы и парк", () => {
    expect(ekYears("2026-09-29")).toEqual([2024, 2025, 2026]);
    expect(
      fleetCount([
        { weight_class: "heavy", used_for_kep: true, vehicles: 2 },
        { weight_class: "light", used_for_kep: true, vehicles: 30 },
        { weight_class: "light", used_for_kep: false, vehicles: 5 },
        { weight_class: "unknown", used_for_kep: true, vehicles: 1 },
      ]),
    ).toEqual({ light: 30, heavy: 2, unknown: 1 });
  });
});

describe("пакет по трекеру", () => {
  const row = (state: string, doc: string | null, extra: Record<string, unknown> = {}) => ({
    instanceKey: null,
    state,
    doc: doc ? { id: doc, issued_on: "2026-06-01" } : null,
    docType: "X",
    expiresOn: "2026-09-01",
    daysLeft: null,
    refreshForCheck: false,
    mark: null,
    undeterminedReason: null,
    ...extra,
  });
  const tracker = (rows: ReturnType<typeof row>[][]) =>
    ({
      list: { code: "AUFTRAGGEBER" },
      items: rows.map((r, i) => ({ key: `k${i}`, listCode: "AUFTRAGGEBER", docTypes: [`T${i}`], instanceKind: "none", mandatory: true, warnDays: 30, rows: r })),
    }) as unknown as Tracker;
  const docs: PackageDoc[] = [
    { id: "ok", status: "ok", restricted: false },
    { id: "old", status: "ok", restricted: false },
    { id: "fz", status: "ok", restricted: true },
  ];

  it("статусы: в пакет, просрочен, нет, приложит админ, в истории — пропуск", () => {
    const t = tracker([[row("ok", "ok")], [row("expired", "old")], [row("missing", null)], [row("ok", "fz")], [row("historic", "old")]]);
    const e = packageEntries(t, docs, { canSeeRestricted: false });
    expect(e.map((x) => x.status)).toEqual(["included", "expired", "missing", "later"]);
    expect(packageFiles(e).map((x) => x.docId)).toEqual(["ok", "old"]);
    expect(packageComplete(e)).toBe(false);
    // Админу закрытое доступно — оно в пакете.
    expect(packageEntries(t, docs, { canSeeRestricted: true })[3].status).toBe("included");
  });
  it("полный — только без просрочки и без «к проверке обновить»", () => {
    expect(packageComplete(packageEntries(tracker([[row("ok", "ok")]]), docs, { canSeeRestricted: false }))).toBe(true);
    const refresh = tracker([[row("ok", "ok", { refreshForCheck: true })]]);
    expect(packageComplete(packageEntries(refresh, docs, { canSeeRestricted: false }))).toBe(false);
  });
  it("красная «проблема» (долги, записи в реестре) — файл в пакете, но пакет не полный (QA 29.09, J1)", () => {
    const e = packageEntries(tracker([[row("problem", "ok")]]), docs, { canSeeRestricted: false });
    expect(e[0].status).toBe("included");
    expect(e[0].blocked).toBe(true);
    expect(packageComplete(e)).toBe(false);
  });
  it("пустой автопарк и сотрудники для BNetzA (E1/E2)", () => {
    expect(fleetEmpty([])).toBe(true);
    expect(fleetEmpty([{ vehicles: 0 }])).toBe(true);
    expect(fleetEmpty([{ vehicles: 2 }])).toBe(false);
    expect(
      bnetzaStaff([
        { category: "full_time", kep: true, headcount: 10 },
        { category: "part_time", kep: false, headcount: 2 },
        { category: "borrowed", kep: true, headcount: 5 },
        { category: "managing_director", kep: true, headcount: 1 },
      ]),
    ).toEqual({ total: 12, kep: 10 });
  });
  it("обложка — нейтральные немецкие строки", () => {
    const fmt = (iso: string) => iso.split("-").reverse().join(".");
    const [inc, exp, miss, later] = packageEntries(
      tracker([[row("ok", "ok")], [row("expired", "old")], [row("missing", null)], [row("ok", "fz")]]),
      docs,
      { canSeeRestricted: false },
    );
    expect(coverStatusDe(inc, fmt)).toBe("liegt bei (ausgestellt 01.06.2026)");
    expect(coverStatusDe(exp, fmt)).toContain("abgelaufen am 01.09.2026");
    expect(coverStatusDe(miss, fmt)).toBe("fehlt — wird nachgereicht");
    expect(coverStatusDe(later, fmt)).toBe("wird gesondert nachgereicht");
  });
  it("имя файла без умлаутов и пробелов", () => {
    expect(fileSlug("BRO Logistik GmbH · Übersicht")).toBe("BRO-Logistik-GmbH-Uebersicht");
  });
});

describe("entryNumbers — номера пунктов на обложке", () => {
  it("несколько строк пункта — подпункты, одиночные — как есть", () => {
    expect(entryNumbers([{ position: 12 }, { position: 13 }, { position: 13 }, { position: 13 }, { position: 14 }])).toEqual(["12", "13.1", "13.2", "13.3", "14"]);
  });
});
