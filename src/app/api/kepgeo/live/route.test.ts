// Сторож дефекта 6 (/qa 28.09): опрос экрана KEPgeo освежает `presence` только
// при `active=1`. Без ввода 10 минут экран шлёт `active=0`, и маршрут строку не
// трогает — иначе забытая на ночь вкладка держит человека «сейчас онлайн» в
// /platform/stats и фирму на шаге 30 с (решение владельца 28.09).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

let session: Partial<SessionContext> | null = null;
const upserts: unknown[] = [];

vi.mock("@/lib/auth/session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth/session")>();
  return { ...real, getSessionContext: async () => session };
});
let livePoints: unknown[] = [];
const liveCalls: unknown[] = [];
const statusCalls: boolean[] = [];
let flag: boolean | "error" = true;
vi.mock("@/lib/telematics/positions-query", () => ({
  kepgeoFlagRead: async () => flag,
  readKepgeoStatus: async (_org: string, withMessage: boolean) => (statusCalls.push(withMessage), { syncedAt: "2026-09-28T10:00:00Z", errorAt: null, status: "ok", serverNow: "2026-09-28T10:00:30Z" }),
  readKepgeoLive: async (org: unknown) => {
    liveCalls.push(org);
    return { points: livePoints, compositionSig: "1.1.abcd" };
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => ({
      upsert: async (row: unknown) => {
        upserts.push({ table, row });
        return { error: null };
      },
    }),
  }),
}));

const { GET } = await import("./route");

const member = (over: Partial<SessionContext> = {}): Partial<SessionContext> => ({
  userId: "u1",
  organization: { id: "org-1", timezone: "Europe/Berlin" } as SessionContext["organization"],
  company: null,
  isPlatformAdmin: false,
  membership: { is_owner: false, module_access: { kepgeo: "view" } } as unknown as SessionContext["membership"],
  billing: { accessLevel: "full" } as SessionContext["billing"],
  ...over,
});

const call = (query: string) => GET(new Request(`http://localhost/api/kepgeo/live?${query}`));

describe("/api/kepgeo/live — отметка зрителя только у активного", () => {
  beforeEach(() => {
    upserts.length = 0;
    session = member();
    flag = true;
  });

  it("active=1 — presence освежается путём /kepgeo", async () => {
    const r = await call("device=desktop&active=1");
    expect(r.status).toBe(200);
    expect(upserts).toHaveLength(1);
    expect(upserts[0]).toMatchObject({ table: "presence", row: { path: "/kepgeo", user_id: "u1" } });
  });

  it("active=0 — presence не трогаем, отпечаток свежести всё равно отдаём", async () => {
    const r = await call("device=desktop&active=0");
    expect(r.status).toBe(200);
    expect(upserts).toHaveLength(0);
    expect(((await r.json()) as { stamp?: string }).stamp).toContain("ok");
  });

  it("без параметра (вкладка со старым кодом) — тоже не зритель", async () => {
    await call("device=phone");
    expect(upserts).toHaveLength(0);
  });

  it("платформенный аккаунт не зритель даже при active=1", async () => {
    session = member({ isPlatformAdmin: true });
    await call("device=desktop&active=1");
    expect(upserts).toHaveLength(0);
  });
});

describe("/api/kepgeo/live — позиции, статус и состав без перерисовки страницы", () => {
  beforeEach(() => {
    upserts.length = 0;
    liveCalls.length = 0;
    statusCalls.length = 0;
    livePoints = [{ externalId: "veh_1", lat: 52.5, lon: 13.4, driverPhotoPath: "org-1/employees/e1/p.jpg", driverPhotoUrl: null }];
    session = member();
  });

  it("ответ несёт orgId, область, точки, статус и отпечаток состава", async () => {
    const r = await call("device=desktop&active=0");
    expect(r.status).toBe(200);
    expect(r.headers.get("Cache-Control")).toBe("no-store");
    const body = (await r.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      orgId: "org-1",
      scope: "org",
      compositionSig: "1.1.abcd",
      syncedAt: "2026-09-28T10:00:00Z",
      status: { status: "ok", serverNow: "2026-09-28T10:00:30Z" },
      points: [{ externalId: "veh_1", driverPhotoPath: "org-1/employees/e1/p.jpg" }],
    });
    expect(typeof body.stamp).toBe("string");
    // Точки читаются за активную организацию сессии — не за что-то из запроса.
    expect(liveCalls).toEqual([expect.objectContaining({ id: "org-1" })]);
  });

  it("подписанных ссылок в ответе нет — их подписывает страница", async () => {
    const text = await (await call("device=desktop&active=0")).text();
    expect(text).not.toMatch(/token=|\/object\/sign\//);
  });

  it("текст провайдера — только держателю «Телематика: изменять», как на странице", async () => {
    await call("device=desktop&active=0");
    session = member({ membership: { is_owner: false, module_access: { kepgeo: "view", telematics: "edit" } } as unknown as SessionContext["membership"] });
    await call("device=desktop&active=0");
    expect(statusCalls).toEqual([false, true]);
  });

  it("общий вид «Все локации» — scope=all", async () => {
    session = member({ scope: { all: true, eligible: true, viaHead: true, pick: false, orgIds: ["org-1", "org-2"], access: {} } as SessionContext["scope"] });
    const body = (await (await call("device=desktop&active=0")).json()) as { scope: string };
    expect(body.scope).toBe("all");
  });

  it("без сессии — 401, точки не читаются", async () => {
    session = null;
    const r = await call("device=desktop&active=1");
    expect(r.status).toBe(401);
    expect(liveCalls).toHaveLength(0);
  });

  it("без права KEPgeo — 403, точки не читаются", async () => {
    session = member({ membership: { is_owner: false, module_access: { fleet: "view" } } as unknown as SessionContext["membership"] });
    const r = await call("device=desktop&active=1");
    expect(r.status).toBe(403);
    expect(liveCalls).toHaveLength(0);
    expect(upserts).toHaveLength(0);
  });
});

describe("/api/kepgeo/live — сбой базы при чтении флага платформы", () => {
  beforeEach(() => {
    upserts.length = 0;
    session = member();
  });

  it("сбой базы — 503 (экран пропускает опрос), а не 403 (освободил бы карту)", async () => {
    flag = "error";
    const r = await call("device=desktop&active=1");
    expect(r.status).toBe(503);
    expect(upserts).toHaveLength(0);
  });

  it("флаг выключен — 403, как раньше", async () => {
    flag = false;
    const r = await call("device=desktop&active=1");
    expect(r.status).toBe(403);
  });
});
