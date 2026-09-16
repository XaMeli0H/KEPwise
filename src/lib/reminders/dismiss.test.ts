import { describe, it, expect } from "vitest";
import { DISMISS_DAYS, dismissExpiresOn, isDismissible, applyDismissals } from "./dismiss";
import type { Reminder } from "./query";

const rem = (over: Partial<Reminder> = {}): Reminder => ({
  key: "birthday-e1",
  category: "birthday",
  title: "Oleksii Sivodin",
  detail: "1993-09-23",
  href: "/employees/e1",
  severity: "yellow",
  actionRequired: false,
  ...over,
});

describe("isDismissible", () => {
  it("скрыть можно то, что «для информации»", () => {
    expect(isDismissible(rem())).toBe(true);
  });

  it("то, что требует действия, скрыть нельзя: просроченный TÜV не прячут крестиком", () => {
    expect(isDismissible(rem({ category: "service", actionRequired: true }))).toBe(false);
  });
});

describe("dismissExpiresOn", () => {
  it("отметка живёт дольше окна дней рождения, но меньше года", () => {
    // окно показа дня рождения — 7 дней до даты; отметка должна пережить его
    // целиком и истечь задолго до следующего года, иначе поздравление пропадёт.
    expect(DISMISS_DAYS).toBeGreaterThan(30);
    expect(DISMISS_DAYS).toBeLessThan(300);
  });

  it("считает дату от «сегодня» организации, не от UTC", () => {
    expect(dismissExpiresOn("2026-09-16")).toBe("2026-11-15");
  });

  it("переходит через конец года", () => {
    expect(dismissExpiresOn("2026-12-01")).toBe("2027-01-30");
  });
});

describe("applyDismissals", () => {
  const today = "2026-09-16";

  it("убирает скрытое и оставляет остальное", () => {
    const out = applyDismissals(
      [rem(), rem({ key: "birthday-e2", title: "Diana-Maria Stihari" })],
      [{ reminder_key: "birthday-e1", expires_on: "2026-11-15" }],
      today,
    );
    expect(out.map((r) => r.key)).toEqual(["birthday-e2"]);
  });

  it("истёкшая отметка не прячет: на следующий год поздравление приходит снова", () => {
    const out = applyDismissals(
      [rem()],
      [{ reminder_key: "birthday-e1", expires_on: "2026-09-15" }],
      today,
    );
    expect(out.map((r) => r.key)).toEqual(["birthday-e1"]);
  });

  it("отметка, истекающая сегодня, ещё действует", () => {
    const out = applyDismissals([rem()], [{ reminder_key: "birthday-e1", expires_on: today }], today);
    expect(out).toEqual([]);
  });

  it("без отметок список не меняется", () => {
    const list = [rem()];
    expect(applyDismissals(list, [], today)).toEqual(list);
  });
});
