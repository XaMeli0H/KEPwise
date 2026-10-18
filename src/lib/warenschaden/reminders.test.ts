import { describe, expect, it } from "vitest";
import { mayBeLastWorkingDay, previousMonth, warenschadenReminderItems, type WarenschadenDueRow } from "./reminders";

const TZ = "Europe/Berlin";
const row = (o: Partial<WarenschadenDueRow>): WarenschadenDueRow => ({
  id: "w1",
  parcel_number: "123456789012",
  driver_id: "d1",
  status: "open",
  search_due_at: "2026-10-14T21:59:59.000Z", // конец 14.10 по Берлину
  ...o,
});
const base = {
  today: "2026-10-14",
  holidays: new Map<string, unknown>(),
  timeZone: TZ,
  names: new Map([["d1", "Anna"]]),
  claimMonths: new Set<string>(),
  paidMonths: new Set<string>(["2026-09"]),
};

describe("warenschadenReminderItems — срок поиска", () => {
  it("срок сегодня → жёлтое, ссылка на требование", () => {
    const [r] = warenschadenReminderItems({ ...base, due: [row({})] });
    expect(r).toMatchObject({
      key: "warenschaden-w1",
      category: "warenschaden",
      title: "123456789012",
      detailKey: "uhbDueTodayDetail",
      detailParams: { parcel: "123456789012", driver: "Anna" },
      href: "/warenschaden/w1",
      severity: "yellow",
      actionRequired: true,
    });
  });

  it("просрочено → красное; неизвестный водитель — «—»", () => {
    const [r] = warenschadenReminderItems({
      ...base,
      due: [row({ search_due_at: "2026-10-12T21:59:59.000Z", driver_id: "x" })],
    });
    expect(r).toMatchObject({ severity: "red", detailKey: "uhbOverdueDetail", detailParams: { driver: "—" } });
  });

  it("не `open` и срок впереди — молчат", () => {
    const out = warenschadenReminderItems({
      ...base,
      due: [row({ status: "found" }), row({ id: "w2", search_due_at: "2026-10-16T21:59:59.000Z" })],
    });
    expect(out).toEqual([]);
  });
});

describe("warenschadenReminderItems — подвести итог месяца", () => {
  it("последний рабочий день + требования в месяце → пункт за текущий месяц", () => {
    const out = warenschadenReminderItems({
      ...base,
      today: "2026-10-30",
      due: [],
      claimMonths: new Set(["2026-10"]),
    });
    expect(out).toEqual([
      expect.objectContaining({
        key: "warenschaden-month-2026-10",
        category: "warenschaden",
        detailKey: "uhbMonthCloseDetail",
        detailParams: { month: { month: "2026-10" } },
        href: "/warenschaden?tab=month&month=2026-10",
        severity: "yellow",
      }),
    ]);
  });

  it("последний рабочий день без требований в месяце — ничего", () => {
    expect(warenschadenReminderItems({ ...base, today: "2026-10-30", due: [] })).toEqual([]);
  });

  it("за текущий месяц уже внесено «оплачено» — не напоминаем", () => {
    const out = warenschadenReminderItems({
      ...base,
      today: "2026-10-30",
      due: [],
      claimMonths: new Set(["2026-10"]),
      paidMonths: new Set(["2026-09", "2026-10"]),
    });
    expect(out).toEqual([]);
  });

  it("прошлый месяц с требованиями без строки оплаты → пункт каждый день", () => {
    const out = warenschadenReminderItems({
      ...base,
      due: [],
      claimMonths: new Set(["2026-09"]),
      paidMonths: new Set(),
    });
    expect(out.map((r) => r.key)).toEqual(["warenschaden-month-2026-09"]);
    expect(out[0].href).toBe("/warenschaden?tab=month&month=2026-09");
  });

  it("прошлый месяц со строкой оплаты — нет пункта", () => {
    const out = warenschadenReminderItems({ ...base, due: [], claimMonths: new Set(["2026-09"]) });
    expect(out).toEqual([]);
  });

  it("обычный день без требований — ничего", () => {
    expect(warenschadenReminderItems({ ...base, due: [], paidMonths: new Set() })).toEqual([]);
  });

  it("обычный день: требования текущего месяца ещё не повод", () => {
    const out = warenschadenReminderItems({ ...base, due: [], claimMonths: new Set(["2026-10"]) });
    expect(out).toEqual([]);
  });
});

describe("previousMonth / mayBeLastWorkingDay", () => {
  it("январь → декабрь прошлого года", () => {
    expect(previousMonth("2026-01-15")).toBe("2025-12");
    expect(previousMonth("2026-10-01")).toBe("2026-09");
  });
  it("окно последней недели месяца", () => {
    expect(mayBeLastWorkingDay("2026-10-14")).toBe(false);
    expect(mayBeLastWorkingDay("2026-10-30")).toBe(true);
    expect(mayBeLastWorkingDay("2026-02-22")).toBe(true);
  });
});
