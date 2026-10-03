// Режим выбора: запись в историю одна, сколько бы списков ни держало хук
// (на ПК список страницы под xl:hidden и колонка — два экземпляра).
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useBulkSelection } from "./bulk-select";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe("useBulkSelection — история", () => {
  it("два экземпляра → одна запись pushState и общий режим", () => {
    const before = window.history.length;
    const a = renderHook(() => useBulkSelection("employee"));
    const b = renderHook(() => useBulkSelection("employee"));
    act(() => a.result.current.enter());
    expect(a.result.current.active).toBe(true);
    expect(b.result.current.active).toBe(true);
    expect(window.history.length - before).toBe(1);
    expect((window.history.state as { kwBulk?: boolean } | null)?.kwBulk).toBe(true);
    act(() => a.result.current.exit());
    expect(b.result.current.active).toBe(false);
  });
});
