// Публичное демо (212): кто считается демо и чем отвечает гард.
import { describe, expect, it } from "vitest";
import { ActionError } from "@/lib/actions/action-error";
import { assertNotDemo, isDemoSession } from "./guard";
import { isDemoEmail } from "./constants";
import { demoPasswordFor } from "./login-server";

describe("isDemoEmail", () => {
  it("посетитель — в любом регистре и с пробелами", () => {
    expect(isDemoEmail("demo@kepwise.invalid")).toBe(true);
    expect(isDemoEmail("  DEMO@kepwise.INVALID ")).toBe(true);
  });
  it("остальные — нет, в том числе заглушка-владелец и пустое", () => {
    expect(isDemoEmail("demo-owner@kepwise.invalid")).toBe(false);
    expect(isDemoEmail("demo@kepwise.de")).toBe(false);
    expect(isDemoEmail(null)).toBe(false);
    expect(isDemoEmail(undefined)).toBe(false);
  });
});

describe("isDemoSession / assertNotDemo", () => {
  it("демо-компания в сессии — демо для любого (и для поддержки платформы)", () => {
    const s = { email: "host@kepwise.de", organization: { is_demo: true } };
    expect(isDemoSession(s)).toBe(true);
    expect(() => assertNotDemo(s)).toThrow(ActionError);
  });
  it("посетитель без активной организации — тоже демо", () => {
    expect(isDemoSession({ email: "demo@kepwise.invalid", organization: null })).toBe(true);
  });
  it("живая фирма — не демо, гард молчит", () => {
    const s = { email: "chef@firma.de", organization: { is_demo: false } };
    expect(isDemoSession(s)).toBe(false);
    expect(() => assertNotDemo(s)).not.toThrow();
    expect(isDemoSession(null)).toBe(false);
  });
  it("отказ доезжает до клиента кодом словаря (digest)", () => {
    try {
      assertNotDemo({ organization: { is_demo: true } });
      expect.unreachable();
    } catch (e) {
      expect((e as ActionError).digest).toBe("errDemoRestricted");
    }
  });
});

describe("demoPasswordFor — пароль посетителя на минуту", () => {
  const at = new Date("2026-09-29T10:15:20Z");
  it("в пределах минуты один и тот же: двое одновременно не перебивают друг друга", () => {
    expect(demoPasswordFor("k", at)).toBe(demoPasswordFor("k", new Date("2026-09-29T10:15:59Z")));
  });
  it("со сменой минуты или ключа — другой, длина 32", () => {
    expect(demoPasswordFor("k", at)).not.toBe(demoPasswordFor("k", new Date("2026-09-29T10:16:00Z")));
    expect(demoPasswordFor("k", at)).not.toBe(demoPasswordFor("other", at));
    expect(demoPasswordFor("k", at)).toHaveLength(32);
  });
});
