// Численность на дашборде «Сотрудники» в «Все локации» (07.10): сумма по депо из
// scopeOrgIds (то же право, что у списка), депо без права не читается. Обычный
// режим — только активная локация. Подставная база применяет eq/in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
let rows: Row[] = [];
let orgFilters: string[] = [];
function fakeClient() {
  return {
    from(table: string) {
      const filters: ((r: Row) => boolean)[] = [];
      const b: Record<string, unknown> = {};
      const pass = () => b;
      b.select = pass;
      b.order = pass;
      b.range = pass;
      b.eq = (c: string, v: unknown) => {
        if (c === "organization_id") orgFilters.push(`${table}:eq:${String(v)}`);
        filters.push((r) => r[c] === v);
        return b;
      };
      b.in = (c: string, v: unknown[]) => {
        if (c === "organization_id") orgFilters.push(`${table}:in:${v.join(",")}`);
        filters.push((r) => v.includes(r[c]));
        return b;
      };
      b.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: rows.filter((r) => filters.every((f) => f(r))), error: null }).then(resolve);
      return b;
    },
  };
}
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient() }));

import { loadHeadcountTrend } from "./headcount-server";

const access = (m: Record<string, string>) => ({ is_owner: false, module_access: m });
const base = {
  isPlatformAdmin: false,
  organization: { id: "H", timezone: "Europe/Berlin" },
  membership: { is_owner: false, module_access: { hr: "view" } },
  depots: [],
};
const person = (org: string, since: string, archived: string | null = null) => ({
  organization_id: org,
  employed_since: since,
  internship_started_on: null,
  created_at: `${since}T08:00:00Z`,
  archived_at: archived,
});

describe("loadHeadcountTrend — по депо", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-05T10:00:00Z"));
    orgFilters = [];
    rows = [person("H", "2025-01-10"), person("H", "2026-03-01"), person("S", "2025-06-01"), person("X", "2025-01-10")];
  });
  afterEach(() => vi.useRealTimers());

  it("«Все локации»: точки — сумма H и S; депо X без права на кадры не читается", async () => {
    const s = {
      ...base,
      scope: {
        all: true,
        eligible: true,
        orgIds: ["H", "S", "X"],
        access: { H: access({ hr: "view" }), S: access({ hr: "edit" }), X: access({ fleet: "view" }) },
      },
    } as unknown as SessionContext;
    const r = await loadHeadcountTrend(s);
    expect(orgFilters).toEqual(["employees:in:H,S"]);
    expect(r.values[12]).toBe(3);
    // Февраль 2026: H (с 2025-01) и S (с 2025-06) — двое.
    expect(r.values[r.months.findIndex((m) => m.month === "2026-02")]).toBe(2);
    expect(r.dataStart).toBe("2025-01");
  });

  it("обычный режим: только активная локация", async () => {
    const s = { ...base, scope: { all: false, eligible: true } } as unknown as SessionContext;
    const r = await loadHeadcountTrend(s);
    expect(orgFilters).toEqual(["employees:in:H"]);
    expect(r.values[12]).toBe(2);
  });
});
