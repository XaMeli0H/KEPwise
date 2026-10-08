// Кого «Команда» предлагает добавить из связанной фирмы: границы чтения служебным ключом.
import { beforeEach, describe, expect, it, vi } from "vitest";

const HEAD_A = "aaaaaaaa-0000-4000-8000-000000000001"; // наша
const DEPOT_A2 = "aaaaaaaa-0000-4000-8000-000000000002"; // наша локация
const HEAD_B = "bbbbbbbb-0000-4000-8000-000000000001"; // связанная
const DEPOT_B2 = "bbbbbbbb-0000-4000-8000-000000000002";
const HEAD_C = "cccccccc-0000-4000-8000-000000000001"; // НЕ связанная
const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
let linked: string[] = [];
let rpcError: { message: string } | null = null;
const reads: { table: string; select: string; filters: [string, unknown][] }[] = [];

function fakeFrom(table: string) {
  const rec = { table, select: "", filters: [] as [string, unknown][] };
  reads.push(rec);
  let rows = tables[table] ?? [];
  const b: Record<string, unknown> = {};
  b.select = (cols: string) => {
    rec.select = cols;
    return b;
  };
  b.in = (col: string, vals: unknown[]) => {
    rec.filters.push([col, vals]);
    rows = rows.filter((r) => vals.includes(r[col]));
    return b;
  };
  b.eq = (col: string, val: unknown) => {
    rec.filters.push([col, val]);
    rows = rows.filter((r) => r[col] === val);
    return b;
  };
  b.or = (expr: string) => {
    rec.filters.push(["or", expr]);
    const ids = [...expr.matchAll(/(?:id|parent_id)\.in\.\(([^)]*)\)/g)].flatMap((m) => m[1].split(","));
    rows = rows.filter((r) => ids.includes(r.id as string) || ids.includes(r.parent_id as string));
    return b;
  };
  b.order = () => b;
  b.range = (from: number, to: number) => {
    rows = rows.slice(from, to + 1);
    return b;
  };
  b.then = (resolve: (r: unknown) => unknown) => resolve({ data: rows, error: null });
  return b;
}

vi.mock("./company-orgs-server", () => ({ companyOrgIdsServer: async () => [HEAD_A, DEPOT_A2] }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: fakeFrom }) }));

const { loadLinkedTeamCandidates } = await import("./team-candidates-server");

const session = {
  company: { id: HEAD_A },
  organization: { id: HEAD_A },
  depots: [{ id: HEAD_A }, { id: DEPOT_A2 }],
} as never;
const sessionDb = () =>
  ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      reads.push({ table: `rpc:${name}`, select: "", filters: [["p_company", args.p_company]] });
      return { data: rpcError ? null : linked, error: rpcError };
    },
  }) as never;

beforeEach(() => {
  reads.length = 0;
  rpcError = null;
  linked = [HEAD_B];
  tables = {
    organizations: [
      { id: HEAD_B, name: "Firma B", parent_id: null },
      { id: DEPOT_B2, name: "Depot B2", parent_id: HEAD_B },
      { id: HEAD_C, name: "Firma C", parent_id: null },
    ],
    organization_members: [
      { user_id: u(1), organization_id: HEAD_B, is_active: true }, // кандидат
      { user_id: u(2), organization_id: DEPOT_B2, is_active: true }, // кандидат (через локацию)
      { user_id: u(3), organization_id: HEAD_B, is_active: true }, // уже в нашей команде
      { user_id: u(3), organization_id: DEPOT_A2, is_active: true },
      { user_id: u(4), organization_id: HEAD_C, is_active: true }, // чужая, не связанная
      { user_id: u(5), organization_id: HEAD_B, is_active: false }, // неактивен
      { user_id: u(6), organization_id: HEAD_B, is_active: true }, // платформенный админ
    ],
    platform_admins: [{ user_id: u(6) }],
    profiles: [
      { id: u(1), full_name: "Ana", email: "ana@b.example" },
      { id: u(2), full_name: "Boris" },
      { id: u(3), full_name: "Carl" },
      { id: u(4), full_name: "Dora" },
      { id: u(5), full_name: "Egon" },
      { id: u(6), full_name: "Root" },
    ],
  };
});

describe("loadLinkedTeamCandidates", () => {
  it("члены активной связанной фирмы (и её локаций), которых нет в нашей команде", async () => {
    const r = await loadLinkedTeamCandidates(session, sessionDb());
    expect(r).toEqual([
      { userId: u(1), name: "Ana", companyName: "Firma B" },
      { userId: u(2), name: "Boris", companyName: "Firma B" },
    ]);
  });

  it("не связанная фирма, неактивные, платформенные админы и уже члены — не попадают", async () => {
    const ids = (await loadLinkedTeamCandidates(session, sessionDb())).map((c) => c.userId);
    for (const n of [3, 4, 5, 6]) expect(ids).not.toContain(u(n));
  });

  it("ни почты, ни лишних полей в ответе", async () => {
    const r = await loadLinkedTeamCandidates(session, sessionDb());
    expect(Object.keys(r[0]).sort()).toEqual(["companyName", "name", "userId"]);
    expect(JSON.stringify(r)).not.toContain("@");
    const profileReads = reads.filter((x) => x.table === "profiles");
    expect(profileReads.length).toBeGreaterThan(0);
    for (const p of profileReads) expect(p.select.replace(/\s/g, "")).toBe("id,full_name");
  });

  it("связей нет — пусто, служебный ключ не используется", async () => {
    linked = [];
    expect(await loadLinkedTeamCandidates(session, sessionDb())).toEqual([]);
    expect(reads.filter((x) => !x.table.startsWith("rpc:"))).toHaveLength(0);
  });

  it("связанные фирмы спрашиваем у базы сессии про нашу головную фирму", async () => {
    await loadLinkedTeamCandidates(session, sessionDb());
    expect(reads[0]).toMatchObject({ table: "rpc:linked_company_ids", filters: [["p_company", HEAD_A]] });
  });

  it("organization_members читается только по организациям связанных фирм и нашим", async () => {
    await loadLinkedTeamCandidates(session, sessionDb());
    const orgIds = reads
      .filter((x) => x.table === "organization_members")
      .flatMap((x) => x.filters.filter(([c]) => c === "organization_id").map(([, v]) => v as string[]));
    expect(orgIds.flat()).not.toContain(HEAD_C);
  });

  it("отказ функции связок — исключение, не «никого нет»", async () => {
    rpcError = { message: "boom" };
    await expect(loadLinkedTeamCandidates(session, sessionDb())).rejects.toThrow();
  });
});
