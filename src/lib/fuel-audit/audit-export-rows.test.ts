import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { closedMonthColumns, findingSheet, ruleTotalsSheet, type FindingExportLabels } from "./audit-export-rows";
import type { FindingRow } from "./findings-query";

const l: FindingExportLabels = {
  t: (k) => k,
  tf: (k) => k,
  fmt: {
    num: (v: number) => String(v),
    date: (iso: string) => (iso ? `D(${iso})` : ""),
    dateTime: (iso: string) => (iso ? `T(${iso})` : ""),
    label: (k: string) => k,
  },
};

const finding = (o: Partial<FindingRow> = {}): FindingRow =>
  ({
    id: "f1",
    rule: "A1",
    severity: "hard",
    subject_kind: "transaction",
    transaction_id: "t1",
    vehicle_id: "v1",
    card_id: "c1",
    period_from: "2026-09-01",
    period_to: "2026-09-15",
    details: { hoursSince: 2, thresholdHours: 6, liters: 63.1, previousAt: "2026-09-02T17:16", previousLiters: 40 },
    status: "open",
    note: "",
    status_by: null,
    status_at: null,
    first_seen_at: "2026-09-16T08:00:00Z",
    last_seen_at: "2026-09-16T08:00:00Z",
    resolved_gone: false,
    ...o,
  }) as unknown as FindingRow;

const row = (o: Partial<FindingRow> = {}, driver = "rptWordDriver 1") => ({
  finding: finding(o),
  vehicle: { plate_number: "B-DT 2002" },
  card: { card_number: "482682", label: "KURIER 2" },
  driver,
});

describe("findingSheet", () => {
  it("подробность пробега несёт дни по норме без тура, без «где меняют»", () => {
    const details = {
      km: 4500, expectedKm: 3520, percent: 28, tolerancePercent: 15, limit: 4048, days: 22, skipped: 0, holidays: 0, drivers: 2,
      byDriver: "e9:11:2200;e1:11:1320", fromDay: "2026-09-01", toDay: "2026-09-30", fromKm: 10000, toKm: 14500,
      fromSource: "manual", toSource: "manual", workdays: 22,
    };
    expect(findingSheet([row({ rule: "K", severity: "soft", details: { ...details, flexDays: 11, flexNorm: 200 } })], l).rows[0][4])
      .toBe("auditTextKmSpanSources · auditTextKmFlexDays");
    expect(findingSheet([row({ rule: "K", severity: "soft", details })], l).rows[0][4]).toBe("auditTextKmSpanSources");
  });

  it("строка на находку; код правила в файл не попадает (решения 24, 35)", () => {
    const s = findingSheet([row()], l);
    expect(s.headers).toHaveLength(s.rows[0].length);
    // Название правила — ключ словаря, а не «A1».
    expect(s.rows[0][2]).toBe("auditRuleTwoInRow");
    expect(s.rows[0]).not.toContain("A1");
    // Машина — только госномер (23.10): номера по программе в файле нет.
    expect(s.rows[0][5]).toBe("B-DT 2002");
    expect(s.rows[0]).not.toContain("2002");
  });

  it("имя водителя берётся как есть: обезличивание сделано до листа (решение 47)", () => {
    expect(findingSheet([row({}, "Mihai Ionescu")], l).rows[0][7]).toBe("Mihai Ionescu");
    expect(findingSheet([row({}, "rptWordDriver 1")], l).rows[0][7]).toBe("rptWordDriver 1");
  });

  it("у неразобранной находки колонка «когда разобрали» пустая, а не дата появления", () => {
    const s = findingSheet([row()], l);
    expect(s.rows[0][10]).toBe("T(2026-09-16T08:00:00Z)");
    expect(s.rows[0][11]).toBe("");
  });

  it("разобранная и ушедшая находки подписаны своими словами", () => {
    const checked = findingSheet([row({ status: "checked", status_at: "2026-09-18T10:00:00Z" })], l).rows[0];
    expect(checked[8]).toBe("auditVerdictOk");
    expect(checked[11]).toBe("T(2026-09-18T10:00:00Z)");
    // «Больше не срабатывает» сильнее статуса разбора — как и на экране.
    expect(findingSheet([row({ status: "checked", resolved_gone: true })], l).rows[0][8]).toBe("auditGoneBadge");
  });

  it("старые решения читаются как «В порядке»: explained и checked дают ту же подпись, что ok", () => {
    const status = (st: string) => findingSheet([row({ status: st as FindingRow["status"] })], l).rows[0][8];
    expect(status("ok")).toBe("auditVerdictOk");
    expect(status("explained")).toBe("auditVerdictOk");
    expect(status("checked")).toBe("auditVerdictOk");
    expect(status("wrong_vehicle")).toBe("auditVerdictWrongVehicle");
    expect(status("violation")).toBe("auditVerdictViolation");
    expect(status("open")).toBe("auditTabOpen");
  });

  it("находка закрытого месяца несёт месяц, имя закрывшего и дату закрытия", () => {
    const s = findingSheet(
      [{ ...row(), month: "2026-09", monthClosedBy: "Anna Roth", monthClosedAt: "2026-10-02T09:30:00Z" }],
      l,
    );
    const i = s.headers.indexOf("fuelExportColMonth");
    expect(i).toBeGreaterThan(-1);
    expect(s.rows[0][i]).toBe("2026-09");
    expect(s.rows[0][s.headers.indexOf("fuelExportColMonthClosedBy")]).toBe("Anna Roth");
    expect(s.rows[0][s.headers.indexOf("fuelExportColMonthClosedAt")]).toBe("T(2026-10-02T09:30:00Z)");
    expect(s.headers).toHaveLength(s.rows[0].length);
  });

  it("находка открытого месяца: колонки закрытия пустые", () => {
    const s = findingSheet([{ ...row(), month: "2026-10", monthClosedBy: null, monthClosedAt: null }], l);
    expect(s.rows[0][s.headers.indexOf("fuelExportColMonthClosedBy")]).toBe("");
    expect(s.rows[0][s.headers.indexOf("fuelExportColMonthClosedAt")]).toBe("");
  });

  it("находка одного дня показывает дату, а не «01.09 – 01.09»", () => {
    const s = findingSheet([row({ period_from: "2026-09-04", period_to: "2026-09-04" })], l);
    expect(s.rows[0][0]).toBe("D(2026-09-04)");
  });
});

describe("ruleTotalsSheet", () => {
  it("считает находки по правилам: всего, открытых, разобранных, ушедших", () => {
    const s = ruleTotalsSheet(
      [
        finding(),
        finding({ id: "f2", status: "checked" }),
        finding({ id: "f3", resolved_gone: true }),
        finding({ id: "f4", rule: "A10", severity: "info" }),
      ],
      l,
    );
    expect(s.headers).toHaveLength(s.rows[0].length);
    expect(s.rows[0]).toEqual(["auditRuleTwoInRow", "auditSeverityHard", 3, 1, 1, 1]);
    expect(s.rows[1]).toEqual(["auditRuleNoPrice", "auditSeverityInfo", 1, 1, 0, 0]);
  });

  it("находок нет — лист без строк (пустое состояние подставляет маршрут)", () => {
    expect(ruleTotalsSheet([], l).rows).toEqual([]);
  });
});

describe("closedMonthColumns — «кто и когда закрыл» в выгрузке", () => {
  const views = [
    { month: "2026-09", status: "closed", closedBy: "Иванова Анна", closedAt: "2026-10-04T09:00:00Z" },
    { month: "2026-08", status: "reopened", closedBy: "Петров Пётр", closedAt: "2026-09-03T09:00:00Z" },
    { month: "2026-10", status: "running", closedBy: null, closedAt: null },
  ];

  it("только месяцы, закрытые сейчас; открытый снова — без записи", () => {
    const m = closedMonthColumns(views, true);
    expect([...m.keys()]).toEqual(["2026-09"]);
    expect(m.get("2026-09")).toEqual({ by: "Иванова Анна", at: "2026-10-04T09:00:00Z" });
  });

  it("читателю с одним правом «Отчёты» — месяц и дата, имя закрывшего пусто", () => {
    expect(closedMonthColumns(views, false).get("2026-09")).toEqual({ by: null, at: "2026-10-04T09:00:00Z" });
  });
});

describe("выгрузка аудита: граница читателя «Отчёты»", () => {
  const server = readFileSync("src/lib/fuel-audit/audit-export-server.ts", "utf8");
  const route = readFileSync("src/app/api/fuel/audit/export/route.ts", "utf8");

  it("находки отбираются ДО чтения месяцев: чужой месяц загрузчик не читает", () => {
    const keep = server.indexOf("opts.keep");
    const months = server.indexOf("loadMonthViews(");
    expect(keep).toBeGreaterThan(0);
    expect(months).toBeGreaterThan(keep);
    // Месяцы — только у оставшихся находок.
    expect(server).toMatch(/loadMonthViews\(orgId, tz, \[\.\.\.new Set\(monthByFinding\.values\(\)\)\]\)/);
    expect(server).toContain("closedMonthColumns(monthViews, opts.closerNames !== false)");
  });

  it("роут передаёт границу в загрузку и прячет имя закрывшего у сервисного читателя", () => {
    expect(route).toContain('start.reader === "service"');
    expect(route).toMatch(/keep: \(f\) => inScope\(subjects, f\)/);
    expect(route).toContain("closerNames: false");
    // Отбор после загрузки (когда месяцы уже прочитаны по всем находкам фирмы) ушёл.
    expect(route).not.toContain("loaded.findings.filter");
  });
});
