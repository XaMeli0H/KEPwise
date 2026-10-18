import { describe, expect, it } from "vitest";
import { isSendHour, planReminders, thresholdsFor, type PlanInput } from "./reminder-plan";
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
  it("истёк для GLS, но действует для PQ-KEP — «истёк» с указанием списка", () => {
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
