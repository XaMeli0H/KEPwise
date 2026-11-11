import { describe, expect, it } from "vitest";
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
});
