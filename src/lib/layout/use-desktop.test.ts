// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDesktopLayout } from "./use-desktop";

describe("useDesktopLayout", () => {
  afterEach(() => {
    delete (window as unknown as { matchMedia?: unknown }).matchMedia;
    document.documentElement.removeAttribute("data-pad");
  });

  it("без matchMedia (jsdom) — телефон", () => {
    expect(renderHook(() => useDesktopLayout()).result.current).toBe(false);
  });

  it("окно от 1024 — ПК", () => {
    window.matchMedia = vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList);
    expect(renderHook(() => useDesktopLayout()).result.current).toBe(true);
  });

  it("планшет (data-pad) при узком окне — тоже ПК", () => {
    window.matchMedia = vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as MediaQueryList);
    document.documentElement.setAttribute("data-pad", "");
    expect(renderHook(() => useDesktopLayout()).result.current).toBe(true);
  });
});
