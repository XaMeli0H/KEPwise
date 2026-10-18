import { describe, expect, it } from "vitest";
import { isSendHour, listBaselines, planReminders, thresholdsFor, type PlanInput } from "./reminder-plan";
import type { RegistrationView, Tracker } from "./trackers";

const TODAY = "2026-09-29";
const REG_OK: RegistrationView = { status: "registered", color: "green", hintKey: "", showFine: false, until: null, daysLeft: null, checkStatus: false };

function tracker(code: string, rows: { id: string; state: string; expiresOn: string; daysLeft: number; warnDays?: number }[]): Tracker {
  return {
    list: { code },
    items: rows.map((r, i) => ({
      key: `${code}${i}`,
      listCode: code,
      docTypes: ["UB_KK"],
      instanceKind: "insurer",
      mandatory: true,
      warnDays: r.warnDays ?? 30,
      rows: [{ instanceKey: "AOK", state: r.state, doc: { id: r.id }, docType: "UB_KK", expiresOn: r.expiresOn, daysLeft: r.daysLeft, refreshForCheck: false, mark: null, undeterminedReason: null }],
    })),
  } as unknown as Tracker;
}

function plan(p: Partial<PlanInput>) {
  return planReminders({
    trackers: [],
    docs: [],
    registration: REG_OK,
    bnetzaAppliedOn: null,
    findings: [],
    done: new Set(),
    today: TODAY,
    firstRun: false,
    provisionalUntil: "2027-03-31",
    nowMs: Date.parse("2026-09-29T05:00:00Z"),
    ...p,
  });
}

describe("пороги", () => {
  it("30/14/3, у справок касс 21/14/3", () => {
    expect(thresholdsFor(30)).toEqual([30, 14, 3]);
    expect(thresholdsFor(21)).toEqual([21, 14, 3]);
    expect(thresholdsFor(7)).toEqual([7, 3]);
  });
  it("ключ со сроком; одна справка в трёх списках — одно напоминание по ближайшему сроку", () => {
    const docs = [{ id: "d1", status: "ok", confirmed_at: "2026-01-01T10:00:00Z" }];
    const p = plan({
      docs,
      trackers: [
        tracker("PQKEP", [{ id: "d1", state: "expiring", expiresOn: "2026-10-12", daysLeft: 13 }]),
        tracker("AUFTRAGGEBER", [{ id: "d1", state: "ok", expiresOn: "2027-06-30", daysLeft: 274 }]),
      ],
    });
    // 14 пересечён — шлём; 30 — подавлен (пропущенные дни не дают залпа).
    expect(p.map((r) => [r.key, r.suppress])).toEqual([
      ["doc:d1:2026-10-12:30", true],
      ["doc:d1:2026-10-12:14", false],
    ]);
  });
  it("уже отправленное не повторяется; исправленная дата — новые ключи", () => {
    const docs = [{ id: "d1", status: "ok", confirmed_at: "2026-01-01T10:00:00Z" }];
    const t = [tracker("PQKEP", [{ id: "d1", state: "expiring", expiresOn: "2026-10-12", daysLeft: 13 }])];
    expect(plan({ docs, trackers: t, done: new Set(["doc:d1:2026-10-12:30", "doc:d1:2026-10-12:14"]) })).toEqual([]);
    const moved = [tracker("PQKEP", [{ id: "d1", state: "expiring", expiresOn: "2026-10-13", daysLeft: 14 }])];
    expect(plan({ docs, trackers: moved, done: new Set(["doc:d1:2026-10-12:14"]) }).map((r) => r.key)).toContain("doc:d1:2026-10-13:14");
  });
  it("первый прогон — базовая линия, кроме срочного (3 дня)", () => {
    const docs = [{ id: "a", status: "ok", confirmed_at: null }, { id: "b", status: "ok", confirmed_at: null }];
    const p = plan({
      firstRun: true,
      docs,
      trackers: [tracker("PQKEP", [
        { id: "a", state: "expiring", expiresOn: "2026-10-10", daysLeft: 11 },
        { id: "b", state: "expiring", expiresOn: "2026-10-01", daysLeft: 2 },
      ])],
    });
    expect(p.filter((r) => !r.suppress).map((r) => [r.docId, r.escalate])).toEqual([["b", true]]);
  });
  it("подтвердили после порога — не напоминаем", () => {
    const docs = [{ id: "d1", status: "ok", confirmed_at: "2026-09-28T09:00:00Z" }];
    const p = plan({ docs, trackers: [tracker("PQKEP", [{ id: "d1", state: "expiring", expiresOn: "2026-10-09", daysLeft: 10 }])] });
    expect(p.find((r) => r.key.endsWith(":14"))?.suppress).toBe(true);
  });
  it("просроченные давно — тишина; истёк в выходные — в понедельник один раз, с эскалацией", () => {
    const docs = [{ id: "old", status: "ok", confirmed_at: null }, { id: "we", status: "ok", confirmed_at: null }];
    const p = plan({
      docs,
      trackers: [tracker("PQKEP", [
        { id: "old", state: "expired", expiresOn: "2026-06-01", daysLeft: -120 },
        { id: "we", state: "expired", expiresOn: "2026-09-27", daysLeft: -2 },
      ])],
    });
    expect(p.map((r) => [r.kind, r.docId, r.escalate])).toEqual([["doc_expired", "we", true]]);
  });
});

describe("BNetzA и F5", () => {
  it("подана > 4 недель — раз в 14 дней; ежемесячно — только не подавшим", () => {
    const submitted: RegistrationView = { ...REG_OK, status: "submitted", checkStatus: true };
    const p = plan({ registration: submitted, bnetzaAppliedOn: "2026-08-01" });
    expect(p.map((r) => r.key)).toEqual(["reg-check:2026-08-01:4"]);
    expect(plan({ registration: { ...REG_OK, status: "not_submitted" } }).map((r) => r.key)).toEqual(["reg-monthly:2026-09"]);
    expect(plan({ registration: { ...REG_OK, status: "provisional" } })).toEqual([]);
    expect(plan({ registration: { ...REG_OK, status: "unknown" }, today: "2027-04-01" })).toEqual([]);
  });
  it("F5: «новое» — по изменению старше суток; «срок близко» — за 2 Werktage; отклонённое — нет", () => {
    const f = { rule: "R-F5", instanceKey: "ev:1", scope: "live" as const, lists: ["PQKEP"], params: { date: "2026-09-28", pqUntil: "2026-10-01" } };
    expect(plan({ findings: [f] }).map((r) => r.kind)).toEqual(["f5_new", "f5_due"]);
    expect(plan({ findings: [{ ...f, params: { ...f.params, date: TODAY } }] }).map((r) => r.kind)).toEqual(["f5_due"]);
    expect(plan({ findings: [{ ...f, dismissal: { id: "x" } }] })).toEqual([]);
  });
});

describe("час отправки", () => {
  it("07 ч по Берлину в будни, летом и зимой", () => {
    expect(isSendHour(new Date("2026-09-29T05:00:00Z"))).toBe(true); // вт, CEST
    expect(isSendHour(new Date("2026-09-29T06:00:00Z"))).toBe(false);
    expect(isSendHour(new Date("2026-12-01T06:00:00Z"))).toBe(true); // вт, CET
    expect(isSendHour(new Date("2026-10-03T05:00:00Z"))).toBe(false); // суббота
  });
});

describe("ревью этапа 6", () => {
  it("последний день — пятница: «истёк» приходит в понедельник", () => {
    const p = plan({
      today: "2026-10-05",
      docs: [{ id: "x", status: "ok", confirmed_at: null }],
      trackers: [tracker("PQKEP", [{ id: "x", state: "expired", expiresOn: "2026-10-02", daysLeft: -3 }])],
    });
    expect(p.map((r) => [r.kind, r.escalate])).toEqual([["doc_expired", true]]);
  });
  it("истёк для Auftraggeber, но действует для PQ-KEP — «истёк» с указанием списка", () => {
    const docs = [{ id: "fa", status: "ok", confirmed_at: null }];
    const p = plan({
      docs,
      trackers: [
        tracker("AUFTRAGGEBER", [{ id: "fa", state: "expired", expiresOn: "2026-09-27", daysLeft: -2 }]),
        tracker("PQKEP", [{ id: "fa", state: "ok", expiresOn: "2027-03-27", daysLeft: 179 }]),
      ],
    });
    expect(p.map((r) => [r.kind, r.params?.lists])).toEqual([["doc_expired", "AUFTRAGGEBER"]]);
  });
  it("список Auftraggeber впервые применим — базовая линия: дальние сроки (30/14) подавлены, срочное и «истёк» идут", () => {
    const docs = [
      { id: "a", status: "ok", confirmed_at: null },
      { id: "b", status: "ok", confirmed_at: null },
      { id: "c", status: "ok", confirmed_at: null },
      { id: "e", status: "ok", confirmed_at: null },
    ];
    const trackers = [
      tracker("AUFTRAGGEBER", [
        { id: "a", state: "expiring", expiresOn: "2026-10-12", daysLeft: 13 },
        { id: "b", state: "expiring", expiresOn: "2026-10-01", daysLeft: 2 },
        { id: "c", state: "expired", expiresOn: "2026-09-27", daysLeft: -2 },
        { id: "e", state: "expiring", expiresOn: "2026-10-18", daysLeft: 20 },
      ]),
    ];
    const first = plan({ docs, trackers, baselineLists: new Set(["AUFTRAGGEBER"]) });
    const sup = (k: string) => first.find((r) => r.key === k)?.suppress;
    expect(sup("doc:e:2026-10-18:30")).toBe(true); // 20 дней → порог 30: подавлен
    expect(sup("doc:a:2026-10-12:14")).toBe(true);
    expect(sup("doc:a:2026-10-12:30")).toBe(true);
    expect(sup("doc:b:2026-10-01:3")).toBe(false); // 2 дня → срочное уходит
    expect(sup("doc:b:2026-10-01:14")).toBe(true);
    expect(first.find((r) => r.kind === "doc_expired")?.suppress).toBe(false); // истёк — уходит
    expect(first.filter((r) => !r.suppress).map((r) => r.key).sort()).toEqual(["doc:b:2026-10-01:3", "doc:c:2026-09-27:0"]);

    // Следующий прогон: базовая линия записана, подавленное не повторяется,
    // новый порог — обычное письмо.
    const done = new Set(first.map((r) => r.key));
    const next = plan({
      docs,
      done,
      today: "2026-09-30",
      trackers: [
        tracker("AUFTRAGGEBER", [
          { id: "a", state: "expiring", expiresOn: "2026-10-12", daysLeft: 12 },
          { id: "b", state: "expiring", expiresOn: "2026-10-01", daysLeft: 1 },
          { id: "c", state: "expired", expiresOn: "2026-09-27", daysLeft: -3 },
          { id: "d", state: "expiring", expiresOn: "2026-10-02", daysLeft: 2 },
        ]),
      ],
    });
    expect(next.map((r) => [r.key, r.suppress])).toEqual([
      ["doc:d:2026-10-02:30", true],
      ["doc:d:2026-10-02:14", true],
      ["doc:d:2026-10-02:3", false],
    ]);
  });
  it("базовая линия нового списка не гасит то, что и так причиталось по другому списку", () => {
    const docs = [
      { id: "same", status: "ok", confirmed_at: null },
      { id: "earlier", status: "ok", confirmed_at: null },
      { id: "exp", status: "ok", confirmed_at: null },
    ];
    const p = plan({
      docs,
      baselineLists: new Set(["AUFTRAGGEBER"]),
      trackers: [
        tracker("PQKEP", [
          { id: "same", state: "expiring", expiresOn: "2026-10-12", daysLeft: 13 },
          { id: "earlier", state: "ok", expiresOn: "2027-03-27", daysLeft: 179 },
          { id: "exp", state: "expired", expiresOn: "2026-09-27", daysLeft: -2 },
        ]),
        tracker("AUFTRAGGEBER", [
          { id: "same", state: "expiring", expiresOn: "2026-10-12", daysLeft: 13 },
          // Новый список даёт более ранний срок (полгода вместо года) — это его срок.
          { id: "earlier", state: "expiring", expiresOn: "2026-10-12", daysLeft: 13 },
          { id: "exp", state: "expired", expiresOn: "2026-09-27", daysLeft: -2 },
        ]),
      ],
    });
    const sent = p.filter((r) => !r.suppress).map((r) => r.key);
    expect(sent).toEqual(["doc:same:2026-10-12:14", "doc:exp:2026-09-27:0"]);
    expect(p.find((r) => r.key === "doc:earlier:2026-10-12:14")?.suppress).toBe(true);
    // «Истёк» по обоим спискам — одно письмо, списки перечислены.
    expect(p.find((r) => r.kind === "doc_expired")?.params?.lists).toBe("PQKEP,AUFTRAGGEBER");
  });
  it("F5 «новое» — только через сутки после последней правки", () => {
    const f = { rule: "R-F5", instanceKey: "ev:2", scope: "live" as const, lists: ["BNETZA"], params: { date: "2026-09-28", pqUntil: "2026-10-09", lastAt: "2026-09-28T14:00:00Z" } };
    // 29.09 07:00 Berlin = 05:00 UTC: прошло 15 ч — ещё рано.
    expect(plan({ findings: [f] })).toEqual([]);
    expect(plan({ findings: [f], nowMs: Date.parse("2026-09-30T05:00:00Z"), today: "2026-09-30" }).map((r) => r.kind)).toEqual(["f5_new"]);
  });
  it("первый прогон: ежемесячное BNetzA подавлено", () => {
    const p = plan({ firstRun: true, registration: { ...REG_OK, status: "unknown" } });
    expect(p.map((r) => [r.kind, r.suppress])).toEqual([["reg_monthly", true]]);
  });
});

describe("базовая линия договорного списка (спек Р.7)", () => {
  const lists = (codes: [string, string | null][]) => codes.map(([code, client_code]) => ({ list: { code, client_code } })) as unknown as Tracker[];
  const T = lists([["BNETZA", null], ["PQKEP", null], ["AUFTRAGGEBER", "AUFTRAGGEBER"]]);

  it("фирма с заказчиком не-GLS, отметки ещё нет — список новый, отметка пишется", () => {
    expect(listBaselines({ trackers: T, known: new Set(["baseline"]), firstRun: false })).toEqual({
      write: ["baseline:list:AUFTRAGGEBER"],
      lists: new Set(["AUFTRAGGEBER"]),
    });
  });
  it("отметка уже есть — обычная рассылка", () => {
    const known = new Set(["baseline", "baseline:list:AUFTRAGGEBER"]);
    expect(listBaselines({ trackers: T, known, firstRun: false })).toEqual({ write: [], lists: new Set() });
  });
  it("правило одно для любого заказчика: у GLS-фирм до 270 отметку ставит миграция", () => {
    // Без отметки — базовая линия (как у DPD); с отметкой из 270 — обычная рассылка.
    expect(listBaselines({ trackers: T, known: new Set(["baseline"]), firstRun: false }).lists).toEqual(new Set(["AUFTRAGGEBER"]));
    expect(listBaselines({ trackers: T, known: new Set(["baseline", "baseline:list:AUFTRAGGEBER"]), firstRun: false }).lists.size).toBe(0);
  });
  it("первый прогон компании — своя базовая линия, список отдельно не гасится", () => {
    expect(listBaselines({ trackers: T, known: new Set(), firstRun: true }).lists.size).toBe(0);
  });
  it("без заказчиков списка нет — и отметки нет", () => {
    expect(listBaselines({ trackers: T.slice(0, 2), known: new Set(["baseline"]), firstRun: false })).toEqual({
      write: [],
      lists: new Set(),
    });
  });
});
