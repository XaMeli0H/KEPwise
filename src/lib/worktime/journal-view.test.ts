import { describe, expect, it } from "vitest";
import { describeDay, describeEvent, groupDayCount, groupJournal, kindKey, lastUndoable, type Tr } from "./journal-view";
import type { JournalEntry } from "./view";

const tr: Tr = (key, params) => (params ? `${key}(${Object.values(params).join("|")})` : key);

let n = 0;
const ev = (p: Partial<JournalEntry>): JournalEntry => ({
  id: `e${++n}`,
  kind: "day_set",
  workDate: "2026-02-02",
  before: null,
  after: null,
  source: "manual",
  reason: null,
  actorName: "Wanda",
  batchId: "b1",
  createdAt: `2026-10-07T10:00:${String(n).padStart(2, "0")}Z`,
  ...p,
});

const day = { date: "2026-02-02", minutes: 510, code: null, absent_minutes: null, source: "manual", confirmed: true };

describe("группы журнала", () => {
  it("сдвиг одного дня — «дней: 1», хотя событий два (источник и цель)", () => {
    const moved = [
      ev({ kind: "days_moved", batchId: "s", workDate: "2026-09-06", before: day, after: null }),
      ev({ kind: "days_moved", batchId: "s", workDate: "2026-09-07", before: null, after: day }),
    ];
    expect(groupDayCount({ kind: "days_moved", entries: moved })).toBe(1);
    // Сдвиг пяти дней на +1 внахлёст: шесть событий, пять дней.
    const overlap = ["03", "04", "05", "06", "07", "08"].map((d, i) =>
      ev({ kind: "days_moved", batchId: "o", workDate: `2026-09-${d}`, before: i < 5 ? day : null, after: i > 0 ? day : null }),
    );
    expect(groupDayCount({ kind: "days_moved", entries: overlap })).toBe(5);
    // Перенос к другому: в журнале источника только опустевшие дни.
    const away = [ev({ kind: "days_moved", before: day, after: null }), ev({ kind: "days_moved", before: day, after: null })];
    expect(groupDayCount({ kind: "days_moved", entries: away })).toBe(2);
    // Остальные виды — по событию на день.
    expect(groupDayCount({ kind: "day_set", entries: [ev({}), ev({})] })).toBe(2);
  });

  it("пакет шаблона — одна группа, новые сверху", () => {
    const list = [
      ev({ batchId: "t", source: "template", workDate: "2026-02-02" }),
      ev({ batchId: "t", source: "template", workDate: "2026-02-03" }),
      ev({ batchId: "m", workDate: "2026-02-04" }),
    ];
    const g = groupJournal(list);
    expect(g.map((x) => [x.batchId, x.entries.length])).toEqual([
      ["m", 1],
      ["t", 2],
    ]);
  });

  it("последнее действие по дням — пропускает ставки и месяц", () => {
    const list = [
      ev({ batchId: "t", source: "template" }),
      ev({ batchId: "t", source: "template", workDate: "2026-02-03" }),
      ev({ batchId: "p", kind: "pay_terms_added", workDate: null }),
      ev({ batchId: "e", kind: "employee_month_set", workDate: null }),
    ];
    const last = lastUndoable(list);
    expect(last?.batchId).toBe("t");
    expect(last?.entries).toHaveLength(2);
    expect(lastUndoable([ev({ kind: "pay_terms_added", workDate: null })])).toBeNull();
  });

  it("отменить не вышло — цель уходит на предыдущий пакет", () => {
    const list = [ev({ batchId: "a" }), ev({ batchId: "b", workDate: "2026-02-03" })];
    expect(lastUndoable(list, new Set(["b"]))?.batchId).toBe("a");
    expect(lastUndoable(list, new Set(["a", "b"]))).toBeNull();
  });

  it("заголовки: шаблон отдельно от ручной записи", () => {
    expect(kindKey("day_set", "template")).toBe("wtJKindTemplate");
    expect(kindKey("day_set", "manual")).toBe("wtJKindDaySet");
    expect(kindKey("whatever", null)).toBe("wtJKindOther");
    // Уборка дня шаблона подтверждением месяца (на дате отпуск или больничный) — своим заголовком.
    expect(kindKey("day_cleared", "absence")).toBe("wtJKindDayClearedAbsence");
    expect(kindKey("day_cleared", "manual")).toBe("wtJKindDayCleared");
  });
});

describe("было → стало", () => {
  it("день словами", () => {
    expect(describeDay(day, tr)).toBe("8:30");
    expect(describeDay({ ...day, code: "K" }, tr)).toBe("8:30 · K");
    expect(describeDay({ date: "2026-02-02", minutes: null, code: "U" }, tr)).toBe("U");
    expect(describeDay({ date: "2026-02-02", minutes: 510, code: null }, tr)).toContain("8:30");
    expect(describeDay(null, tr)).toBe("wtJEmpty");
    expect(describeDay({ code: "X" }, tr)).toBe("wtCodeHidden");
    expect(describeDay({ ...day, confirmed: false }, tr)).toContain("wtJTemplate");
  });

  it("событие дня — дата и два состояния", () => {
    const lines = describeEvent(ev({ before: null, after: day }), tr, "ru");
    expect(lines).toEqual([{ label: "02.02.", before: "wtJEmpty", after: "8:30" }]);
  });

  it("месяц сотрудника — только изменённые поля; скрытое маской не показывается", () => {
    const lines = describeEvent(
      ev({
        kind: "employee_month_set",
        workDate: null,
        before: { gross_cents: null, paid_on: null, note: null, added_manually: false },
        after: { gross_cents: 9600, paid_on: null, note: null, added_manually: false },
      }),
      tr,
      "ru",
    );
    expect(lines).toEqual([{ label: "wtJGross", before: "—", after: expect.stringMatching(/96/) }]);
  });

  it("ставка: добавлена и отменена", () => {
    const term = { kind: "hourly", amount_cents: 1400, valid_from: "2026-02-01" };
    const added = describeEvent(ev({ kind: "pay_terms_added", workDate: null, after: term }), tr, "ru");
    expect(added[0].after).toMatch(/^wtPayHourlyLine\(14,00\s€\|01\.02\.2026\)$/);
    const voided = describeEvent(ev({ kind: "pay_terms_voided", workDate: null, before: term, after: term }), tr, "ru");
    expect(voided[0].after).toBe("wtPayVoided");
  });

  it("маска поддержки: ставка и брутто — «скрыто», а не «пусто → пусто»", () => {
    const pay = describeEvent(ev({ kind: "pay_terms_added", workDate: null, before: null, after: null }), tr, "ru");
    expect(pay).toEqual([{ label: "wtJPayTerm", before: "", after: "wtCodeHidden", hidden: true }]);
    const gross = describeEvent(
      ev({ kind: "employee_month_set", workDate: null, before: { note: null }, after: { note: null } }),
      tr,
      "ru",
    );
    expect(gross[0]).toMatchObject({ after: "wtCodeHidden", hidden: true });
  });

  it("учёт: ведётся → не ведётся", () => {
    const lines = describeEvent(
      ev({ kind: "settings_set", workDate: null, before: { tracking: true }, after: { tracking: false } }),
      tr,
      "ru",
    );
    expect(lines[0]).toMatchObject({ before: "wtTrackingOnState", after: "wtTrackingOffState" });
  });
});
