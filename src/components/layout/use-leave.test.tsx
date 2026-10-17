// useLeave: форма закрывается шагом назад, а не новым адресом (17.10).
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const back = vi.fn();
const replace = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ back, replace, refresh, push: vi.fn() }),
}));

const { useLeave, registerShellRefresh } = await import("./use-leave");

function setNavigation(nav: unknown) {
  Object.defineProperty(window, "navigation", { configurable: true, value: nav });
}
/** Navigation API: текущая запись второй, под ней — `prev`. */
function withPrevious(prev: string | null) {
  setNavigation({ canGoBack: prev !== null, currentEntry: { index: 1 }, entries: () => [{ url: prev }, { url: window.location.href }] });
}

afterEach(() => {
  back.mockClear();
  replace.mockClear();
  refresh.mockClear();
  setNavigation(undefined);
});

describe("useLeave", () => {
  it("back: история есть — шаг назад, а после него перечитать экран (не replace)", () => {
    withPrevious(`${window.location.origin}/workshop/repairs?stage=new`);
    const { result } = renderHook(() => useLeave());
    result.current.back("/workshop/repairs", { refresh: true });
    expect(back).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("back: перечитывает устойчивым refresh оболочки, если она его дала", () => {
    withPrevious(`${window.location.origin}/employees/1`);
    const shell = vi.fn();
    const off = registerShellRefresh(shell);
    const { result } = renderHook(() => useLeave());
    result.current.back("/employees/1", { refresh: true });
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(shell).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
    off();
  });

  it("back: под формой экран входа — не туда, а заменой на запасной экран", () => {
    withPrevious(`${window.location.origin}/login?next=%2Fworkshop%2Frepairs%3Fnew%3D1`);
    const { result } = renderHook(() => useLeave());
    result.current.back("/workshop/repairs");
    expect(back).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith("/workshop/repairs", { scroll: false });
  });

  it("back: истории нет (ссылка из письма) — замена адреса", () => {
    const { result } = renderHook(() => useLeave());
    result.current.back("/fleet/1");
    expect(back).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith("/fleet/1", { scroll: false });
  });

  it("to: сохранение открывает новую запись вместо формы", () => {
    const { result } = renderHook(() => useLeave());
    result.current.to("/workshop/repairs/r1");
    expect(replace).toHaveBeenCalledWith("/workshop/repairs/r1");
    expect(back).not.toHaveBeenCalled();
  });

  it("backTo: шаг назад, затем экран под формой получает адрес с отметкой", () => {
    withPrevious(`${window.location.origin}/fleet/1`);
    const { result } = renderHook(() => useLeave());
    result.current.backTo("/fleet/1?tank=pending");
    expect(back).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(replace).toHaveBeenCalledWith("/fleet/1?tank=pending", { scroll: false });
  });

  it("returnTo без Navigation API — запасной путь: to по умолчанию, backTo по просьбе", () => {
    const { result } = renderHook(() => useLeave());
    result.current.returnTo("/fleet/1?held=1");
    expect(replace).toHaveBeenCalledWith("/fleet/1?held=1");
    replace.mockClear();
    Object.defineProperty(window.history, "length", { configurable: true, value: 3 });
    result.current.returnTo("/complaints", { unknown: "backTo" });
    expect(back).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new PopStateEvent("popstate")); // снять слушатель шага назад
    expect(replace).toHaveBeenCalledWith("/complaints", { scroll: false });
    Object.defineProperty(window.history, "length", { configurable: true, value: 1 });
  });

  it("слушатель после шага назад одноразовый: следующий «назад» ничего не перечитывает", () => {
    withPrevious(`${window.location.origin}/cards/registry`);
    const { result } = renderHook(() => useLeave());
    result.current.back("/cards/registry", { refresh: true });
    window.dispatchEvent(new PopStateEvent("popstate"));
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
