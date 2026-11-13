import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const updateSession = vi.fn();
vi.mock("@/lib/supabase/middleware", () => ({
  updateSession: (r: NextRequest) => updateSession(r),
}));

const { proxy } = await import("./proxy");

function req(path: string) {
  return new NextRequest(new URL(`http://localhost${path}`));
}

describe("proxy", () => {
  beforeEach(() => updateSession.mockReset());

  it("без сессии уводит на /login с next", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
    const res = await proxy(req("/fleet"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost/login?next=%2Ffleet");
  });

  it("без сессии query не теряется: уходит внутрь next, а у /login своих параметров нет", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
    const res = await proxy(req("/chat?company=abc"));
    expect(res.headers.get("location")).toBe("http://localhost/login?next=%2Fchat%3Fcompany%3Dabc");
  });

  it("с пользователем пропускает и зовёт Auth один раз", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: "u1", authError: false });
    const res = await proxy(req("/fleet"));
    expect(res.status).toBe(200);
    expect(updateSession).toHaveBeenCalledTimes(1);
  });

  it("ошибка Auth (GoTrue 500 под нагрузкой) — пропускает, не выкидывает на /login", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: true });
    const res = await proxy(req("/fleet"));
    expect(res.status).toBe(200);
  });

  it("публичный путь отдаёт ответ updateSession без редиректа", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
    const res = await proxy(req("/login"));
    expect(res.status).toBe(200);
  });

  it("ссылки из писем открываются без сессии (другое устройство) — без ухода на /login", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
    for (const path of ["/auth/callback", "/auth/reset", "/auth/email-change?token_hash=h&type=email_change"]) {
      expect((await proxy(req(path))).status).toBe(200);
    }
  });

  it("/auth/email-changeXXX не публичный", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
    expect((await proxy(req("/auth/email-changeXXX"))).status).toBe(307);
  });

  it("/loginXXX не публичный", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
    const res = await proxy(req("/loginXXX"));
    expect(res.status).toBe(307);
  });

  it("статика и /api минуют updateSession", async () => {
    await proxy(req("/_next/static/x.js"));
    await proxy(req("/api/anything"));
    expect(updateSession).not.toHaveBeenCalled();
  });

  it("короткая ссылка QR /I/<КОД> — 308 на /i/<КОД> без похода в Auth", async () => {
    const res = await proxy(req("/I/7KM2QX9A"));
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe("http://localhost/i/7KM2QX9A");
    expect(updateSession).not.toHaveBeenCalled();
  });

  it("/i/<код> строчной не уводится по кругу: без сессии — на /login с next", async () => {
    updateSession.mockResolvedValue({ response: NextResponse.next(), userId: null, authError: false });
    const res = await proxy(req("/i/7KM2QX9A"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost/login?next=%2Fi%2F7KM2QX9A");
  });
});
