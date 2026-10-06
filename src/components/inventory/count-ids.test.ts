import { describe, expect, it } from "vitest";
import { isRepeatAnswer, newClientId, parseQty } from "./count-ids";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("newClientId", () => {
  it("uuid v4, который пропустит проверка действий", () => {
    expect(newClientId()).toMatch(UUID_V4);
  });

  it("без crypto.randomUUID (телефон по адресу локальной сети) — тоже uuid v4", () => {
    const original = globalThis.crypto.randomUUID;
    Object.defineProperty(globalThis.crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      const a = newClientId();
      const b = newClientId();
      expect(a).toMatch(UUID_V4);
      expect(a).not.toBe(b);
    } finally {
      Object.defineProperty(globalThis.crypto, "randomUUID", { value: original, configurable: true });
    }
  });
});

describe("parseQty", () => {
  it("целые и дробные с запятой или точкой", () => {
    expect(parseQty("12")).toBe(12);
    expect(parseQty(" 2,5 ")).toBe(2.5);
    expect(parseQty("0.25")).toBe(0.25);
    expect(parseQty("0")).toBe(0);
  });

  it("пусто, минус, буквы, три знака после запятой — null", () => {
    for (const raw of ["", " ", "-1", "abc", "1,234", "1e3", "1.2.3"]) expect(parseQty(raw)).toBeNull();
  });
});

describe("isRepeatAnswer", () => {
  const me = "u-me";
  const ctx = { linePlaceId: "p1", userId: me, recountMode: false };
  const eff = (over: Partial<{ counted_qty: number; found_place_id: string | null; counted_by: string | null; is_recount: boolean }> = {}) => ({
    counted_qty: 1,
    found_place_id: null,
    counted_by: me,
    is_recount: false,
    ...over,
  });

  it("второй тап «На месте» по своей же отметке — повтор", () => {
    expect(isRepeatAnswer(eff(), { qty: 1, foundPlaceId: null }, ctx)).toBe(true);
    // строка обхода: база пишет найденное место = место строки — то же «на месте»
    expect(isRepeatAnswer(eff({ found_place_id: "p1" }), { qty: 1, foundPlaceId: null }, ctx)).toBe(true);
    expect(isRepeatAnswer(eff({ counted_qty: 0 }), { qty: 0, foundPlaceId: null }, ctx)).toBe(true);
  });

  it("другой ответ, другое место, чужая отметка или её нет — не повтор", () => {
    expect(isRepeatAnswer(null, { qty: 1, foundPlaceId: null }, ctx)).toBe(false);
    expect(isRepeatAnswer(eff(), { qty: 0, foundPlaceId: null }, ctx)).toBe(false);
    expect(isRepeatAnswer(eff(), { qty: 1, foundPlaceId: "p2" }, ctx)).toBe(false);
    expect(isRepeatAnswer(eff({ found_place_id: "p2" }), { qty: 1, foundPlaceId: "p3" }, ctx)).toBe(false);
    expect(isRepeatAnswer(eff({ counted_by: "u-other" }), { qty: 1, foundPlaceId: null }, ctx)).toBe(false);
  });

  it("пересчёт заново: старая отметка без is_recount — не повтор, новая с ним — повтор", () => {
    const rc = { ...ctx, recountMode: true };
    expect(isRepeatAnswer(eff(), { qty: 1, foundPlaceId: null }, rc)).toBe(false);
    expect(isRepeatAnswer(eff({ is_recount: true }), { qty: 1, foundPlaceId: null }, rc)).toBe(true);
  });
});
