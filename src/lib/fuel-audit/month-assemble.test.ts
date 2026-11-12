import { describe, expect, it } from "vitest";
import {
  buildMonthInputs, instantToLocal, startMonthFrom,
  type MonthFindingRow, type MonthInvoiceRow, type MonthOdoRow, type MonthTxRow, type RawMonthData,
} from "./month-assemble";
import { monthStatus, monthSummary, objectionDeadline } from "./month";
import type { FuelAuditMonthEvent } from "@/types/database";

const HEAD = "org-head";
const DEPOT = "org-depot";
const TZ = "Europe/Berlin";

let seq = 0;
function tx(occurredLocal: string, extra: Partial<MonthTxRow> = {}): MonthTxRow {
  return {
    id: `t${++seq}`, occurred_local: occurredLocal, vehicle_id: "v1", resolution: "resolved",
    liters: 50, product: "diesel", pump_amount_gross: 90, net_amount: 70, price_id: "p1", station_id: "s1",
    voided_at: null, doc_statement_id: null, doc_net_amount: null, doc_gross_amount: null, ...extra,
  };
}
function finding(extra: Partial<MonthFindingRow> = {}): MonthFindingRow {
  return {
    id: `f${++seq}`, rule: "A1", severity: "hard", status: "open", resolved_gone: false, status_by: null,
    status_at: null, first_seen_at: "2026-09-20T10:00:00Z", subject_kind: "vehicle_period", transaction_id: null,
    period_from: "2026-09-16", details: {}, ...extra,
  };
}
function invoice(from: string, to: string, net: number, extra: Partial<MonthInvoiceRow> = {}): MonthInvoiceRow {
  return { id: `i${++seq}`, period_from: from, period_to: to, net_total: net, gross_total: null, source: "invoice_pdf", statement_id: null, ...extra };
}
function odo(vehicleId: string, lastAt: string, firstAt = lastAt, points = firstAt === lastAt ? 1 : 2): MonthOdoRow {
  return { vehicle_id: vehicleId, last_at: lastAt, first_at: firstAt, points };
}
function ev(kind: FuelAuditMonthEvent["kind"], at: string, extra: Partial<FuelAuditMonthEvent> = {}): FuelAuditMonthEvent {
  return {
    id: `e${++seq}`, organization_id: HEAD, month: "2026-09-01", kind, half: null, vehicle_id: null,
    reason_code: "manual", reason: "", details: {}, actor_id: "u", created_at: at, ...extra,
  };
}
function raw(extra: Partial<RawMonthData> = {}): RawMonthData {
  return {
    months: ["2026-09"], today: "2026-10-12", tz: TZ, auditStart: "2026-09", reconcile: true,
    txs: [], findings: [], invoices: [], invoiceParts: [], invoiceDocs: [], events: [], odometer: [], ...extra,
  };
}
const one = (data: RawMonthData) => buildMonthInputs(data)[0];

describe("instantToLocal — момент базы в местное время фирмы", () => {
  it("22:30 UTC 30 сентября в Берлине — уже 1 октября", () => {
    expect(instantToLocal("2026-09-30T22:30:00Z", TZ)).toBe("2026-10-01T00:30");
  });
  it("зимой смещение час, а не два", () => {
    expect(instantToLocal("2026-12-31T22:30:00+00:00", TZ)).toBe("2026-12-31T23:30");
  });
  it("мусор вместо момента — null, а не исключение", () => {
    expect(instantToLocal("нет", TZ)).toBeNull();
  });
});

describe("buildMonthInputs — раскладка строк по месяцам", () => {
  it("заправка 30.09 23:50 по местному времени относится к сентябрю", () => {
    const [sep, oct] = buildMonthInputs(raw({ months: ["2026-09", "2026-10"], txs: [tx("2026-09-30T23:50")] }));
    expect(sep.month).toBe("2026-09");
    expect(sep.txCount).toBe(1);
    expect(oct.txCount).toBe(0);
    expect(oct.vehicles).toEqual([]);
  });

  it("месяцы отдаются в порядке запроса, без повторов и мусора", () => {
    const out = buildMonthInputs(raw({ months: ["2026-10", "2026-09", "2026-10", "нет"] }));
    expect(out.map((m) => m.month)).toEqual(["2026-10", "2026-09"]);
  });

  it("аннулированная заправка не входит ни в счёт строк, ни в машины, ни в сверку", () => {
    const m = one(raw({
      txs: [tx("2026-09-03T08:00", { vehicle_id: "v9", voided_at: "2026-09-04T10:00:00Z" })],
      invoices: [invoice("2026-09-01", "2026-09-15", 0)],
    }));
    expect(m.txCount).toBe(0);
    expect(m.vehicles).toEqual([]);
    expect(m.halves[0]).toMatchObject({ hasInvoice: true, netDiff: 0 });
  });

  it("заправка без машины в «машины месяца» не попадает", () => {
    const m = one(raw({ txs: [tx("2026-09-03T08:00", { vehicle_id: null, resolution: "no_card" })] }));
    expect(m.txCount).toBe(1);
    expect(m.vehicles).toEqual([]);
  });

  it("машина депо (другая организация, не головная) с заправкой в месяце есть в списке", () => {
    // Заправки лежат в голове, машина и её журнал пробега — в депо: сборка по организации
    // ничего не отсеивает, границу компании держит загрузчик.
    const m = one(raw({
      txs: [tx("2026-09-10T08:00", { vehicle_id: "v-depot" }), tx("2026-09-11T08:00", { vehicle_id: "v-head" })],
      odometer: [odo("v-depot", "2026-09-28T09:00:00Z", "2026-08-28T09:00:00Z"), odo("v-head", "2026-09-29T09:00:00Z")],
    }));
    expect(HEAD).not.toBe(DEPOT);
    expect(m.vehicles).toEqual([
      { id: "v-depot", lastOdometerAt: "2026-09-28T11:00", hasTwoPoints: true },
      { id: "v-head", lastOdometerAt: "2026-09-29T11:00", hasTwoPoints: false },
    ]);
    // И у депо, и у головы пробег свежий — шаг 3 пуст.
    expect(monthSummary(m).step3).toBe(0);
  });

  it("показание 30.09 22:30 UTC — местное 1 октября, а не «Z»-момент", () => {
    const m = one(raw({ txs: [tx("2026-09-10T08:00")], odometer: [odo("v1", "2026-09-30T22:30:00Z")] }));
    expect(m.vehicles[0].lastOdometerAt).toBe("2026-10-01T00:30");
  });

  it("машина с привязкой, но без решённой привязки (no_holder) — не машина месяца, как у правила A9", () => {
    const m = one(raw({
      txs: [tx("2026-09-10T08:00", { vehicle_id: "v-stale", resolution: "no_holder" }), tx("2026-09-11T08:00", { vehicle_id: "v-manual", resolution: "override" })],
    }));
    expect(m.vehicles.map((v) => v.id)).toEqual(["v-manual"]);
  });

  it("расход месяца посчитать можно: два показания, первое — в месяце", () => {
    const m = one(raw({ txs: [tx("2026-09-10T08:00")], odometer: [odo("v1", "2026-10-11T09:00:00Z", "2026-09-05T09:00:00Z")] }));
    expect(m.vehicles[0]).toEqual({ id: "v1", lastOdometerAt: "2026-10-11T11:00", hasTwoPoints: true });
    expect(monthSummary(m).noConsumption).toBe(0);
  });

  it("два показания, оба после конца месяца — расхода месяца нет", () => {
    const m = one(raw({ txs: [tx("2026-09-10T08:00")], odometer: [odo("v1", "2026-10-11T09:00:00Z", "2026-10-02T09:00:00Z")] }));
    expect(m.vehicles[0]).toEqual({ id: "v1", lastOdometerAt: "2026-10-11T11:00", hasTwoPoints: false });
    // Пробег при этом свежий: шаг 3 пуст, а расход не посчитан.
    expect(monthSummary(m)).toMatchObject({ step3: 0, noConsumption: 1 });
  });

  it("граница — местная полночь: первое показание 30.09 22:30 UTC в Берлине уже октябрь", () => {
    const sep = one(raw({ txs: [tx("2026-09-10T08:00")], odometer: [odo("v1", "2026-10-11T09:00:00Z", "2026-09-30T22:30:00Z")] }));
    expect(sep.vehicles[0].hasTwoPoints).toBe(false);
    const edge = one(raw({ txs: [tx("2026-09-10T08:00")], odometer: [odo("v1", "2026-10-11T09:00:00Z", "2026-09-30T21:59:00Z")] }));
    expect(edge.vehicles[0].hasTwoPoints).toBe(true);
  });

  it("одно показание — расхода нет, даже если оно в месяце", () => {
    const m = one(raw({ txs: [tx("2026-09-10T08:00")], odometer: [odo("v1", "2026-09-20T09:00:00Z")] }));
    expect(m.vehicles[0].hasTwoPoints).toBe(false);
  });

  it("один и тот же хвост даёт разный ответ разным месяцам", () => {
    const [sep, oct] = buildMonthInputs(raw({
      months: ["2026-09", "2026-10"],
      txs: [tx("2026-09-10T08:00"), tx("2026-10-05T08:00")],
      odometer: [odo("v1", "2026-10-11T09:00:00Z", "2026-10-02T09:00:00Z")],
    }));
    expect(sep.vehicles[0].hasTwoPoints).toBe(false);
    expect(oct.vehicles[0].hasTwoPoints).toBe(true);
  });

  it("AdBlue вне аудита (12.11): машина только с AdBlue показаний не просит; с дизелем и AdBlue — как раньше", () => {
    const m = one(raw({
      txs: [
        tx("2026-09-10T08:00", { vehicle_id: "v-adblue", product: "adblue", liters: 10 }),
        tx("2026-09-11T08:00", { vehicle_id: "v-adblue", product: "adblue", liters: 8, resolution: "override" }),
        tx("2026-09-12T08:00", { vehicle_id: "v-mixed" }),
        tx("2026-09-12T08:05", { vehicle_id: "v-mixed", product: "adblue", liters: 10 }),
        tx("2026-09-13T08:00", { vehicle_id: "v-other", product: "other", liters: 10 }),
      ],
    }));
    expect(m.vehicles.map((v) => v.id)).toEqual(["v-mixed", "v-other"]);
    expect(monthSummary(m)).toMatchObject({ step3: 2, noConsumption: 2 });
    // Те же данные без строк AdBlue дают ту же машину с дизелем — она не изменилась.
    const plain = one(raw({ txs: [tx("2026-09-12T08:00", { vehicle_id: "v-mixed" })] }));
    expect(m.vehicles.find((v) => v.id === "v-mixed")).toEqual(plain.vehicles[0]);
  });

  it("машина без единого показания: пробега нет, расход не посчитать", () => {
    const m = one(raw({ txs: [tx("2026-09-10T08:00")] }));
    expect(m.vehicles).toEqual([{ id: "v1", lastOdometerAt: null, hasTwoPoints: false }]);
    expect(monthSummary(m)).toMatchObject({ step3: 1, noConsumption: 1 });
  });
});

describe("buildMonthInputs — находки месяца", () => {
  it("находка настройки «не указан бак» не относится ни к одному месяцу", () => {
    const [sep, oct] = buildMonthInputs(raw({
      months: ["2026-09", "2026-10"],
      findings: [finding({ rule: "A2", severity: "info", period_from: "2026-09-16", details: { reason: "no_tank" } })],
    }));
    expect(sep.findings).toEqual([]);
    expect(oct.findings).toEqual([]);
  });

  it("находка по заправке — по месяцу заправки, а не по своей половине", () => {
    const t = tx("2026-09-30T23:50");
    const m = buildMonthInputs(raw({
      months: ["2026-09", "2026-10"], txs: [t],
      findings: [finding({ subject_kind: "transaction", transaction_id: t.id, period_from: "2026-10-01" })],
    }));
    expect(m[0].findings).toHaveLength(1);
    expect(m[1].findings).toHaveLength(0);
  });

  it("находка по аннулированной заправке остаётся в своём месяце", () => {
    const t = tx("2026-09-05T10:00", { voided_at: "2026-09-06T10:00:00Z" });
    const m = one(raw({ txs: [t], findings: [finding({ subject_kind: "transaction", transaction_id: t.id, resolved_gone: true })] }));
    expect(m.findings).toHaveLength(1);
  });

  it("находка по заправке, которой больше нет: месяц — по period_from; без периода — ни к какому", () => {
    // То же правило, что у решения по находке (`setFindingStatus`): иначе её можно было бы
    // решить, а в счётчике месяца её не было бы.
    const kept = one(raw({ findings: [finding({ subject_kind: "transaction", transaction_id: null })] }));
    expect(kept.findings).toHaveLength(1);
    const lost = one(raw({ findings: [finding({ subject_kind: "transaction", transaction_id: null, period_from: null })] }));
    expect(lost.findings).toEqual([]);
  });

  it("ушедшие и справочные находки месяца остаются во входе; наружу — только поля контракта", () => {
    const m = one(raw({
      findings: [
        finding({ id: "gone", resolved_gone: true }),
        finding({ id: "info", severity: "info", rule: "A10" }),
        finding({ id: "oct", period_from: "2026-10-01" }),
      ],
    }));
    expect(m.findings.map((f) => f.id)).toEqual(["gone", "info"]);
    expect(Object.keys(m.findings[0]).sort()).toEqual(
      ["first_seen_at", "id", "resolved_gone", "rule", "severity", "status", "status_at", "status_by"],
    );
  });
});

describe("buildMonthInputs — половины и счета", () => {
  it("счёт сходится со строками половины; второй половины без счёта нет", () => {
    const m = one(raw({
      txs: [tx("2026-09-15T23:59", { net_amount: 70 }), tx("2026-09-16T00:00", { net_amount: 30 })],
      invoices: [invoice("2026-09-01", "2026-09-15", 70)],
    }));
    expect(m.halves[0]).toEqual({ half: 1, hasInvoice: true, matches: true, netDiff: 0, accepted: false, invoiceDate: null });
    expect(m.halves[1]).toEqual({ half: 2, hasInvoice: false, matches: false, netDiff: null, accepted: false, invoiceDate: null });
    expect(monthSummary(m)).toMatchObject({ step1: 1, waitingInvoice: true });
  });

  it("расхождение считается «наши строки − счёт», в центах", () => {
    const m = one(raw({ txs: [tx("2026-09-02T08:00", { net_amount: 70.1 })], invoices: [invoice("2026-09-01", "2026-09-15", 60)] }));
    expect(m.halves[0]).toMatchObject({ hasInvoice: true, matches: false, netDiff: 10.1 });
  });

  it("заправка задним числом, подтверждённая счётом за 16–30, считается во второй половине", () => {
    // 14.09 по дате — первая половина, но Hoyer выставил её в счёте за вторую (документ st2).
    const m = one(raw({
      txs: [
        tx("2026-09-02T08:00", { net_amount: 70, doc_statement_id: "st1", doc_net_amount: 70 }),
        tx("2026-09-14T08:00", { net_amount: 20, doc_statement_id: "st2", doc_net_amount: 20 }),
        tx("2026-09-20T08:00", { net_amount: 30, doc_statement_id: "st2", doc_net_amount: 30 }),
      ],
      invoices: [
        { ...invoice("2026-09-01", "2026-09-15", 70), statement_id: "st1" },
        { ...invoice("2026-09-16", "2026-09-30", 50), statement_id: "st2" },
      ],
      invoiceDocs: [
        { id: "st1", invoice_date: "2026-09-18", period_from: "2026-09-01", period_to: "2026-09-15" },
        { id: "st2", invoice_date: "2026-10-03", period_from: "2026-09-16", period_to: "2026-09-30" },
      ],
    }));
    expect(m.halves[0]).toMatchObject({ hasInvoice: true, matches: true, netDiff: 0 });
    expect(m.halves[1]).toMatchObject({ hasInvoice: true, matches: true, netDiff: 0 });
  });

  it("счёт чужого месяца половине не засчитывается", () => {
    const m = one(raw({ invoices: [invoice("2026-08-16", "2026-08-31", 10)] }));
    expect(m.halves.map((h) => h.hasInvoice)).toEqual([false, false]);
  });

  it("дата счёта — самая поздняя из документов половины; у ручного итога даты нет", () => {
    const pdf = invoice("2026-09-01", "2026-09-15", 0, { statement_id: "st2" });
    const manual = invoice("2026-09-16", "2026-09-30", 0, { source: "manual", statement_id: "st3" });
    const m = one(raw({
      invoices: [pdf, manual],
      invoiceParts: [{ invoice_id: pdf.id, statement_id: "st1" }, { invoice_id: pdf.id, statement_id: "st2" }],
      invoiceDocs: [
        { id: "st1", invoice_date: "2026-09-18", period_from: "2026-09-01", period_to: "2026-09-15" },
        { id: "st2", invoice_date: "2026-09-21", period_from: "2026-09-01", period_to: "2026-09-15" },
        { id: "st3", invoice_date: "2026-10-05", period_from: "2026-09-16", period_to: "2026-09-30" },
      ],
    }));
    expect(m.halves[0].invoiceDate).toBe("2026-09-21");
    expect(m.halves[1]).toMatchObject({ hasInvoice: true, invoiceDate: null });
    expect(objectionDeadline(m.halves)).toBe("2026-10-21");
  });

  it("счёт, загруженный до слагаемых: дата берётся по его собственному документу", () => {
    const pdf = invoice("2026-09-01", "2026-09-15", 0, { statement_id: "st1" });
    const m = one(raw({ invoices: [pdf], invoiceDocs: [{ id: "st1", invoice_date: "2026-09-18", period_from: "2026-09-01", period_to: "2026-09-15" }] }));
    expect(m.halves[0].invoiceDate).toBe("2026-09-18");
  });

  it("принятие половины — по журналу своего месяца", () => {
    const m = buildMonthInputs(raw({
      months: ["2026-09", "2026-10"],
      events: [
        ev("half_accepted", "2026-10-02T10:00:00Z", { half: 2, reason: "счёта не будет", details: { no_invoice: true } }),
        ev("half_accepted", "2026-10-03T10:00:00Z", { half: 1, reason: "x", month: "2026-10-01" }),
        ev("half_unaccepted", "2026-10-04T10:00:00Z", { half: 1, month: "2026-10-01" }),
      ],
    }));
    expect(m[0].halves.map((h) => h.accepted)).toEqual([false, true]);
    expect(m[0].events).toHaveLength(1);
    expect(m[1].halves.map((h) => h.accepted)).toEqual([false, false]);
    expect(m[1].events).toHaveLength(2);
  });
});

describe("buildMonthInputs — начало аудита и «счета не сверяем»", () => {
  it("настройки уходят во вход как есть", () => {
    const m = one(raw({ auditStart: "2026-10", reconcile: false }));
    expect(m).toMatchObject({ auditStart: "2026-10", reconcile: false, today: "2026-10-12" });
    expect(monthStatus(m, monthSummary(m))).toBe("before_start");
  });

  it("фирма без настройки и без единой заправки: месяц не «до начала аудита», а «нет заправок»", () => {
    const m = one(raw({ auditStart: null }));
    expect(m.auditStart).toBe("2026-09");
    expect(monthStatus(m, monthSummary(m))).toBe("empty");
  });
});

describe("startMonthFrom — месяц начала аудита", () => {
  it("настройка фирмы важнее первой заправки; дата обрезается до месяца", () => {
    expect(startMonthFrom({ audit_start_month: "2026-09-01" }, { occurred_local: "2026-03-14T08:10" })).toBe("2026-09");
    expect(startMonthFrom({ audit_start_month: " 2026-09-01 " }, null)).toBe("2026-09");
  });
  it("настройки нет или она испорчена — месяц первой заправки", () => {
    expect(startMonthFrom(null, { occurred_local: "2026-03-14T08:10" })).toBe("2026-03");
    expect(startMonthFrom({ audit_start_month: null }, { occurred_local: "2026-03-14T08:10" })).toBe("2026-03");
    expect(startMonthFrom({ audit_start_month: "2026-13-01" }, { occurred_local: "2026-03-14T08:10" })).toBe("2026-03");
    expect(startMonthFrom({ audit_start_month: 202609 }, { occurred_local: "2026-03-14T08:10" })).toBe("2026-03");
  });
  it("ни настройки, ни заправок — null", () => {
    expect(startMonthFrom(null, null)).toBeNull();
    expect(startMonthFrom({}, {})).toBeNull();
  });
});

describe("находка удалённой заправки", () => {
  it("остаётся в своём месяце и в счётчике: месяц берётся из period_from", () => {
    const data: RawMonthData = {
      months: ["2026-09"], today: "2026-10-12", tz: TZ, auditStart: "2026-09", reconcile: false,
      txs: [tx("2026-09-10T08:00")],
      // Заправку откатили вместе с файлом: FK погасил transaction_id, period_from остался.
      findings: [finding({ subject_kind: "transaction", transaction_id: null, period_from: "2026-09-20" })],
      invoices: [], invoiceParts: [], invoiceDocs: [], events: [], odometer: [],
    };
    const [input] = buildMonthInputs(data);
    expect(input.findings).toHaveLength(1);
    expect(monthSummary(input).step4).toBe(1);
  });
});
