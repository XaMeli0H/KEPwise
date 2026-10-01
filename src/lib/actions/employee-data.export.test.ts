// Выгрузка DSGVO (ст. 15): годы отпуска (214) входят в ответ, а сбой их
// чтения — отказ, а не выгрузка, молча потерявшая перенос и якорь.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Result = { data: unknown; error: { message: string } | null };
const results: Record<string, Result> = {};
const queried: string[] = [];

function fakeDb() {
  return {
    from(table: string) {
      queried.push(table);
      const builder = {
        select: () => builder,
        eq: () => builder,
        order: () => builder,
        limit: () => builder,
        single: () => builder,
        maybeSingle: () => builder,
        then: (resolve: (r: Result) => unknown) => resolve(results[table] ?? { data: [], error: null }),
      };
      return builder;
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("выгрузка идёт под RLS пользователя");
  },
}));
let session: unknown;
vi.mock("@/lib/auth/session", async (orig) => {
  const real = await orig<typeof import("@/lib/auth/session")>();
  return { ...real, getSessionContext: async () => session };
});

const { exportEmployeeData } = await import("./employee-data");

const YEARS = [
  {
    year: 2025,
    entitlement_days: 28,
    adjustment: 0,
    balance_days: null,
    balance_as_of: null,
    carryover_override: null,
    updated_by: null,
    updated_at: "2025-12-01T10:00:00Z",
  },
  {
    year: 2026,
    entitlement_days: 28,
    adjustment: 0,
    balance_days: 12,
    balance_as_of: "2026-03-01",
    carryover_override: 4,
    updated_by: "u1",
    updated_at: "2026-03-01T10:00:00Z",
  },
];

beforeEach(() => {
  queried.length = 0;
  for (const k of Object.keys(results)) delete results[k];
  results.employees = { data: { id: "e1", first_name: "Anna" }, error: null };
  results.employee_hr_health = { data: { severe_disability: false }, error: null };
  results.employee_vacation_years = { data: YEARS, error: null };
  session = {
    userId: "u1",
    organization: { id: "org-1", timezone: "Europe/Berlin" },
    membership: { module_access: { hr: "edit" }, is_owner: false },
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    billing: null,
  };
});

describe("exportEmployeeData — годы отпуска", () => {
  it("кладёт строки employee_vacation_years в выгрузку", async () => {
    const res = await exportEmployeeData("e1");
    expect(res.ok).toBe(true);
    expect(queried).toContain("employee_vacation_years");
    expect((res.data as { vacationYears: unknown }).vacationYears).toEqual(YEARS);
  });

  it("лет нет — пустой список, не отсутствие ключа", async () => {
    results.employee_vacation_years = { data: [], error: null };
    const res = await exportEmployeeData("e1");
    expect((res.data as { vacationYears: unknown }).vacationYears).toEqual([]);
  });

  it("сбой чтения лет — отказ с кодом, выгрузка не отдаётся", async () => {
    results.employee_vacation_years = { data: null, error: { message: "boom" } };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await exportEmployeeData("e1");
    spy.mockRestore();
    expect(res).toEqual({ ok: false, error: "errVacationYearsReadFailed" });
  });
});
