import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
const audit = vi.fn(async () => {});
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (...a: unknown[]) => audit(...(a as [])) }));

import {
  entitlementSnapshotPlan,
  snapshotEntitlementBeforeChange,
  yearsToSnapshot,
} from "./entitlement-snapshot";

/** Минимальный клиент: цепочка методов, результат — по таблице и операции. */
function fakeDb(state: {
  employee: { vacation_days_per_year: number | null; created_at: string } | null;
  years?: { year: number; entitlement_days: number | null }[];
}) {
  const upserts: Record<string, unknown>[][] = [];
  const db = {
    from(table: string) {
      let op: "select" | "upsert" = "select";
      let rows: Record<string, unknown>[] = [];
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "gte", "lte", "order", "limit"]) chain[m] = () => chain;
      chain.upsert = (r: Record<string, unknown>[]) => {
        op = "upsert";
        rows = r;
        upserts.push(r);
        return chain;
      };
      chain.maybeSingle = async () => ({ data: state.employee, error: null });
      chain.then = (resolve: (v: unknown) => void) => {
        if (op === "upsert") resolve({ data: rows.map((_, i) => ({ id: `y${i}` })), error: null });
        else resolve({ data: table === "employee_vacation_years" ? (state.years ?? []) : [], error: null });
      };
      return chain;
    },
  };
  return { db: db as never, upserts };
}

const actor = { orgId: "org-1", userId: "u-1", timezone: "Europe/Berlin" };

describe("снимок права отпуска при смене из файла", () => {
  beforeEach(() => audit.mockClear());

  it("план: снимок нужен только при настоящей смене непустого права", () => {
    const before = { vacation_days_per_year: 26, created_at: "2023-05-01T08:00:00Z" };
    expect(entitlementSnapshotPlan(before, 28, "Europe/Berlin", "2026-10-01")).toEqual({
      oldEntitlement: 26,
      startYear: 2023,
      year: 2026,
    });
    expect(entitlementSnapshotPlan(before, 26, "Europe/Berlin", "2026-10-01")).toBeNull();
    expect(entitlementSnapshotPlan(before, undefined, "Europe/Berlin", "2026-10-01")).toBeNull();
    expect(
      entitlementSnapshotPlan({ ...before, vacation_days_per_year: null }, 28, "Europe/Berlin", "2026-10-01"),
    ).toBeNull();
  });

  it("годы с уже снятым правом не переписываются", () => {
    expect(yearsToSnapshot(2023, 2026, new Set([2024]))).toEqual([2023, 2025]);
    expect(yearsToSnapshot(2026, 2026, new Set())).toEqual([]);
  });

  it("возврат выгрузки с новым правом пишет прошлым годам СТАРОЕ право", async () => {
    const { db, upserts } = fakeDb({
      employee: { vacation_days_per_year: 26, created_at: "2024-02-01T08:00:00Z" },
      years: [{ year: 2024, entitlement_days: 25 }],
    });
    await snapshotEntitlementBeforeChange(db, actor, "e-1", 28);
    const thisYear = Number(new Date().getFullYear());
    const expected = [];
    for (let y = 2025; y <= thisYear - 1; y++) expected.push(y);
    expect(upserts.flat().map((r) => r.year)).toEqual(expected);
    expect(upserts.flat().every((r) => r.entitlement_days === 26 && r.organization_id === "org-1")).toBe(true);
    expect(audit).toHaveBeenCalledTimes(expected.length);
  });

  it("право в файле не изменилось — снимка нет", async () => {
    const { db, upserts } = fakeDb({
      employee: { vacation_days_per_year: 26, created_at: "2020-01-01T08:00:00Z" },
    });
    await snapshotEntitlementBeforeChange(db, actor, "e-1", 26);
    await snapshotEntitlementBeforeChange(db, actor, "e-1", undefined);
    expect(upserts).toEqual([]);
  });
});
