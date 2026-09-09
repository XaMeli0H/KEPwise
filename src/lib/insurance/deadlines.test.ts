import { describe, expect, it } from "vitest";
import {
  daysBetween,
  noticeDeadline,
  policyDeadlines,
  type PolicyDeadlineInput,
} from "./deadlines";

const policy = (over: Partial<PolicyDeadlineInput> = {}): PolicyDeadlineInput => ({
  expires_on: null,
  main_due_on: null,
  notice_months: null,
  status: "active",
  ...over,
});

describe("noticeDeadline", () => {
  it("отматывает месяцы по календарю", () => {
    expect(noticeDeadline(policy({ main_due_on: "2026-12-01", notice_months: 3 }))).toBe(
      "2026-09-01",
    );
  });

  it("переходит через новый год", () => {
    expect(noticeDeadline(policy({ main_due_on: "2027-02-15", notice_months: 3 }))).toBe(
      "2026-11-15",
    );
  });

  it("прижимает к последнему дню короткого месяца", () => {
    // Три месяца до 31 мая — это 28 февраля, а не «31 февраля».
    expect(noticeDeadline(policy({ main_due_on: "2026-05-31", notice_months: 3 }))).toBe(
      "2026-02-28",
    );
  });

  it("учитывает високосный февраль", () => {
    expect(noticeDeadline(policy({ main_due_on: "2028-05-31", notice_months: 3 }))).toBe(
      "2028-02-29",
    );
  });

  it("молчит без годовой даты или срока расторжения", () => {
    expect(noticeDeadline(policy({ notice_months: 3 }))).toBeNull();
    expect(noticeDeadline(policy({ main_due_on: "2026-12-01" }))).toBeNull();
    expect(noticeDeadline(policy({ main_due_on: "2026-12-01", notice_months: 0 }))).toBeNull();
  });
});

describe("daysBetween", () => {
  it("считает дни вперёд и назад", () => {
    expect(daysBetween("2026-09-09", "2026-09-19")).toBe(10);
    expect(daysBetween("2026-09-09", "2026-09-01")).toBe(-8);
  });

  it("не спотыкается о переход на летнее время", () => {
    // В Германии часы переводят 25 октября — суток всё равно 31.
    expect(daysBetween("2026-10-01", "2026-11-01")).toBe(31);
  });
});

describe("policyDeadlines", () => {
  const today = "2026-09-09";

  it("предупреждает об истечении за два месяца", () => {
    const out = policyDeadlines(policy({ expires_on: "2026-10-20" }), today);
    expect(out).toEqual([
      { kind: "expiry", date: "2026-10-20", daysLeft: 41, severity: "yellow" },
    ]);
  });

  it("молчит, пока до истечения далеко", () => {
    expect(policyDeadlines(policy({ expires_on: "2027-05-01" }), today)).toEqual([]);
  });

  it("просроченный полис — красным", () => {
    const [d] = policyDeadlines(policy({ expires_on: "2026-09-01" }), today);
    expect(d.severity).toBe("red");
    expect(d.daysLeft).toBe(-8);
  });

  it("напоминает о сроке расторжения за месяц", () => {
    // Hauptfälligkeit 01.12, расторгнуть за 3 месяца → крайний день 01.09… уже
    // прошёл. Берём продление в январе: крайний день 15.10.
    const out = policyDeadlines(
      policy({ main_due_on: "2027-01-15", notice_months: 3 }),
      "2026-09-20",
    );
    expect(out).toEqual([{ kind: "notice", date: "2026-10-15", daysLeft: 25, severity: "yellow" }]);
  });

  it("за неделю до срока расторжения — красным", () => {
    const [d] = policyDeadlines(
      policy({ main_due_on: "2027-01-15", notice_months: 3 }),
      "2026-10-10",
    );
    expect(d.severity).toBe("red");
  });

  it("об упущенном сроке расторжения не напоминает", () => {
    // Сделать уже нечего, а строка висела бы в ленте до самого продления.
    expect(
      policyDeadlines(policy({ main_due_on: "2027-01-15", notice_months: 3 }), "2026-10-16"),
    ).toEqual([]);
  });

  it("расторгнутый и истёкший полис молчат", () => {
    const soon = { expires_on: "2026-09-20", main_due_on: "2027-01-15", notice_months: 3 };
    expect(policyDeadlines(policy({ ...soon, status: "cancelled" }), today)).toEqual([]);
    expect(policyDeadlines(policy({ ...soon, status: "expired" }), today)).toEqual([]);
  });

  it("оба срока разом, когда так и есть", () => {
    const out = policyDeadlines(
      policy({ expires_on: "2026-10-01", main_due_on: "2027-01-01", notice_months: 3 }),
      "2026-09-25",
    );
    expect(out.map((d) => d.kind)).toEqual(["expiry", "notice"]);
  });
});
