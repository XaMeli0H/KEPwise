import { describe, expect, it } from "vitest";
import { parseSavedScroll, scrollReached, scrollStorageKey } from "./scroll-keep";

describe("место прокрутки списка (B4)", () => {
  it("ключ — адрес с фильтрами; порядок параметров и пустые не важны", () => {
    const a = scrollStorageKey("/fuel/audit", "?preset=month&anchor=2026-09-01&tab=checked");
    expect(a).toBe(scrollStorageKey("/fuel/audit", "tab=checked&anchor=2026-09-01&preset=month&kind="));
    expect(a.startsWith("kw-scroll:/fuel/audit?")).toBe(true);
  });

  it("другая вкладка или период — другое место", () => {
    expect(scrollStorageKey("/fuel/audit", "?tab=open")).not.toBe(scrollStorageKey("/fuel/audit", "?tab=checked"));
    expect(scrollStorageKey("/fuel/audit", "")).toBe("kw-scroll:/fuel/audit");
  });

  it("сохранённое значение: мусор, ноль и минус — восстанавливать нечего", () => {
    expect(parseSavedScroll("812.6")).toBe(813);
    expect(parseSavedScroll(null)).toBeNull();
    expect(parseSavedScroll("0")).toBeNull();
    expect(parseSavedScroll("-5")).toBeNull();
    expect(parseSavedScroll("abc")).toBeNull();
  });

  it("дошли — с допуском в пару пикселей; список ещё короче — нет", () => {
    expect(scrollReached(799, 800)).toBe(true);
    expect(scrollReached(400, 800)).toBe(false);
  });
});
