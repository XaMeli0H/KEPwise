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
vi.mock("@/lib/telematics/positions-query", () => ({
  kepgeoEnabledFor: async () => true,
  readKepgeoStatus: async () => ({ syncedAt: "2026-09-28T10:00:00Z", errorAt: null, status: "ok" }),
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
