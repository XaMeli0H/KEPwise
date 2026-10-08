// Протухшая метка «Все локации» (/qa 08.10, T2): кука «all» пережила потерю
// второй локации и сама включала общий вид, когда доступ возвращали. Оболочка
// рисует этот компонент, когда сессия метку не приняла, — он один раз тихо
// снимает куку (POST /locations/pick/reset), без перехода.
import { readFileSync } from "node:fs";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StaleScopeReset } from "./stale-scope-reset";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("StaleScopeReset", () => {
  it("один POST на снятие метки, без перехода", () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(<StaleScopeReset />);
    rerender(<StaleScopeReset />);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/locations/pick/reset", expect.objectContaining({ method: "POST" }));
  });

  it("оболочка рисует его только при протухшей метке — из уже собранной сессии", () => {
    const src = readFileSync("src/app/(app)/layout.tsx", "utf8");
    expect(src).toMatch(/\{session\.staleScope && <StaleScopeReset \/>\}/);
  });
});
