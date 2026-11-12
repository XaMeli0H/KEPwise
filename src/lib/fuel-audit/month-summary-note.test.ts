import { describe, expect, it } from "vitest";
import { noteWasDropped } from "./month-actions";
import { closeResultNotice } from "./month-summary-note";

describe("closeResultNotice", () => {
  it("отказ с кодом — ошибка с этим кодом", () => {
    expect(closeResultNotice({ ok: false, error: "fuelSummaryNotClosed" })).toEqual({ kind: "error", code: "fuelSummaryNotClosed" });
  });
  it("отказ без кода — общий код ошибки", () => {
    expect(closeResultNotice({ ok: false })).toEqual({ kind: "error", code: "error" });
  });
  it("закрыто, но итог не сохранился — «missing»", () => {
    expect(closeResultNotice({ ok: true, summary: "missing" })).toEqual({ kind: "missing" });
  });
  it("закрыто с итогом, письмо не ушло — человеку ничего", () => {
    expect(closeResultNotice({ ok: true, summary: "saved", mail: "failed" })).toBeNull();
  });
  it("месяц уже закрыт, примечание не записано — «noteDropped»", () => {
    expect(closeResultNotice({ ok: true, noteDropped: true })).toEqual({ kind: "noteDropped" });
  });
  it("noteDropped сильнее «missing»: текст человека пропал — об этом и говорим", () => {
    expect(closeResultNotice({ ok: true, noteDropped: true, summary: "missing" })).toEqual({ kind: "noteDropped" });
  });
});

describe("noteWasDropped — решение действия без базы", () => {
  it("ничего не записано и примечание есть — потеряно", () => {
    expect(noteWasDropped(false, "  срочно  ")).toBe(true);
  });
  it("ничего не записано, примечания нет или одни пробелы — не потеряно", () => {
    expect(noteWasDropped(false, undefined)).toBe(false);
    expect(noteWasDropped(false, "")).toBe(false);
    expect(noteWasDropped(false, "   \n ")).toBe(false);
  });
  it("событие записано — примечание в нём, не потеряно", () => {
    expect(noteWasDropped(true, "срочно")).toBe(false);
  });
});
