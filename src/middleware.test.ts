import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const updateSession = vi.fn();
vi.mock("@/lib/supabase/middleware", () => ({
  updateSession: (r: NextRequest) => updateSession(r),
}));

const { middleware } = await import("./middleware");

function req(path: string) {
  return new NextRequest(new URL(`http://localhost${path}`));
}

describe("middleware", () => {
  beforeEach(() => updateSession.mockReset());

  it("без сессии уводит на /login с next", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
    const res = await middleware(req("/fleet"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost/login?next=%2Ffleet");
  });

  it("с пользователем пропускает и зовёт Auth один раз", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: "u1", authError: false });
    const res = await middleware(req("/fleet"));
    expect(res.status).toBe(200);
    expect(updateSession).toHaveBeenCalledTimes(1);
  });

  it("ошибка Auth (GoTrue 500 под нагрузкой) — пропускает, не выкидывает на /login", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: true });
    const res = await middleware(req("/fleet"));
    expect(res.status).toBe(200);
  });

  it("публичный путь отдаёт ответ updateSession без редиректа", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
    const res = await middleware(req("/login"));
    expect(res.status).toBe(200);
  });

  it("/loginXXX не публичный", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
    const res = await middleware(req("/loginXXX"));
    expect(res.status).toBe(307);
  });

  it("статика и /api минуют updateSession", async () => {
    await middleware(req("/_next/static/x.js"));
    await middleware(req("/api/anything"));
    expect(updateSession).not.toHaveBeenCalled();
  });
});
