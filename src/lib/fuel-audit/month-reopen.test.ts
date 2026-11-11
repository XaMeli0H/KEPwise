import { describe, expect, it } from "vitest";
import { monthStatus, monthSummary, type HalfState, type MonthInput } from "./month";
import {
  closedMonthsOf, frozenMonths, halvesForPass, halvesOfMonths, monthsOfHalves, passHalves, reopenCalls, reopenReason,
  type ReopenHint, type ReopenView,
} from "./month-reopen";
import type { FuelAuditMonthEvent } from "@/types/database";

let seq = 0;
function ev(month: string, kind: FuelAuditMonthEvent["kind"], at: string): FuelAuditMonthEvent {
  return {
    id: `e${++seq}`, organization_id: "o", month: `${month}-01`, kind, half: null, vehicle_id: null,
    reason_code: "manual", reason: "", details: {}, actor_id: "u", created_at: at,
  };
}
const half = (n: 1 | 2, extra: Partial<HalfState> = {}): HalfState => ({
  half: n, hasInvoice: true, matches: true, netDiff: 0, accepted: false, invoiceDate: null, ...extra,
});
const CLOSED_AT = "2026-10-05T10:00:00Z";
/** Месяц, закрытый 5 октября; `extra` добавляет то, что случилось после. */
function view(month: string, extra: Partial<MonthInput> = {}): ReopenView {
  const input: MonthInput = {
    month, today: "2026-10-12", auditStart: "2026-01", reconcile: true,
    events: [ev(month, "closed", CLOSED_AT)],
    halves: [half(1), half(2)], txCount: 10, findings: [], vehicles: [], ...extra,
  };
  const summary = monthSummary(input);
  return { month, input, summary, status: monthStatus(input, summary) };
}
const finding = (extra: Record<string, unknown> = {}) => ({
  id: `f${++seq}`, rule: "A1", severity: "hard" as const, status: "open" as const, resolved_gone: false,
  status_by: null, status_at: null, first_seen_at: "2026-10-06T00:00:00Z", ...extra,
});
const septemberInvoice: ReopenHint = { code: "new_invoice", docFrom: "2026-09-01", docTo: "2026-09-15", docNo: "RE-4711" };

describe("половины и месяцы", () => {
  it("monthsOfHalves — месяцы половин без повторов", () => {
    expect(monthsOfHalves(["2026-08-H2", "2026-09-H1", "2026-09-H2"])).toEqual(["2026-08", "2026-09"]);
  });
  it("monthsOfHalves — испорченный ключ пропускается, порядок по возрастанию", () => {
    expect(monthsOfHalves(["2026-09-H1", "мусор", "2026-13-H1", "2026-09-H3", "2025-12-H2"])).toEqual(["2025-12", "2026-09"]);
  });
  it("halvesOfMonths — обе половины каждого месяца от начала до текущего", () => {
    expect(halvesOfMonths("2026-09", "2026-10")).toEqual(["2026-09-H1", "2026-09-H2", "2026-10-H1", "2026-10-H2"]);
    expect(halvesOfMonths("2026-12", "2027-01")).toEqual(["2026-12-H1", "2026-12-H2", "2027-01-H1", "2027-01-H2"]);
  });
  it("halvesOfMonths — начало позже текущего месяца или мусор: считать нечего", () => {
    expect(halvesOfMonths("2026-11", "2026-10")).toEqual([]);
    expect(halvesOfMonths("сентябрь", "2026-10")).toEqual([]);
  });
});

describe("closedMonthsOf — закрытые сейчас месяцы по журналу", () => {
  it("последнее из closed/reopened решает", () => {
    const closed = closedMonthsOf([
      ev("2026-08", "closed", "2026-09-05T10:00:00Z"),
      ev("2026-09", "closed", "2026-10-05T10:00:00Z"),
      ev("2026-09", "reopened", "2026-10-06T10:00:00Z"),
      ev("2026-07", "closed", "2026-08-05T10:00:00Z"),
      ev("2026-07", "reopened", "2026-08-06T10:00:00Z"),
      ev("2026-07", "closed", "2026-08-07T10:00:00Z"),
    ]);
    expect([...closed].sort()).toEqual(["2026-07", "2026-08"]);
  });
  it("порядок строк не важен, прочие события не мешают", () => {
    const closed = closedMonthsOf([
      ev("2026-09", "reopened", "2026-10-06T10:00:00Z"),
      ev("2026-09", "closed", "2026-10-05T10:00:00Z"),
      ev("2026-08", "vehicle_excluded", "2026-09-09T10:00:00Z"),
      ev("2026-08", "closed", "2026-09-05T10:00:00Z"),
    ]);
    expect([...closed]).toEqual(["2026-08"]);
  });
  it("журнал пуст — закрытых нет", () => expect(closedMonthsOf([]).size).toBe(0));
});

describe("reopenReason — что открывает закрытый месяц (§ 3.7)", () => {
  it("счёт за этот месяц: код из подсказки и номер документа", () => {
    const v = view("2026-09", { halves: [half(1, { matches: false, netDiff: 12.5 }), half(2)] });
    expect(v.summary.step1).toBe(1);
    expect(reopenReason(v, septemberInvoice)).toEqual({ code: "new_invoice", details: { doc_no: "RE-4711" } });
  });
  it("соседний месяц: чужой счёт причиной не ставится", () => {
    const v = view("2026-08", { halves: [half(1), half(2, { matches: false, netDiff: -3 })] });
    expect(reopenReason(v, septemberInvoice)).toEqual({ code: "invoice_total_changed", details: {} });
  });
  it("шаг 1 без подсказки: счёта нет — общий код (никто ничего не откатывал); счёт не сходится — итог изменился", () => {
    // Так выглядит включение «Сверять счета Hoyer» после закрытия: сверка включена, счёта
    // за половину нет, подсказки нет. Настоящий откат и стёртый итог несут свою подсказку.
    const gone = view("2026-09", { halves: [half(1, { hasInvoice: false, matches: false, netDiff: null }), half(2)] });
    expect(gone.summary.left).toBe(1);
    expect(reopenReason(gone, null)).toEqual({ code: "leftovers", details: { count: 1 } });
    const differs = view("2026-09", { halves: [half(1, { matches: false, netDiff: 7 }), half(2)] });
    expect(reopenReason(differs, null)).toEqual({ code: "invoice_total_changed", details: {} });
    // Чужая подсказка (документ другого месяца) — то же, что её отсутствие.
    const other: ReopenHint = { code: "new_invoice", docFrom: "2026-10-01", docTo: "2026-10-15" };
    expect(reopenReason(gone, other)?.code).toBe("leftovers");
  });
  it("«файл откатили» — только из подсказки; счёта нет и есть причина точнее — называется она", () => {
    const gone = view("2026-09", { halves: [half(1, { hasInvoice: false, matches: false, netDiff: null }), half(2)] });
    expect(reopenReason(gone, { code: "file_rolled_back", docFrom: "2026-09-01", docTo: "2026-09-15" })?.code).toBe("file_rolled_back");
    const withHard = view("2026-09", {
      halves: [half(1, { hasInvoice: false, matches: false, netDiff: null }), half(2)], findings: [finding()],
    });
    expect(reopenReason(withHard, null)).toEqual({ code: "new_hard_findings", details: { count: 1 } });
    const withOdo = view("2026-09", {
      halves: [half(1, { hasInvoice: false, matches: false, netDiff: null }), half(2)],
      vehicles: [{ id: "v1", lastOdometerAt: null, hasTwoPoints: true }],
    });
    expect(reopenReason(withOdo, null)?.code).toBe("odometer_missing");
  });
  it("половина без счёта, закрытая действующим «счёта не будет», причиной не становится", () => {
    const accepted = { ...ev("2026-09", "half_accepted", "2026-10-04T10:00:00Z"), half: 1 as const, details: { no_invoice: true } };
    const v = view("2026-09", {
      events: [accepted, ev("2026-09", "closed", CLOSED_AT)],
      halves: [half(1, { hasInvoice: false, matches: false, netDiff: null }), half(2, { matches: false, netDiff: 3 })],
    });
    expect(v.summary.step1).toBe(1);
    expect(reopenReason(v, null)?.code).toBe("invoice_total_changed");
  });
  it("откат файла и выписка — свои коды; без номера документа details пусты", () => {
    const v = view("2026-09", { halves: [half(1, { hasInvoice: false, matches: false, netDiff: null }), half(2)] });
    expect(reopenReason(v, { code: "file_rolled_back", docFrom: "2026-09-01", docTo: "2026-09-15", docNo: "RE-1" }))
      .toEqual({ code: "file_rolled_back", details: { doc_no: "RE-1" } });
    expect(reopenReason(v, { code: "new_statement", docFrom: "2026-09-10", docTo: "2026-10-03" }))
      .toEqual({ code: "new_statement", details: {} });
  });
  it("период документа касается месяца одним днём — это его документ", () => {
    const v = view("2026-09", { halves: [half(1), half(2, { matches: false, netDiff: 1 })] });
    expect(reopenReason(v, { code: "new_statement", docFrom: "2026-09-30", docTo: "2026-10-15" })?.code).toBe("new_statement");
    expect(reopenReason(v, { code: "new_statement", docFrom: "2026-10-01", docTo: "2026-10-15" })?.code).toBe("invoice_total_changed");
    expect(reopenReason(v, { code: "new_statement", docFrom: "нет", docTo: "2026-10-15" })?.code).toBe("invoice_total_changed");
  });
  it("только мягкие находки после закрытия — месяц не открывается", () => {
    const v = view("2026-09", { findings: [finding({ severity: "soft" }), finding({ severity: "soft" })] });
    expect(v.summary.lateSoft).toBe(2);
    expect(v.summary.left).toBe(0);
    expect(reopenReason(v, septemberInvoice)).toBeNull();
  });
  it("новые жёсткие находки — с числом", () => {
    const v = view("2026-09", { findings: [finding(), finding({ rule: "A4" })] });
    expect(v.summary.step4).toBe(2);
    expect(reopenReason(v, null)).toEqual({ code: "new_hard_findings", details: { count: 2 } });
  });
  it("непривязанная заправка (шаг 2) считается вместе с находками", () => {
    const v = view("2026-09", { findings: [finding({ rule: "A9" }), finding()] });
    expect(reopenReason(v, null)).toEqual({ code: "new_hard_findings", details: { count: 2 } });
  });
  it("находки блокируют, шаг 1 чист — подсказка документа причиной не становится", () => {
    const v = view("2026-09", { findings: [finding()] });
    expect(reopenReason(v, septemberInvoice)).toEqual({ code: "new_hard_findings", details: { count: 1 } });
  });
  it("остались только мягкие (вернул человек, а его запись в журнал не прошла) — общий код leftovers, не «критичные»", () => {
    const returned = finding({ severity: "soft", status_by: "u1", status_at: "2026-10-06T09:00:00Z" });
    const v = view("2026-09", { findings: [returned] });
    expect(v.summary.left).toBe(1);
    expect(v.status).toBe("reopened");
    expect(reopenReason(v, null)).toEqual({ code: "leftovers", details: { count: 1 } });
  });
  it("жёсткая и мягкая вместе — new_hard_findings с числом одних жёстких", () => {
    const returned = finding({ severity: "soft", status_by: "u1", status_at: "2026-10-06T09:00:00Z" });
    const v = view("2026-09", { findings: [returned, finding()] });
    expect(v.summary.left).toBe(2);
    expect(reopenReason(v, null)).toEqual({ code: "new_hard_findings", details: { count: 1 } });
  });
  it("только поздние мягкие (left = 0) — статус «закрыт», писать нечего", () => {
    const v = view("2026-09", { findings: [finding({ severity: "soft" })] });
    expect([v.summary.left, v.summary.lateSoft, v.status]).toEqual([0, 1, "closed"]);
    expect(reopenReason(v, null)).toBeNull();
  });
  it("правило закрыто наглухо: статус «открыт снова» при последнем closed всегда даёт причину", () => {
    const returned = finding({ severity: "soft", status_by: "u1", status_at: "2026-10-06T09:00:00Z" });
    const cases = [
      view("2026-09", { findings: [returned] }),
      view("2026-09", { findings: [finding()] }),
      view("2026-09", { findings: [finding({ rule: "A9" })] }),
      view("2026-09", { vehicles: [{ id: "v1", lastOdometerAt: null, hasTwoPoints: true }] }),
      view("2026-09", { halves: [half(1, { hasInvoice: false, matches: false, netDiff: null }), half(2)] }),
    ];
    for (const v of cases) {
      expect(v.status).toBe("reopened");
      expect(reopenReason(v, null)).not.toBeNull();
    }
  });
  it("мягкая в счёт не идёт: число в причине — только привязка и жёсткие", () => {
    const returned = finding({ severity: "soft", status_by: "u1", status_at: "2026-10-06T09:00:00Z" });
    const v = view("2026-09", { findings: [returned, finding(), finding({ rule: "A9" })] });
    expect(reopenReason(v, null)).toEqual({ code: "new_hard_findings", details: { count: 2 } });
  });
  it("мягкая возвращена человеком и пропало показание — причина в пробеге", () => {
    const returned = finding({ severity: "soft", status_by: "u1", status_at: "2026-10-06T09:00:00Z" });
    const v = view("2026-09", { findings: [returned], vehicles: [{ id: "v1", lastOdometerAt: null, hasTwoPoints: true }] });
    expect(reopenReason(v, null)?.code).toBe("odometer_missing");
  });
  it("пропало показание пробега", () => {
    const v = view("2026-09", { vehicles: [{ id: "v1", lastOdometerAt: "2026-09-10T08:00", hasTwoPoints: true }] });
    expect(v.summary.step3).toBe(1);
    expect(reopenReason(v, null)).toEqual({ code: "odometer_missing", details: {} });
  });
  it("порядок причин: счёт, затем находки, затем пробег", () => {
    const v = view("2026-09", {
      halves: [half(1, { matches: false, netDiff: 5 }), half(2)],
      findings: [finding()],
      vehicles: [{ id: "v1", lastOdometerAt: null, hasTwoPoints: false }],
    });
    expect(reopenReason(v, null)?.code).toBe("invoice_total_changed");
  });
  it("закрыт и хвостов нет — null", () => {
    const v = view("2026-09");
    expect(v.status).toBe("closed");
    expect(reopenReason(v, septemberInvoice)).toBeNull();
  });
  it("уже открыт снова — второе событие не пишем", () => {
    const v = view("2026-09", {
      events: [ev("2026-09", "closed", CLOSED_AT), ev("2026-09", "reopened", "2026-10-06T10:00:00Z")],
      findings: [finding()],
    });
    expect(v.status).toBe("reopened");
    expect(reopenReason(v, null)).toBeNull();
  });
  it("после повторного закрытия снова открывается", () => {
    const v = view("2026-09", {
      events: [
        ev("2026-09", "closed", CLOSED_AT), ev("2026-09", "reopened", "2026-10-06T10:00:00Z"),
        ev("2026-09", "closed", "2026-10-07T10:00:00Z"),
      ],
      findings: [finding()],
    });
    expect(reopenReason(v, null)?.code).toBe("new_hard_findings");
  });
  it("месяц не закрывали — null, сколько бы ни осталось", () => {
    const v = view("2026-09", { events: [], findings: [finding()] });
    expect(v.status).toBe("in_work");
    expect(reopenReason(v, septemberInvoice)).toBeNull();
  });
});

describe("frozenMonths — закрытый месяц после смены порогов (решение 11)", () => {
  const SETTINGS_AT = "2026-10-08T12:00:00Z";
  it("закрыт до смены порогов — заморожен", () => {
    expect([...frozenMonths([ev("2026-09", "closed", CLOSED_AT)], SETTINGS_AT)]).toEqual(["2026-09"]);
  });
  it("закрыт после смены порогов — проверен уже по новым, не заморожен", () => {
    expect(frozenMonths([ev("2026-09", "closed", "2026-10-09T10:00:00Z")], SETTINGS_AT).size).toBe(0);
  });
  it("закрыт повторно после смены порогов — решает последнее закрытие", () => {
    const events = [
      ev("2026-09", "closed", CLOSED_AT), ev("2026-09", "reopened", "2026-10-06T10:00:00Z"),
      ev("2026-09", "closed", "2026-10-09T10:00:00Z"),
    ];
    expect(frozenMonths(events, SETTINGS_AT).size).toBe(0);
  });
  it("итог собран позже закрытия — месяц остаётся замороженным", () => {
    const collected = { ...ev("2026-11", "closed", "2026-11-09T10:00:00Z"), collected: true };
    const events = [ev("2026-11", "closed", "2026-11-02T10:00:00Z"), collected];
    expect([...frozenMonths(events, "2026-11-05T00:00:00Z")]).toEqual(["2026-11"]);
    // то же событие без отметки — это новое закрытие после смены порогов
    expect(frozenMonths([events[0], { ...collected, collected: null }], "2026-11-05T00:00:00Z").size).toBe(0);
  });
  it("открыт снова после закрытия — не заморожен", () => {
    const events = [ev("2026-09", "closed", CLOSED_AT), ev("2026-09", "reopened", "2026-10-06T10:00:00Z")];
    expect(frozenMonths(events, SETTINGS_AT).size).toBe(0);
    expect(frozenMonths(events, "2026-10-07T00:00:00Z").size).toBe(0);
  });
  it("строки настроек нет или время испорчено — никто не заморожен", () => {
    expect(frozenMonths([ev("2026-09", "closed", CLOSED_AT)], null).size).toBe(0);
    expect(frozenMonths([ev("2026-09", "closed", CLOSED_AT)], "когда-то").size).toBe(0);
  });
  it("каждый месяц судится по своему закрытию; запись времени с другим поясом сравнивается моментом", () => {
    const events = [
      ev("2026-08", "closed", "2026-09-05T10:00:00+00:00"),
      ev("2026-09", "closed", "2026-10-08T13:30:00+02:00"), // 11:30Z — до смены порогов
      ev("2026-07", "closed", "2026-10-08T14:30:00+02:00"), // 12:30Z — после
    ];
    expect([...frozenMonths(events, SETTINGS_AT)].sort()).toEqual(["2026-08", "2026-09"]);
  });
});

describe("halvesForPass — что проход считает при замороженных месяцах", () => {
  const halves = ["2026-08-H2", "2026-09-H1", "2026-09-H2", "2026-10-H1"];
  const frozen = new Set(["2026-08", "2026-09"]);
  it("рядовой проход: половины замороженных месяцев уходят", () => {
    expect(halvesForPass(halves, frozen, null)).toEqual(["2026-10-H1"]);
  });
  it("документ размораживает только свой месяц: соседняя половина августа остаётся закрытой", () => {
    expect(halvesForPass(halves, frozen, septemberInvoice)).toEqual(["2026-09-H1", "2026-09-H2", "2026-10-H1"]);
  });
  it("документ через границу месяцев размораживает оба", () => {
    const hint: ReopenHint = { code: "new_statement", docFrom: "2026-08-20", docTo: "2026-09-05" };
    expect(halvesForPass(halves, frozen, hint)).toEqual(halves);
  });
  it("документ другого месяца или с испорченным периодом никого не размораживает", () => {
    expect(halvesForPass(halves, frozen, { code: "new_invoice", docFrom: "2026-10-01", docTo: "2026-10-15" })).toEqual(["2026-10-H1"]);
    expect(halvesForPass(halves, frozen, { code: "new_invoice", docFrom: "", docTo: "" })).toEqual(["2026-10-H1"]);
  });
  it("замороженных нет — список прежний", () => {
    expect(halvesForPass(halves, new Set(), null)).toEqual(halves);
  });
});

describe("passHalves — что проход считает и что проверяет на «открыть снова»", () => {
  const halves = ["2026-08-H2", "2026-09-H1", "2026-09-H2", "2026-10-H1"];
  const frozen = new Set(["2026-08", "2026-09"]);
  it("замороженные месяцы не считаются, но проверяются", () => {
    expect(passHalves(halves, frozen, null, false)).toEqual({ compute: ["2026-10-H1"], check: halves });
  });
  it("всё заморожено — считать нечего, проверка остаётся", () => {
    expect(passHalves(["2026-09-H1"], frozen, null, false)).toEqual({ compute: [], check: ["2026-09-H1"] });
  });
  it("документ размораживает свой месяц; проверяются все запрошенные", () => {
    expect(passHalves(halves, frozen, septemberInvoice, false))
      .toEqual({ compute: ["2026-09-H1", "2026-09-H2", "2026-10-H1"], check: halves });
  });
  it("skipClosed: закрытые месяцы не считаются и не проверяются — смена порогов их не открывает", () => {
    expect(passHalves(halves, frozen, null, true)).toEqual({ compute: ["2026-10-H1"], check: [] });
  });
});

describe("reopenCalls — каким месяцам писать «открыт снова»", () => {
  it("по вызову на месяц с причиной; чистые и уже открытые пропускаются", () => {
    const views = [
      view("2026-07"),
      view("2026-08", { findings: [finding(), finding()] }),
      view("2026-09", { halves: [half(1, { matches: false, netDiff: 4 }), half(2)] }),
      view("2026-06", {
        events: [ev("2026-06", "closed", CLOSED_AT), ev("2026-06", "reopened", "2026-10-06T10:00:00Z")],
        findings: [finding()],
      }),
    ];
    expect(reopenCalls(views, septemberInvoice)).toEqual([
      { month: "2026-08", p_month: "2026-08-01", p_code: "new_hard_findings", p_details: { count: 2 } },
      { month: "2026-09", p_month: "2026-09-01", p_code: "new_invoice", p_details: { doc_no: "RE-4711" } },
    ]);
  });
  it("нет месяцев — нет вызовов", () => expect(reopenCalls([], null)).toEqual([]));
});
