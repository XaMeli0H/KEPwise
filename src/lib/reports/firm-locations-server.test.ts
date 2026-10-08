// «У фирмы больше одной локации» — факт ФИРМЫ, не число членств человека (ревью Task 9,
// раунд 1): член одного депо или только головной видел бы «вся фирма». Читает сервисный
// ключ — RLS прячет депо, где человек не состоит. Подставная база применяет eq.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

vi.mock("server-only", () => ({}));

let orgs: { id: string; parent_id: string | null }[] = [];
let reads = 0;
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      reads++;
      const filters: ((r: (typeof orgs)[number]) => boolean)[] = [];
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = (c: "id" | "parent_id", v: unknown) => (filters.push((r) => r[c] === v), b);
      b.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ count: orgs.filter((r) => filters.every((f) => f(r))).length, data: null, error: null }).then(resolve);
      return b;
    },
  }),
}));

const { firmHasManyLocations } = await import("./firm-locations-server");

const sess = (org: { id: string; parent_id: string | null }, depots: string[]) =>
  ({ organization: org, company: { id: "H" }, depots: depots.map((id) => ({ id })) }) as unknown as SessionContext;

beforeEach(() => {
  reads = 0;
  orgs = [{ id: "H", parent_id: null }, { id: "S", parent_id: "H" }, { id: "Z", parent_id: null }];
});

describe("firmHasManyLocations", () => {
  it("депо — да, без запроса", async () => {
    expect(await firmHasManyLocations(sess({ id: "S", parent_id: "H" }, ["S"]))).toBe(true);
    expect(reads).toBe(0);
  });
  it("член только головной фирмы с депо — да (по базе, не по своим членствам)", async () => {
    expect(await firmHasManyLocations(sess({ id: "H", parent_id: null }, ["H"]))).toBe(true);
  });
  it("фирма из одной локации — нет", async () => {
    const z = { organization: { id: "Z", parent_id: null }, company: { id: "Z" }, depots: [{ id: "Z" }] } as unknown as SessionContext;
    expect(await firmHasManyLocations(z)).toBe(false);
  });
  it("у человека два депо — да, без запроса", async () => {
    expect(await firmHasManyLocations(sess({ id: "H", parent_id: null }, ["H", "S"]))).toBe(true);
    expect(reads).toBe(0);
  });
});
