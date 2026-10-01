// Загрузка гроссбуха: одна выборка отпусков на всех, строки лет по сотрудникам,
// праздники земли от первого года цепочки, три ответа vacationBase.
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadVacationLedgers } from "./vacation-ledger-server";
import { vacationYearBalance } from "./vacation-ledger";

type Call = { table: string; ops: [string, unknown[]][] };

function fakeSupabase(data: Record<string, unknown[]>) {
  const calls: Call[] = [];
  const client = {
    from(table: string) {
      const call: Call = { table, ops: [] };
      calls.push(call);
      const builder: Record<string, unknown> = {};
      for (const op of ["select", "eq", "gte", "filter", "order"]) {
        builder[op] = (...args: unknown[]) => {
          call.ops.push([op, args]);
          return builder;
        };
      }
      builder.range = (from: number, to: number) => {
        call.ops.push(["range", [from, to]]);
        return Promise.resolve({ data: (data[table] ?? []).slice(from, to + 1), error: null });
      };
      return builder;
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

const org = { id: "org1", timezone: "Europe/Berlin", vacation_week: "mon_fri" as const, federal_state: "BY" };
const emp = (id: string, patch: Record<string, unknown> = {}) => ({
  id,
  created_at: "2025-03-01T10:00:00Z",
  vacation_days_per_year: 26,
  vacation_prorated: false,
  employed_since: "2020-01-01",
  internship_started_on: null,
  employed_until: null,
  ...patch,
});

describe("loadVacationLedgers", () => {
  it("без сотрудников — без запросов", async () => {
    const { client, calls } = fakeSupabase({});
    expect((await loadVacationLedgers(client, org, [])).size).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it("одна выборка отпусков и одна строк лет — раскладывает по сотрудникам", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-01T10:00:00Z"));
    try {
      const { client, calls } = fakeSupabase({
        leaves: [
          { employee_id: "a", leave_type: "vacation", status: "approved", starts_on: "2025-12-01", ends_on: "2025-12-05" },
          { employee_id: "b", leave_type: "vacation", status: "approved", starts_on: "2026-07-13", ends_on: "2026-07-17" },
        ],
        employee_vacation_years: [
          { employee_id: "b", year: 2026, entitlement_days: null, adjustment: 0, balance_days: 10, balance_as_of: "2026-07-01", carryover_override: null },
        ],
      });
      const map = await loadVacationLedgers(client, org, [
        emp("a", { employed_since: "2025-01-01" }),
        emp("b"),
        emp("e"),
        emp("c", { employed_since: null, internship_started_on: "2026-05-01" }),
        emp("d", { employed_since: null }),
      ]);
      expect(calls.map((c) => c.table).sort()).toEqual(["employee_vacation_years", "leaves"]);
      const leavesCall = calls.find((c) => c.table === "leaves")!;
      expect(leavesCall.ops).toContainEqual(["eq", ["organization_id", "org1"]]);
      expect(leavesCall.ops).toContainEqual(["gte", ["ends_on", "2025-01-01"]]);
      expect(leavesCall.ops.some(([op]) => op === "order")).toBe(true);
      expect(leavesCall.ops).toContainEqual(["filter", ["employee_id", "in", "(a,b,e,c,d)"]]);

      const a = map.get("a")!;
      expect(a.startYear).toBe(2025);
      expect(a.baseYear).toBe(2025);
      expect(a.leaves).toHaveLength(1);
      // 2025: 26 − 5 = 21 переносится в 2026.
      expect(vacationYearBalance(a, 2026)?.carry).toBe(21);

      // Работает с 2020, заведён в 2025 без остатка — перенос в 2026 неизвестен.
      expect(vacationYearBalance(map.get("e")!, 2026)?.carryUnknown).toBe(true);

      const b = map.get("b")!;
      expect(b.rows).toHaveLength(1);
      expect(vacationYearBalance(b, 2026)?.remaining).toBe(5); // якорь 10 − 5 дней после якоря

      expect(map.get("c")!.baseYear).toBe("pending");
      expect(map.get("d")!.baseYear).toBeNull();
      // Праздники Баварии 2025 — в наборе (Heilige Drei Könige).
      expect((a.opts.holidays as ReadonlySet<string>).has("2025-01-06")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("больше сотни сотрудников — вся организация, без списка id в URL", async () => {
    const { client, calls } = fakeSupabase({});
    const many = Array.from({ length: 101 }, (_, i) => emp(`e${i}`));
    const map = await loadVacationLedgers(client, org, many);
    expect(map.size).toBe(101);
    for (const c of calls) expect(c.ops).toContainEqual(["filter", ["employee_id", "not.is", "null"]]);
  });

  it("отпуска уже загружены страницей — не перечитывает их, берёт только отпуск", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-01T10:00:00Z"));
    try {
      const { client, calls } = fakeSupabase({});
      const leaves = [
        { employee_id: "a", leave_type: "vacation" as const, status: "approved" as const, starts_on: "2026-07-13", ends_on: "2026-07-17" },
        { employee_id: "a", leave_type: "unpaid" as const, status: "approved" as const, starts_on: "2026-08-03", ends_on: "2026-08-07" },
        { employee_id: "x", leave_type: "vacation" as const, status: "approved" as const, starts_on: "2026-07-13", ends_on: "2026-07-17" },
      ];
      const m = await loadVacationLedgers(client, org, [emp("a")], { leaves });
      expect(calls.map((c) => c.table)).toEqual(["employee_vacation_years"]);
      expect(m.get("a")!.leaves).toEqual([
        { leave_type: "vacation", status: "approved", starts_on: "2026-07-13", ends_on: "2026-07-17" },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
