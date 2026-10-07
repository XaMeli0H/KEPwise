// @vitest-environment node
// Proxy в «Все локации» (07.10) — первый слой защиты от записи: при метке
// пускает только пути общего режима, остальное ведёт на «Выбери локацию».
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const session = vi.hoisted(() => ({
  userId: "u1" as string | null,
  refreshed: false,
}));

vi.mock("@/lib/supabase/middleware", () => ({
  updateSession: async (request: NextRequest) => {
    const response = NextResponse.next({ request });
    if (session.refreshed) response.cookies.set("sb-token", "fresh", { path: "/", httpOnly: true });
    return { response, userId: session.userId, authError: false };
  },
}));

import { proxy } from "./proxy";

const req = (path: string, init: { method?: string; scope?: string } = {}) =>
  new NextRequest(new URL(path, "http://localhost:3000"), {
    method: init.method ?? "GET",
    headers: init.scope ? { cookie: `kepwise-scope=${init.scope}` } : {},
  });

beforeEach(() => {
  session.userId = "u1";
  session.refreshed = false;
});

describe("proxy и метка «Все локации»", () => {
  it("страница по депо при метке — на «Выбери локацию» с путём и query", async () => {
    const res = await proxy(req("/worktime?week=2026-W41", { scope: "all" }));
    expect(res.status).toBe(307);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/locations/pick");
    expect(loc.searchParams.get("next")).toBe("/worktime?week=2026-W41");
  });

  it("HEAD — так же, как GET", async () => {
    const res = await proxy(req("/fleet/abc", { method: "HEAD", scope: "all" }));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/locations/pick");
  });

  it("путь общего режима при метке — пропускает", async () => {
    for (const path of ["/fleet", "/employees", "/reports/headcount", "/locations/pick", "/tools"]) {
      const res = await proxy(req(path, { scope: "all" }));
      expect(res.headers.get("location"), path).toBeNull();
    }
  });

  it("POST (server action) не трогает — его держат гарды прав", async () => {
    const res = await proxy(req("/worktime", { method: "POST", scope: "all" }));
    expect(res.headers.get("location")).toBeNull();
  });

  it("без метки или с другим значением — как раньше", async () => {
    expect((await proxy(req("/worktime"))).headers.get("location")).toBeNull();
    expect((await proxy(req("/worktime", { scope: "x" }))).headers.get("location")).toBeNull();
  });

  it("без сессии — сначала вход, метка не важна", async () => {
    session.userId = null;
    const res = await proxy(req("/worktime", { scope: "all" }));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });

  it("обновлённые куки сессии едут и в переходе на «Выбери локацию»", async () => {
    session.refreshed = true;
    const res = await proxy(req("/worktime", { scope: "all" }));
    expect(res.cookies.get("sb-token")?.value).toBe("fresh");
  });
});
