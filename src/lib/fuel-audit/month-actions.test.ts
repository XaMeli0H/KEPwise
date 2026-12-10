import { describe, expect, it } from "vitest";
import {
  EXCLUDE_MAX, REASON_MAX, cleanReason, closeDetails, closeEventDetails, closeRefusal, collectRefusal, halfSnapshot, isVerdict, isVerdictReturn,
  bindingGate, fillCardLocked, fillGate, invoiceHalfMonth, markGate, monthClosedNow, monthDate, monthGate, monthHalfKeys, monthWorkable, odometerGate, odometerRecomputeRange,
  odometerVoidRanges,
  parseMonthKey, sameAcceptance, verdictRefusal, verdictReturnReopens,
  type ActionMonthView,
} from "./month-actions";
import { monthStatus, monthSummary, type HalfState, type MonthInput } from "./month";
import type { FuelAuditMonthEvent } from "@/types/database";
import { SUMMARY_VERSION, type MonthSummarySnapshot } from "./month-summary";

let seq = 0;
function ev(kind: FuelAuditMonthEvent["kind"], extra: Partial<FuelAuditMonthEvent> = {}): FuelAuditMonthEvent {
  seq++;
  return {
    id: `e${seq}`, organization_id: "head", month: "2026-09-01", kind, half: null, vehicle_id: null,
    reason_code: "manual", reason: "", details: {}, actor_id: "u1",
    created_at: new Date(Date.UTC(2026, 9, 5, 10, 0, seq)).toISOString(), ...extra,
  };
}

const half = (n: 1 | 2, extra: Partial<HalfState> = {}): HalfState =>
  ({ half: n, hasInvoice: true, matches: true, netDiff: 0, accepted: false, invoiceDate: "2026-10-02", ...extra });

function view(extra: Partial<MonthInput> = {}): ActionMonthView {
  const input: MonthInput = {
    month: "2026-09", today: "2026-10-12", auditStart: "2026-09", reconcile: true,
    events: [], halves: [half(1), half(2)], txCount: 10, findings: [],
    vehicles: [{ id: "v1", lastOdometerAt: "2026-09-29T08:00", hasTwoPoints: true }],
    ...extra,
  };
  const summary = monthSummary(input);
  return { input, summary, status: monthStatus(input, summary) };
}

describe("ввод действий месяца", () => {
  it("месяц — только «ГГГГ-ММ»", () => {
    expect(parseMonthKey("2026-09")).toBe("2026-09");
    for (const bad of ["2026-13", "2026-9", "2026-09-01", "2026-00", "", null, 202609, "2026-09; drop"]) {
      expect(parseMonthKey(bad), String(bad)).toBeNull();
    }
  });

  it("в журнал месяц идёт первым числом, в пересчёт — двумя половинами", () => {
    expect(monthDate("2026-09")).toBe("2026-09-01");
    expect(monthHalfKeys("2026-09")).toEqual(["2026-09-H1", "2026-09-H2"]);
  });

  it("причина обрезается, пробелы причиной не считаются", () => {
    expect(cleanReason("  лизинг вернули  ")).toBe("лизинг вернули");
    expect(cleanReason("   ")).toBe("");
    expect(cleanReason(undefined)).toBe("");
    expect(cleanReason("x".repeat(REASON_MAX + 50))).toHaveLength(REASON_MAX);
    expect(EXCLUDE_MAX).toBe(200);
  });
});

describe("можно ли закрыть месяц", () => {
  it("готовый месяц закрывается", () => {
    const v = view();
    expect(v.status).toBe("ready");
    expect(closeRefusal(v)).toBeNull();
  });

  it("идущий месяц и месяц до начала аудита — не закрываются вовсе", () => {
    expect(closeRefusal(view({ today: "2026-09-30" }))).toBe("fuelMonthNotClosable");
    expect(closeRefusal(view({ auditStart: "2026-10" }))).toBe("fuelMonthNotClosable");
    expect(monthWorkable("running")).toBe(false);
    expect(monthWorkable("before_start")).toBe(false);
    expect(monthWorkable("waiting_invoice")).toBe(true);
    expect(monthWorkable("reopened")).toBe(true);
  });

  it("остались пункты или нет счёта — не готов", () => {
    expect(closeRefusal(view({ halves: [half(1), half(2, { hasInvoice: false, matches: false, netDiff: null })] })))
      .toBe("fuelMonthNotReady");
    expect(closeRefusal(view({ vehicles: [{ id: "v1", lastOdometerAt: null, hasTwoPoints: false }] })))
      .toBe("fuelMonthNotReady");
  });

  it("уже закрытый без хвостов — второе closed не пишем; закрытый с хвостами — не готов", () => {
    const closed = view({ events: [ev("closed")] });
    expect(closed.status).toBe("closed");
    expect(closeRefusal(closed)).toBe("already");
    expect(monthClosedNow(closed)).toBe(true);
    const tails = view({ events: [ev("closed")], vehicles: [{ id: "v1", lastOdometerAt: null, hasTwoPoints: true }] });
    expect(tails.status).toBe("reopened");
    expect(closeRefusal(tails)).toBe("fuelMonthNotReady");
    // «Открыт снова» по хвостам без события: в журнале последнее — всё ещё closed.
    expect(monthClosedNow(tails)).toBe(true);
  });

  it("закрыт → поздняя мягкая → открыт снова: закрыть нельзя, пока по ней не решено", () => {
    const soft = {
      id: "f1", rule: "P1", severity: "soft" as const, status: "open" as const, resolved_gone: false,
      status_by: null, status_at: null, first_seen_at: "2026-10-06T00:00:00.000Z",
    };
    const closedAt = "2026-10-05T10:00:00.000Z";
    const closed = view({ events: [ev("closed", { created_at: closedAt })], findings: [soft] });
    expect(closed.status).toBe("closed");
    const reopened = view({
      events: [ev("closed", { created_at: closedAt }), ev("reopened", { created_at: "2026-10-07T10:00:00.000Z" })],
      findings: [soft],
    });
    expect(reopened.summary.left).toBe(1);
    expect(closeRefusal(reopened)).toBe("fuelMonthNotReady");
    const decided = view({
      events: [ev("closed", { created_at: closedAt }), ev("reopened", { created_at: "2026-10-07T10:00:00.000Z" })],
      findings: [{ ...soft, status: "ok" as const, status_by: "u1", status_at: "2026-10-08T00:00:00.000Z" }],
    });
    expect(closeRefusal(decided)).toBeNull();
  });

  it("открытый снова месяц без хвостов закрывается заново", () => {
    const v = view({ events: [ev("closed"), ev("reopened")] });
    expect(v.status).toBe("reopened");
    expect(monthClosedNow(v)).toBe(false);
    expect(closeRefusal(v)).toBeNull();
  });
});

describe("пометки и пробег: закрытый месяц сначала открывают", () => {
  // В журнале последнее — closed, но хвосты есть: запись «открыт снова» после пересчёта не удалась.
  const tails = () => view({ events: [ev("closed")], vehicles: [{ id: "v1", lastOdometerAt: null, hasTwoPoints: true }] });

  it("не закрывали — править", () => {
    expect(markGate(view())).toBe("ok");
    expect(markGate(view({ halves: [half(1), half(2, { hasInvoice: false, matches: false, netDiff: null })] }))).toBe("ok");
    expect(monthGate(view())).toBe("ok");
  });

  it("закрыт и хвостов нет — «сначала открой»", () => {
    const closed = view({ events: [ev("closed")] });
    expect(closed.status).toBe("closed");
    expect(markGate(closed)).toBe("open_first");
    // Закрыли заново после «открыт снова».
    expect(markGate(view({ events: [ev("closed"), ev("reopened"), ev("closed")] }))).toBe("open_first");
  });

  it("закрыт по журналу, но есть хвосты — не тупик: сначала дописать «открыт снова»", () => {
    expect(tails().status).toBe("reopened");
    expect(tails().summary.left).toBeGreaterThan(0);
    expect(markGate(tails())).toBe("sync_reopen");
    expect(monthGate(tails())).toBe("sync_reopen");
  });

  it("закрыли и открыли событием — править, с хвостами и без", () => {
    expect(markGate(view({ events: [ev("closed"), ev("reopened")] }))).toBe("ok");
    expect(markGate(view({ events: [ev("closed"), ev("reopened")], vehicles: [{ id: "v1", lastOdometerAt: null, hasTwoPoints: true }] }))).toBe("ok");
  });

  it("идущий месяц и месяц до начала аудита пометок не имеют", () => {
    expect(markGate(view({ today: "2026-09-30" }))).toBe("not_closable");
    expect(markGate(view({ auditStart: "2026-10" }))).toBe("not_closable");
    // До начала аудита важнее, чем «закрыт»: начало сдвинули вперёд после закрытия.
    expect(markGate(view({ auditStart: "2026-10", events: [ev("closed")] }))).toBe("not_closable");
  });

  it("пробег вносят только машине этого месяца", () => {
    expect(odometerGate(view(), "v1")).toBe("ok");
    expect(odometerGate(view(), "чужая")).toBe("not_found");
    expect(odometerGate(view({ vehicles: [] }), "v1")).toBe("not_found");
  });

  it("пробег: идущий месяц годится, до начала аудита и закрытый без хвостов — нет", () => {
    expect(odometerGate(view({ today: "2026-09-30" }), "v1")).toBe("ok");
    expect(odometerGate(view({ auditStart: "2026-10" }), "v1")).toBe("not_closable");
    expect(odometerGate(view({ events: [ev("closed")] }), "v1")).toBe("open_first");
    expect(odometerGate(view({ events: [ev("closed"), ev("reopened")] }), "v1")).toBe("ok");
    // Закрытый месяц не выдаёт, есть ли в нём машина: сначала «открой».
    expect(odometerGate(view({ events: [ev("closed")] }), "чужая")).toBe("open_first");
  });

  it("пробег в месяце «закрыт с хвостами»: своей машине — после записи «открыт снова», чужой — отказ без записи", () => {
    expect(odometerGate(tails(), "v1")).toBe("sync_reopen");
    expect(odometerGate(tails(), "чужая")).toBe("not_found");
  });
});

describe("итог закрытия", () => {
  it("три числа: машины вне аудита, расход не посчитан, принятые половины", () => {
    const v = view({
      events: [
        ev("vehicle_excluded", { vehicle_id: "v2", reason: "в ремонте весь месяц" }),
        // Пометка машины, у которой заправок в месяце уже нет, в итог не идёт.
        ev("vehicle_excluded", { vehicle_id: "gone", reason: "перепривязали" }),
        ev("half_accepted", { half: 2, reason: "скидка", details: { net_diff: -3.2 } }),
      ],
      halves: [half(1), half(2, { matches: false, netDiff: -3.2 })],
      vehicles: [
        { id: "v1", lastOdometerAt: "2026-09-29T08:00", hasTwoPoints: false },
        { id: "v2", lastOdometerAt: null, hasTwoPoints: false },
      ],
    });
    expect(closeRefusal(v)).toBeNull();
    expect(closeDetails(v)).toEqual({ excluded: 1, no_consumption: 1, accepted_halves: 1 });
  });

  it("фирма без сверки счетов: принятых половин нет", () => {
    const v = view({ reconcile: false, halves: [half(1, { hasInvoice: false, matches: false, netDiff: null }), half(2)] });
    expect(closeRefusal(v)).toBeNull();
    expect(closeDetails(v)).toEqual({ excluded: 0, no_consumption: 0, accepted_halves: 0 });
  });
});

describe("снимок расхождения половины", () => {
  it("нет счёта — «счёта не будет»; расходится — нетто; сходится — принимать нечего", () => {
    const v = view({ halves: [half(1, { hasInvoice: false, matches: false, netDiff: null }), half(2, { matches: false, netDiff: 12.34 })] });
    expect(halfSnapshot(v, 1)).toEqual({ no_invoice: true });
    expect(halfSnapshot(v, 2)).toEqual({ net_diff: 12.34 });
    expect(halfSnapshot(view(), 1)).toBeNull();
  });

  it("фирма счета не сверяет — принимать нечего", () => {
    expect(halfSnapshot(view({ reconcile: false, halves: [half(1, { hasInvoice: false, matches: false, netDiff: null }), half(2)] }), 1)).toBeNull();
  });

  it("принятие с этим снимком снимает половину со счётчика", () => {
    const halves: [HalfState, HalfState] = [half(1, { hasInvoice: false, matches: false, netDiff: null }), half(2, { matches: false, netDiff: 12.34 })];
    const before = view({ halves });
    expect(before.summary.step1).toBe(2);
    const after = view({
      halves,
      events: [
        ev("half_accepted", { half: 1, reason: "счёта не будет", details: halfSnapshot(before, 1) ?? {} }),
        ev("half_accepted", { half: 2, reason: "скидка", details: halfSnapshot(before, 2) ?? {} }),
      ],
    });
    expect(after.summary.step1).toBe(0);
    expect(after.summary.waitingInvoice).toBe(false);
  });
});

describe("повторное принятие половины", () => {
  const halves: [HalfState, HalfState] = [half(1, { hasInvoice: false, matches: false, netDiff: null }), half(2, { matches: false, netDiff: 12.34 })];

  it("принятия нет — писать", () => {
    expect(sameAcceptance(view({ halves }), 2, { net_diff: 12.34 })).toBe(false);
  });

  it("тот же снимок — второе событие не нужно", () => {
    const v = view({ halves, events: [
      ev("half_accepted", { half: 1, reason: "не будет", details: { no_invoice: true } }),
      ev("half_accepted", { half: 2, reason: "скидка", details: { net_diff: 12.34 } }),
    ] });
    expect(sameAcceptance(v, 1, { no_invoice: true })).toBe(true);
    expect(sameAcceptance(v, 2, { net_diff: 12.340000001 })).toBe(true);
  });

  it("расхождение изменилось, счёт появился или принятие отменили — писать заново", () => {
    const v = view({ halves, events: [
      ev("half_accepted", { half: 1, reason: "не будет", details: { no_invoice: true } }),
      ev("half_accepted", { half: 2, reason: "скидка", details: { net_diff: 12.34 } }),
    ] });
    expect(sameAcceptance(v, 2, { net_diff: 12.35 })).toBe(false);
    expect(sameAcceptance(v, 1, { net_diff: 3 })).toBe(false);
    expect(sameAcceptance(v, 2, { no_invoice: true })).toBe(false);
    const undone = view({ halves, events: [
      ev("half_accepted", { half: 2, reason: "скидка", details: { net_diff: 12.34 } }), ev("half_unaccepted", { half: 2 }),
    ] });
    expect(sameAcceptance(undone, 2, { net_diff: 12.34 })).toBe(false);
  });
});

describe("решение у находки", () => {
  it("пишутся только четыре значения; старые — нет", () => {
    for (const ok of ["open", "ok", "wrong_vehicle", "violation"]) expect(isVerdict(ok)).toBe(true);
    for (const bad of ["checked", "explained", "", null, "OK"]) expect(isVerdict(bad), String(bad)).toBe(false);
  });

  it("жёсткая находка без комментария решения не получает; мягкая — получает", () => {
    for (const status of ["ok", "wrong_vehicle", "violation"] as const) {
      expect(verdictRefusal({ status, severity: "hard", rule: "A2", subjectKind: "transaction", note: "  " })).toBe("findingNoteRequired");
      expect(verdictRefusal({ status, severity: "hard", rule: "A2", subjectKind: "transaction", note: "канистра" })).toBeNull();
      expect(verdictRefusal({ status, severity: "soft", rule: "A3", subjectKind: "transaction", note: "" })).toBeNull();
    }
  });

  // Решение владельца 13.11.2026: «две подряд», «нерабочий день» и «праздник» — заметные, но
  // закрываются только с объяснением, как критичные.
  it("заметные «две подряд», «нерабочий день», «праздник» без комментария решения не получают", () => {
    for (const rule of ["A1", "A4", "A5"]) {
      for (const status of ["ok", "wrong_vehicle", "violation"] as const) {
        expect(verdictRefusal({ status, severity: "soft", rule, subjectKind: "transaction", note: " \n " }), `${rule} ${status}`)
          .toBe("findingNoteRequired");
        expect(verdictRefusal({ status, severity: "soft", rule, subjectKind: "transaction", note: "работал в воскресенье" }), `${rule} ${status}`)
          .toBeNull();
      }
    }
  });

  it("остальные заметные — по-прежнему без комментария", () => {
    for (const rule of ["A3", "A6"]) {
      expect(verdictRefusal({ status: "ok", severity: "soft", rule, subjectKind: "transaction", note: "" }), rule).toBeNull();
    }
    for (const rule of ["N", "A11"]) {
      expect(verdictRefusal({ status: "ok", severity: "soft", rule, subjectKind: "vehicle_period", note: "" }), rule).toBeNull();
    }
  });

  // Решение владельца 10.12.2026: перепробег K закрывают только с объяснением — почему машина
  // проехала больше нормы.
  it("перепробег K без комментария решения не получает", () => {
    for (const status of ["ok", "violation"] as const) {
      expect(verdictRefusal({ status, severity: "soft", rule: "K", subjectKind: "vehicle_period", note: "" }), status)
        .toBe("findingNoteRequired");
      expect(verdictRefusal({ status, severity: "soft", rule: "K", subjectKind: "vehicle_period", note: "объезд из-за стройки" }), status)
        .toBeNull();
    }
    expect(verdictRefusal({ status: "open", severity: "soft", rule: "K", subjectKind: "vehicle_period", note: "" })).toBeNull();
  });

  it("возврат в «открыто» комментария не требует даже у жёсткой", () => {
    expect(verdictRefusal({ status: "open", severity: "hard", rule: "A8", subjectKind: "card_period", note: "" })).toBeNull();
    expect(verdictRefusal({ status: "open", severity: "soft", rule: "A4", subjectKind: "transaction", note: "" })).toBeNull();
  });

  it("«не та машина» — только у находки по заправке", () => {
    for (const subjectKind of ["vehicle_period", "card_period"]) {
      expect(verdictRefusal({ status: "wrong_vehicle", severity: "soft", rule: "N", subjectKind, note: "x" })).toBe("findingVerdictNotAllowed");
    }
    expect(verdictRefusal({ status: "ok", severity: "soft", rule: "N", subjectKind: "card_period", note: "" })).toBeNull();
  });

  it("возврат решения — только из решения в «открыто», старые значения тоже решение", () => {
    expect(isVerdictReturn("ok", "open")).toBe(true);
    expect(isVerdictReturn("checked", "open")).toBe(true);
    expect(isVerdictReturn("explained", "open")).toBe(true);
    expect(isVerdictReturn("open", "open")).toBe(false);
    expect(isVerdictReturn("ok", "violation")).toBe(false);
  });
});

describe("возврат решения и закрытый месяц", () => {
  it("открывает только находка, которая входит в счётчик", () => {
    expect(verdictReturnReopens({ severity: "hard", resolvedGone: false })).toBe(true);
    expect(verdictReturnReopens({ severity: "soft", resolvedGone: false })).toBe(true);
    expect(verdictReturnReopens({ severity: "info", resolvedGone: false })).toBe(false);
    expect(verdictReturnReopens({ severity: "hard", resolvedGone: true })).toBe(false);
    expect(verdictReturnReopens({ severity: "soft", resolvedGone: true })).toBe(false);
  });
});

describe("что пересчитать после внесённого пробега", () => {
  it("без прошлого показания — запас вокруг сегодня", () => {
    expect(odometerRecomputeRange("2026-10-12", null)).toEqual({ from: "2026-09-26", to: "2026-10-28" });
  });

  it("прошлое показание в августе — пересчёт от него: сентябрь закрывают в октябре", () => {
    expect(odometerRecomputeRange("2026-10-12", "2026-08-20")).toEqual({ from: "2026-08-20", to: "2026-10-28" });
  });

  it("прошлое показание год назад — не дальше потолка; свежее и битое — запас вокруг сегодня", () => {
    expect(odometerRecomputeRange("2026-10-12", "2025-10-01").from).toBe("2026-07-12");
    expect(odometerRecomputeRange("2026-10-12", "2026-10-10").from).toBe("2026-09-26");
    expect(odometerRecomputeRange("2026-10-12", "вчера").from).toBe("2026-09-26");
  });
});

describe("что пересчитать после аннулированного показания", () => {
  it("свежая точка: запас вокруг неё и отрезок до сегодня", () => {
    expect(odometerVoidRanges("2026-10-12", "2026-10-01")).toEqual([
      { from: "2026-09-15", to: "2026-10-17" },
      { from: "2026-09-26", to: "2026-10-28" },
    ]);
  });

  it("интервал ДО точки тоже пересчитывается", () => {
    const [around] = odometerVoidRanges("2026-10-12", "2026-09-10");
    expect(around.from).toBe("2026-08-25");
    expect(around.from < "2026-09-10").toBe(true);
  });

  it("точка старше потолка давности: её половины всё равно в пересчёте", () => {
    const [around, forward] = odometerVoidRanges("2026-10-12", "2026-03-10");
    expect(around).toEqual({ from: "2026-02-22", to: "2026-03-26" });
    // Отрезок до сегодня — с потолком, как у нового показания.
    expect(forward.from).toBe("2026-07-12");
  });

  it("битая дата точки — хотя бы запас вокруг сегодня", () => {
    expect(odometerVoidRanges("2026-10-12", "вчера")).toEqual([{ from: "2026-09-26", to: "2026-10-28" }]);
  });
});

describe("привязка заправки из находки: когда месяц её допускает", () => {
  it("месяц не закрывали — можно; идущий месяц — тоже", () => {
    expect(bindingGate(view())).toBe("ok");
    expect(bindingGate({ ...view(), status: "running" })).toBe("ok");
  });

  it("до начала аудита — нет: месяц только на чтение", () => {
    expect(bindingGate({ ...view(), status: "before_start" })).toBe("not_closable");
  });

  it("закрыт — сначала открыть; закрыт с хвостами — сначала системное открытие", () => {
    expect(bindingGate(view({ events: [ev("closed")] }))).toBe("open_first");
    const tails = view({ events: [ev("closed")], vehicles: [{ id: "v1", lastOdometerAt: null, hasTwoPoints: true }] });
    expect(tails.status).toBe("reopened");
    expect(bindingGate(tails)).toBe("sync_reopen");
  });
});

describe("матрица ворот: действие × состояние месяца", () => {
  const closedEv = () => [ev("closed")];
  const states = {
    // Месяц не закрывали.
    open: view(),
    running: { ...view(), status: "running" as const },
    beforeStart: { ...view(), status: "before_start" as const },
    // До начала аудита, но когда-то закрывали (начало аудита сдвинули вперёд).
    beforeStartClosed: { ...view({ events: closedEv() }), status: "before_start" as const },
    closed: view({ events: closedEv() }),
    closedWithTails: view({ events: closedEv(), vehicles: [{ id: "v1", lastOdometerAt: null, hasTwoPoints: true }] }),
    reopened: view({ events: [ev("closed"), ev("reopened")] }),
  };

  it("состояния названы верно", () => {
    expect(states.closed.status).toBe("closed");
    expect(states.closedWithTails.status).toBe("reopened");
  });

  it("пометки («вне аудита», принять расхождение): только в закончившемся незакрытом месяце", () => {
    expect(Object.fromEntries(Object.entries(states).map(([k, v]) => [k, markGate(v)]))).toEqual({
      open: "ok", running: "not_closable", beforeStart: "not_closable", beforeStartClosed: "not_closable",
      closed: "open_first", closedWithTails: "sync_reopen", reopened: "ok",
    });
  });

  it("привязка из находки («Указать машину», «Не та машина», «Отменить»): идущий месяц — да, до начала аудита — нет", () => {
    expect(Object.fromEntries(Object.entries(states).map(([k, v]) => [k, bindingGate(v)]))).toEqual({
      open: "ok", running: "ok", beforeStart: "not_closable", beforeStartClosed: "not_closable",
      closed: "open_first", closedWithTails: "sync_reopen", reopened: "ok",
    });
  });

  it("карточка заправки (привязка, аннулирование): до начала аудита — да, закрытый — нет", () => {
    expect(Object.fromEntries(Object.entries(states).map(([k, v]) => [k, fillGate(v)]))).toEqual({
      open: "ok", running: "ok", beforeStart: "ok", beforeStartClosed: "ok",
      closed: "open_first", closedWithTails: "sync_reopen", reopened: "ok",
    });
  });
});

describe("карточка заправки: прятать ли кнопки (то же правило, что у сервера)", () => {
  it("закрыт и хвостов нет — кнопок нет: «сначала открой месяц»", () => {
    expect(fillCardLocked(view({ events: [ev("closed")] }))).toBe(true);
  });
  it("закрыт по журналу, но с хвостами — кнопки есть: сервер сам допишет «открыт снова»", () => {
    const tails = view({ events: [ev("closed")], vehicles: [{ id: "v1", lastOdometerAt: null, hasTwoPoints: true }] });
    expect(tails.status).toBe("reopened");
    expect(fillCardLocked(tails)).toBe(false);
  });
  it("месяц до начала аудита со старой отметкой «закрыт» — кнопки есть", () => {
    expect(fillCardLocked(view({ events: [ev("closed")], auditStart: "2026-10" }))).toBe(false);
  });
  it("открытый, открытый снова и непрочитанный месяц — кнопки есть (отказ, если нужен, даст сервер)", () => {
    expect(fillCardLocked(view())).toBe(false);
    expect(fillCardLocked(view({ events: [ev("closed"), ev("reopened")] }))).toBe(false);
    expect(fillCardLocked(null)).toBe(false);
  });
});

describe("ручной итог счёта: месяц берётся из записываемого периода, и период — ровно половина", () => {
  it("точная половина → её месяц", () => {
    expect(invoiceHalfMonth("2026-09-01", "2026-09-15")).toBe("2026-09");
    expect(invoiceHalfMonth("2026-09-16", "2026-09-30")).toBe("2026-09");
    expect(invoiceHalfMonth("2026-02-16", "2026-02-28")).toBe("2026-02");
    expect(invoiceHalfMonth("2028-02-16", "2028-02-29")).toBe("2028-02");
  });
  it("период через границу месяца — отказ: закрытый соседний месяц так не обойти", () => {
    expect(invoiceHalfMonth("2026-08-16", "2026-09-15")).toBeNull();
    expect(invoiceHalfMonth("2026-09-16", "2026-10-15")).toBeNull();
    expect(invoiceHalfMonth("2026-12-16", "2027-01-15")).toBeNull();
  });
  it("не половина: весь месяц, обрезанный и сдвинутый отрезок, не тот конец февраля", () => {
    expect(invoiceHalfMonth("2026-09-01", "2026-09-30")).toBeNull();
    expect(invoiceHalfMonth("2026-09-01", "2026-09-14")).toBeNull();
    expect(invoiceHalfMonth("2026-09-02", "2026-09-15")).toBeNull();
    expect(invoiceHalfMonth("2026-09-16", "2026-09-29")).toBeNull();
    expect(invoiceHalfMonth("2026-02-16", "2026-02-29")).toBeNull();
  });
  it("испорченные и перевёрнутые даты — отказ", () => {
    expect(invoiceHalfMonth("нет", "2026-09-15")).toBeNull();
    expect(invoiceHalfMonth("2026-09-15", "2026-09-01")).toBeNull();
    expect(invoiceHalfMonth("2026-13-01", "2026-13-15")).toBeNull();
    expect(invoiceHalfMonth("2026-09-01T00:00", "2026-09-15")).toBeNull();
  });
});

describe("событие закрытия: снимок итога и признак сбора", () => {
  const snap = { v: SUMMARY_VERSION } as unknown as MonthSummarySnapshot;
  const v = view();
  it("без снимка ключа summary нет, без сбора нет collected", () => {
    expect(closeEventDetails(v, null, false)).toEqual({ excluded: 0, no_consumption: 0, accepted_halves: 0 });
    expect(Object.keys(closeEventDetails(v, null, false))).not.toContain("summary");
    expect(Object.keys(closeEventDetails(v, null, false))).not.toContain("collected");
  });
  it("снимок и сбор добавляются к итогу закрытия", () => {
    expect(closeEventDetails(v, snap, true)).toEqual({ excluded: 0, no_consumption: 0, accepted_halves: 0, summary: snap, collected: true });
    const plain = closeEventDetails(v, snap, false);
    expect(plain.summary).toBe(snap);
    expect(Object.keys(plain)).not.toContain("collected");
  });
  it("примечание обрезается по REASON_MAX и режутся пробелы", () => {
    expect(cleanReason(` ${"я".repeat(600)} `)).toHaveLength(REASON_MAX);
  });
});

describe("можно ли собрать итог у закрытого месяца", () => {
  const closedEv = () => ev("closed");
  // Минимальный корректный снимок: `snapshotState` читает его строгим разбором.
  const summaryOf = (): MonthSummarySnapshot => ({
    v: SUMMARY_VERSION, month: "2026-09",
    money: {
      spentNet: 1000, liveFills: 10, unpricedFills: 0, priceSource: "invoice",
      violationNet: 0, violationFills: 0, violationLiters: 0, violationUnpricedFills: 0,
      overNorm: { liters: 0, vehicles: 0, estimateEur: null, unpricedFindings: 0 },
    },
    counts: { violations: 0, peopleWithViolations: 0 },
    prevMonthHadSnapshot: false,
    people: [],
    outcome: { ok: 0, wrongVehicle: 0, violation: 0, byRule: [] },
    fleet: { product: "diesel", median: null, estimated: false, groups: [] },
    data: { objectionDeadline: null, noConsumption: 0, kmReadings: 0, kmPlanGapVehicles: 0, manualBound: 0, halves: [] },
    decisions: [],
  });
  it("открытый и открытый снова месяц — не закрыт", () => {
    expect(collectRefusal(view())).toBe("fuelSummaryNotClosed");
    expect(collectRefusal(view({ events: [closedEv(), ev("reopened")] }))).toBe("fuelSummaryNotClosed");
  });
  it("закрытый без снимка — можно", () => {
    expect(collectRefusal(view({ events: [closedEv()] }))).toBeNull();
  });
  it("у закрытого со снимком второй не нужен", () => {
    const withSummary = ev("closed", { details: { summary: summaryOf() } });
    expect(collectRefusal(view({ events: [withSummary] }))).toBe("already");
  });
});
