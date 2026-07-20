import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useDelayedClose } from "./use-delayed-close";

afterEach(() => {
  vi.useRealTimers();
});

describe("useDelayedClose", () => {
  it("starts in the given initial phase", () => {
    const opened = renderHook(() => useDelayedClose("open"));
    expect(opened.result.current.phase).toBe("open");
    const closed = renderHook(() => useDelayedClose("closed"));
    expect(closed.result.current.phase).toBe("closed");
  });

  it("open() switches to open", () => {
    const { result } = renderHook(() => useDelayedClose("closed"));
    act(() => result.current.open());
    expect(result.current.phase).toBe("open");
  });

  it("close() держит слой смонтированным (closing) и убирает после задержки", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useDelayedClose("open", 400));
    act(() => result.current.close());
    // Ещё в DOM — глотает «призрачный» второй клик iOS.
    expect(result.current.phase).toBe("closing");
    act(() => {
      vi.advanceTimersByTime(399);
    });
    expect(result.current.phase).toBe("closing");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.phase).toBe("closed");
  });

  it("open() во время closing отменяет отложенное закрытие", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useDelayedClose("open", 400));
    act(() => result.current.close());
    act(() => result.current.open());
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.phase).toBe("open");
  });

  it("повторный close() в фазе closing ничего не ломает", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useDelayedClose("open", 400));
    act(() => result.current.close());
    act(() => {
      vi.advanceTimersByTime(200);
    });
    act(() => result.current.close());
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current.phase).toBe("closed");
  });
});
