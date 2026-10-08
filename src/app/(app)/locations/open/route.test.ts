// /locations/open и /locations/pick/reset — переход относительным адресом (07.10).
// Под `next start` `request.url` несёт хост сервера (localhost): абсолютный
// Location уводил человека с 127.0.0.1 или с телефона по адресу в сети на
// localhost — без сессии, на вход (найдено браузерной проверкой задачи 12).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { SessionContext } from "@/types/database";

let session: SessionContext | null = null;
vi.mock("@/lib/auth/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/session")>()),
  getSessionContext: async () => session,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const { GET: open } = await import("./route");
const { GET: reset, POST: resetQuiet } = await import("../pick/reset/route");

const req = (path: string, headers?: Record<string, string>) =>
  new NextRequest(`http://localhost:3200${path}`, { headers });

beforeEach(() => {
  session = {
    userId: "u1",
    organization: { id: "H" },
    depots: [
      { id: "H", name: "", isHead: true },
      { id: "S", name: "Süd", isHead: false },
    ],
    membership: { is_owner: false, module_access: { fleet: "edit" } },
    isPlatformAdmin: false,
    observerMode: false,
  } as unknown as SessionContext;
});

describe("/locations/open", () => {
  it("своё депо — 303 на путь без хоста, метка снята, локация поставлена", async () => {
    const res = await open(req(`/locations/open?org=S&to=${encodeURIComponent("/fleet/v1?tab=docs")}`));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/fleet/v1?tab=docs");
    const cookies = res.headers.getSetCookie().join("\n");
    expect(cookies).toMatch(/kepwise-scope=;/);
    expect(cookies).toMatch(/kepwise-active-org=S;/);
  });

  it("не-ASCII в пути процент-кодируется (иначе заголовок не встанет)", async () => {
    const res = await open(req(`/locations/open?org=S&to=${encodeURIComponent("/employees?q=Ștefan")}`));
    expect(res.headers.get("location")).toBe("/employees?q=%C8%98tefan");
  });

  it("чужой адрес в to — домой, тоже без хоста", async () => {
    const res = await open(req(`/locations/open?org=S&to=${encodeURIComponent("//evil.com")}`));
    expect(res.headers.get("location")).toBe("/fleet");
  });

  it("обход через нормализацию (`/.//`, `/a/..//`, `%2e`) — домой, Location своего сайта (08.10)", async () => {
    for (const to of ["/.//evil.com//attacker.example/x", "/a/..//evil.com", "/%2e//evil.com", "/.%2F/evil.com"]) {
      const res = await open(req(`/locations/open?org=S&to=${encodeURIComponent(to)}`));
      const loc = res.headers.get("location")!;
      expect(loc.startsWith("/") && !loc.startsWith("//"), `${to} → ${loc}`).toBe(true);
      expect(new URL(loc, "https://kepwise.de").origin).toBe("https://kepwise.de");
    }
  });

  it("чужое депо в обычном режиме — домой по правам, куки не трогаем (R4, не голый 404)", async () => {
    const res = await open(req("/locations/open?org=X&to=%2Ffleet%2Fv1"));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/fleet");
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("чужое депо в общем режиме — «Выбери локацию» с тем же путём, метка остаётся (R4)", async () => {
    session = {
      ...session!,
      scope: { all: true, eligible: true, orgIds: ["H", "S"], access: {} },
    } as unknown as SessionContext;
    const res = await open(req(`/locations/open?org=X&to=${encodeURIComponent("/fleet/v1?tab=docs")}`));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/locations/pick?next=${encodeURIComponent("/fleet/v1?tab=docs")}`);
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("чужое депо в общем режиме, to — служебный /locations/* или чужой хост — выбор с домашним путём", async () => {
    session = {
      ...session!,
      scope: { all: true, eligible: true, orgIds: ["H", "S"], access: {} },
    } as unknown as SessionContext;
    for (const to of ["/locations/open?org=S", "//evil.com"]) {
      const res = await open(req(`/locations/open?org=X&to=${encodeURIComponent(to)}`));
      expect(res.headers.get("location")).toBe(`/locations/pick?next=${encodeURIComponent("/fleet")}`);
    }
  });

  it("наблюдатель платформы — домой, куки не трогаем", async () => {
    session = { ...session!, observerMode: true } as unknown as SessionContext;
    const res = await open(req("/locations/open?org=S&to=%2Ffleet%2Fv1"));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).not.toContain("/fleet/v1");
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("переход с чужого сайта в обычном режиме — тот же путь, куки не трогаем (SG2)", async () => {
    const res = await open(
      req(`/locations/open?org=S&to=${encodeURIComponent("/fleet/v1")}`, { "sec-fetch-site": "cross-site" }),
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/fleet/v1");
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("переход с чужого сайта в общем режиме — «Выбери локацию» с тем же путём, метка остаётся (SG2)", async () => {
    session = {
      ...session!,
      scope: { all: true, eligible: true, orgIds: ["H", "S"], access: {} },
    } as unknown as SessionContext;
    const res = await open(
      req(`/locations/open?org=S&to=${encodeURIComponent("/fleet/v1?tab=docs")}`, { "sec-fetch-site": "cross-site" }),
    );
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/locations/pick?next=${encodeURIComponent("/fleet/v1?tab=docs")}`);
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("свой сайт, адресная строка и запрос без заголовка — переключаем, как раньше", async () => {
    for (const h of [{ "sec-fetch-site": "same-origin" }, { "sec-fetch-site": "none" }, undefined]) {
      const res = await open(req("/locations/open?org=S&to=%2Ffleet", h));
      expect(res.headers.get("location")).toBe("/fleet");
      expect(res.headers.getSetCookie().join("\n")).toMatch(/kepwise-active-org=S;/);
    }
  });

  it("чужой сайт и чужое депо — домой, куки не трогаем", async () => {
    const res = await open(req("/locations/open?org=X&to=%2Ffleet%2Fv1", { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/fleet");
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("без сессии — на вход с полным путём назад, без хоста", async () => {
    session = null;
    const res = await open(req("/locations/open?org=S&to=%2Ffleet"));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/login?next=${encodeURIComponent("/locations/open?org=S&to=%2Ffleet")}`);
  });
});

describe("/locations/pick/reset — обход через нормализацию", () => {
  it("next с `/.//чужой-хост` — на /tools, Location своего сайта", async () => {
    for (const next of ["/.//evil.com//attacker.example/x", "/a/..//evil.com", "/%2e//evil.com", "/.%2F/evil.com"]) {
      const res = await reset(req(`/locations/pick/reset?next=${encodeURIComponent(next)}`));
      const loc = res.headers.get("location")!;
      expect(loc.startsWith("/") && !loc.startsWith("//"), `${next} → ${loc}`).toBe(true);
      expect(new URL(loc, "https://kepwise.de").origin).toBe("https://kepwise.de");
    }
    const res = await reset(req(`/locations/pick/reset?next=${encodeURIComponent("/.//evil.com")}`));
    expect(res.headers.get("location")).toBe("/tools");
  });
});

describe("/locations/pick/reset", () => {
  it("снимает метку и ведёт на next без хоста", async () => {
    const res = await reset(req(`/locations/pick/reset?next=${encodeURIComponent("/scheduling?week=2026-W41")}`));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/scheduling?week=2026-W41");
    expect(res.headers.getSetCookie().join("\n")).toMatch(/kepwise-scope=;/);
  });
});

describe("/locations/pick/reset POST — тихое снятие протухшей метки (/qa 08.10, T2)", () => {
  it("204 без перехода, кука метки снята", async () => {
    const res = await resetQuiet();
    expect(res.status).toBe(204);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.getSetCookie().join("\n")).toMatch(/kepwise-scope=;/);
  });
});
