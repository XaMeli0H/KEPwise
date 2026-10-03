// Режим выбора: запись в историю одна, сколько бы списков ни держало хук
// (на ПК список страницы под xl:hidden и колонка — два экземпляра), и только
// на корне раздела — иначе pushState колонки на карточке обрывал router.replace
// из шторки перевода (D1, 04.10).
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

let pathname = "/employees";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
}));

const { startBulkSelection, useBulkSelection } = await import("./bulk-select");

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  pathname = "/employees";
  // jsdom держит history.state между тестами — метка kwBulk не должна утекать в следующий.
  window.history.replaceState(null, "", window.location.href);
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

  it("на карточке режим включается без записи в историю; запись — когда адрес стал корнем раздела (D1)", () => {
    const push = vi.spyOn(window.history, "pushState");
    pathname = "/employees/abc";
    const hook = renderHook(() => useBulkSelection("employee"));
    // «Выбрать несколько» из шторки: режим включён, Next ещё ждёт replace("/employees").
    act(() => startBulkSelection("employee", ["abc"]));
    expect(hook.result.current.active).toBe(true);
    expect(hook.result.current.ids).toEqual(["abc"]);
    expect(push).not.toHaveBeenCalled();
    // Навигация дошла: теперь «назад» должен снимать режим, а не уводить со страницы.
    pathname = "/employees";
    hook.rerender();
    expect(push).toHaveBeenCalledTimes(1);
    expect(push.mock.calls[0][0]).toEqual({ kwBulk: true });
    push.mockRestore();
  });
});
