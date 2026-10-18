import { describe, expect, it } from "vitest";
import { isExpectedObserverDenial } from "./read-denied";

const observer = { isPlatformAdmin: true, observerMode: true, supportMode: false };
const forbidden = { message: "forbidden", code: "42501" };

describe("отказ базы платформенному наблюдателю — не ошибка", () => {
  it("наблюдатель без сеанса поддержки получил forbidden — ожидаемо", () => {
    expect(isExpectedObserverDenial(observer, forbidden)).toBe(true);
    expect(isExpectedObserverDenial(observer, { message: "forbidden" })).toBe(true);
  });

  it("с открытым сеансом поддержки отказ — уже сбой", () => {
    expect(isExpectedObserverDenial({ ...observer, supportMode: true }, forbidden)).toBe(false);
  });

  it("обычный сотрудник с отказом — сбой, его не глушим", () => {
    expect(isExpectedObserverDenial({ isPlatformAdmin: false, observerMode: false, supportMode: false }, forbidden)).toBe(false);
    expect(isExpectedObserverDenial(null, forbidden)).toBe(false);
  });

  it("другая ошибка у наблюдателя — сбой", () => {
    expect(isExpectedObserverDenial(observer, { message: "canceling statement due to statement timeout", code: "57014" })).toBe(false);
  });
});
