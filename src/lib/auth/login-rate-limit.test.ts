import { describe, expect, it } from "vitest";
import { clientKey, createLimiter } from "./login-rate-limit";

describe("лимит попыток входа", () => {
  it("десять в минуту проходят, одиннадцатая — нет", () => {
    const l = createLimiter(10, 60_000);
    for (let i = 0; i < 10; i++) expect(l.allow("1.2.3.4", 1_000 + i)).toBe(true);
    expect(l.allow("1.2.3.4", 2_000)).toBe(false);
  });

  it("через минуту окно открывается заново", () => {
    const l = createLimiter(2, 60_000);
    expect(l.allow("a", 0)).toBe(true);
    expect(l.allow("a", 1)).toBe(true);
    expect(l.allow("a", 2)).toBe(false);
    expect(l.allow("a", 60_000)).toBe(true);
  });

  it("разные адреса не мешают друг другу", () => {
    const l = createLimiter(1, 60_000);
    expect(l.allow("a", 0)).toBe(true);
    expect(l.allow("b", 0)).toBe(true);
    expect(l.allow("a", 1)).toBe(false);
  });

  it("ключ — первый адрес из x-forwarded-for, иначе x-real-ip, иначе общий", () => {
    expect(clientKey(new Headers({ "x-forwarded-for": "9.9.9.9, 10.0.0.1" }))).toBe("9.9.9.9");
    expect(clientKey(new Headers({ "x-real-ip": "8.8.8.8" }))).toBe("8.8.8.8");
    expect(clientKey(new Headers())).toBe("unknown");
  });
});
