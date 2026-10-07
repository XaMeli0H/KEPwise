// Чтение отсутствий: клиент выбирает сама функция по сессии, а не вызывающий флагом.
// Провайдер читает собой (RLS), фирма — сервисным ключом после гарда «Автопарк»/«Мастерская».
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

vi.mock("server-only", () => ({}));

const used: string[] = [];
/** Фильтр организации каждого запроса: `eq:<id>` или `in:<id,id>`. */
const orgFilters: string[] = [];
function fakeClient(tag: string) {
  const b: Record<string, unknown> = {};
  const pass = () => b;
  b.select = pass;
  b.eq = (c: string, v: string) => {
    if (c === "organization_id") orgFilters.push(`eq:${v}`);
    return b;
  };
  b.in = (c: string, v: string[]) => {
    if (c === "organization_id") orgFilters.push(`in:${v.join(",")}`);
    return b;
  };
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
    orgFilters.length = 0;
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

  it("«Все локации»: отпуска и больничные по всем депо с правом на автопарк", async () => {
    const s = {
      ...session({ modules: { fleet: "view" } }),
      depots: [{ id: "H" }, { id: "S" }, { id: "N" }],
      scope: {
        all: true,
        eligible: true,
        orgIds: ["H", "S", "N"],
        access: {
          H: { is_owner: false, module_access: { fleet: "view" } },
          S: { is_owner: false, module_access: { fleet: "edit" } },
          N: { is_owner: false, module_access: { hr: "edit" } },
        },
      },
    } as unknown as SessionContext;
    await loadAwayRows(s, "2026-10-07");
    expect(orgFilters).toEqual(["in:H,S", "in:H,S"]);
  });

  it("обычный режим — только активная локация", async () => {
    await loadAwayRows(session({ modules: { fleet: "view" } }), "2026-10-07");
    expect(orgFilters).toEqual(["in:org", "in:org"]);
  });
});
