// Чтение отсутствий: клиент выбирает сама функция по сессии, а не вызывающий флагом.
// Провайдер читает собой (RLS), фирма — сервисным ключом после гарда «Автопарк»/«Мастерская».
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

vi.mock("server-only", () => ({}));

const used: string[] = [];
function fakeClient(tag: string) {
  const b: Record<string, unknown> = {};
  const pass = () => b;
  b.select = pass;
  b.eq = pass;
  b.gte = pass;
  b.or = pass;
  b.order = pass;
  b.range = pass;
  b.then = (resolve: (v: unknown) => unknown) => {
    used.push(tag);
    return Promise.resolve({ data: [], error: null }).then(resolve);
  };
  return { from: () => b };
}
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient("user") }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeClient("admin") }));

import { loadAwayRows } from "./driver-away-server";

function session(over: { platform?: boolean; modules?: Record<string, string> }): SessionContext {
  return {
    isPlatformAdmin: over.platform ?? false,
    organization: { id: "org" },
    membership: { is_owner: false, module_access: over.modules ?? {} },
  } as unknown as SessionContext;
}

describe("loadAwayRows", () => {
  beforeEach(() => {
    used.length = 0;
  });

  it("фирма с «Автопарком» читает сервисным ключом", async () => {
    await loadAwayRows(session({ modules: { fleet: "view" } }), "2026-10-05");
    expect(new Set(used)).toEqual(new Set(["admin"]));
  });

  it("механик с одной «Мастерской» читает: карточку машины ему открывают", async () => {
    await expect(loadAwayRows(session({ modules: { maintenance: "view" } }), "2026-10-05")).resolves.toMatchObject({ error: null });
  });

  it("платформенный аккаунт читает своим клиентом, ключ не берётся", async () => {
    await loadAwayRows(session({ platform: true }), "2026-10-05");
    expect(new Set(used)).toEqual(new Set(["user"]));
  });

  it("без права на автопарк — отказ, база не трогается", async () => {
    await expect(loadAwayRows(session({ modules: { hr: "edit" } }), "2026-10-05")).rejects.toThrow("Forbidden");
    expect(used).toEqual([]);
  });

  it("без организации — отказ", async () => {
    const s = { ...session({ modules: { fleet: "edit" } }), organization: null } as unknown as SessionContext;
    await expect(loadAwayRows(s, "2026-10-05")).rejects.toThrow("Forbidden");
  });
});
