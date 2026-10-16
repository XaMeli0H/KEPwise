// getSessionContext: список локаций читается в одной волне с организацией, а не
// третьей ступенью после неё (ночной аудит 27.09, INFRA L8). Сборку сессии
// платит каждая страница и каждое сохранение.
import { beforeEach, describe, expect, it, vi } from "vitest";

const HEAD = "11111111-1111-4111-8111-111111111111";
const DEPOT = "22222222-2222-4222-8222-222222222222";
const orgs: Record<string, { id: string; name: string; parent_id: string | null; location_name: string | null; federal_state: string | null }> = {
  [HEAD]: { id: HEAD, name: "Firma", parent_id: null, location_name: null, federal_state: null },
  [DEPOT]: { id: DEPOT, name: "Depot", parent_id: HEAD, location_name: "Nord", federal_state: null },
};

let memberOrg = HEAD;
/** Несколько членств сразу (иначе — одно, memberOrg). */
let memberOrgList: string[] | null = null;
/** RLS не показывает головную: вложение `parent` приходит null. */
let hideParent = false;
/** Вложение `parent:parent_id(...)` не читается (ошибка PostgREST). */
let embedFails = false;
let log: string[] = [];

/** Цепочка PostgREST-запроса: копит фильтры, отвечает через «сетевую» паузу и пишет в журнал. */
function query(table: string) {
  const f: { eq: [string, unknown][]; or?: string; in?: unknown[]; single?: boolean; sel?: string } = { eq: [] };
  const answer = () => {
    if (table === "organization_members") {
      return { data: (memberOrgList ?? [memberOrg]).map((id) => ({ organization_id: id, user_id: "u-1", is_active: true, created_at: "2026-01-01", module_access: {} })), error: null };
    }
    if (table !== "organizations") return { data: f.single ? null : [], error: null };
    if (f.or) {
      const id = /id\.eq\.([^,]+)/.exec(f.or)![1];
      return { data: Object.values(orgs).filter((o) => o.id === id || o.parent_id === id), error: null };
    }
    // Фирмы человека: строка организации со вложенной головной (`parent:parent_id(id, name)`).
    if (f.in) {
      if (embedFails && f.sel?.includes("parent:")) return { data: null, error: { message: "Could not find a relationship" } };
      if (!f.sel?.includes("parent:")) return { data: Object.values(orgs).filter((o) => f.in!.includes(o.id)), error: null };
      return {
        data: Object.values(orgs)
          .filter((o) => f.in!.includes(o.id))
          .map((o) => ({ ...o, parent: o.parent_id && !hideParent ? { id: orgs[o.parent_id].id, name: orgs[o.parent_id].name } : null })),
        error: null,
      };
    }
    const id = f.eq.find(([k]) => k === "id")?.[1] as string;
    return { data: orgs[id] ? { ...orgs[id], subscriptions: null } : null, error: null };
  };
  const label = () => (f.or ? `rows:${/id\.eq\.([^,]+)/.exec(f.or)![1]}` : f.in ? "companies" : `org:${f.eq.find(([k]) => k === "id")?.[1]}`);
  const builder: Record<string, unknown> = {
    select: (sel?: string) => ((f.sel = sel), builder),
    eq: (k: string, v: unknown) => (f.eq.push([k, v]), builder),
    or: (s: string) => ((f.or = s), builder),
    in: (_k: string, v: unknown[]) => ((f.in = v), builder),
    order: () => builder,
    limit: () => builder,
    is: () => builder,
    gt: () => builder,
    maybeSingle: () => ((f.single = true), builder),
    then: (resolve: (v: unknown) => void) => {
      const name = table === "organizations" ? label() : table;
      log.push(`start ${name}`);
      setTimeout(() => {
        log.push(`end ${name}`);
        resolve(answer());
      }, 5);
    },
  };
  return builder;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "u-1", email: "a@k.local" } }, error: null }),
      mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal1", nextLevel: "aal1" }, error: null }) },
    },
    from: (t: string) => query(t),
  }),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/billing/alert-server", () => ({ notifyBillingReadError: vi.fn() }));

const { getSessionContext } = await import("./session");

const idx = (s: string) => log.indexOf(s);

describe("getSessionContext: локации в одной волне с организацией", () => {
  beforeEach(() => {
    log = [];
    memberOrgList = null;
    hideParent = false;
    embedFails = false;
  });

  it("головная организация: список локаций стартует до ответа об организации", async () => {
    memberOrg = HEAD;
    const s = await getSessionContext();
    expect(s?.organization?.id).toBe(HEAD);
    expect(s?.depots.map((d) => d.id)).toContain(HEAD);
    expect(idx(`start rows:${HEAD}`)).toBeGreaterThan(-1);
    expect(idx(`start rows:${HEAD}`)).toBeLessThan(idx(`end org:${HEAD}`));
    // Больше ни одной ступени по организациям после ответа.
    expect(log.filter((l) => l.startsWith("start org:"))).toEqual([`start org:${HEAD}`]);
  });

  it("депо: головная и список компании — одной волной", async () => {
    memberOrg = DEPOT;
    const s = await getSessionContext();
    expect(s?.organization?.id).toBe(DEPOT);
    expect(s?.company?.id).toBe(HEAD);
    // Членство только в депо — в списке только оно (depotsFor), но прочитан список компании.
    expect(s?.depots.map((d) => d.id)).toContain(DEPOT);
    expect(idx(`start rows:${HEAD}`)).toBeGreaterThan(-1);
    expect(idx(`start rows:${HEAD}`)).toBeLessThan(idx(`end org:${HEAD}`));
    expect(idx(`start org:${HEAD}`)).toBeLessThan(idx(`end rows:${HEAD}`));
  });

  it("фирмы человека из членства в депо — один запрос, без второй ступени за именем головной", async () => {
    memberOrg = DEPOT;
    const s = await getSessionContext();
    expect(s?.companies).toEqual([{ id: HEAD, name: "Firma" }]);
    expect(log.filter((l) => l === "start companies")).toHaveLength(1);
  });

  it("членства в головной и её депо — одна фирма", async () => {
    memberOrg = HEAD;
    memberOrgList = [HEAD, DEPOT];
    const s = await getSessionContext();
    expect(s?.companies).toEqual([{ id: HEAD, name: "Firma" }]);
  });

  it("головная депо скрыта RLS (вложение null) — фирмы нет в списке", async () => {
    memberOrg = DEPOT;
    hideParent = true;
    const s = await getSessionContext();
    expect(s?.companies).toEqual([]);
  });

  it("вложение не прочиталось — запасной путь двумя запросами, фирмы на месте", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    memberOrg = HEAD;
    memberOrgList = [HEAD, DEPOT];
    embedFails = true;
    const s = await getSessionContext();
    expect(s?.companies).toEqual([{ id: HEAD, name: "Firma" }]);
    memberOrgList = null;
    memberOrg = DEPOT;
    const d = await getSessionContext();
    expect(d?.companies).toEqual([{ id: HEAD, name: "Firma" }]);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});
