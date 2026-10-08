// «Численность по месяцам» — область из списка депо, который дал гард (решение
// владельца 6, 07.10): «Основная» = только она, итог фирмы — только в «Все локации».
// Подставная база применяет eq/in/is/not и порядок; список депо загрузчик сам не строит.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
let reads: string[] = [];
function fakeAdmin() {
  return {
    from(table: string) {
      reads.push(table);
      const filters: ((r: Row) => boolean)[] = [];
      let orderBy: string | null = null;
      let limit = Infinity;
      const b: Record<string, unknown> = {};
      const pass = () => b;
      b.select = pass;
      b.range = pass;
      b.order = (c: string) => ((orderBy ??= c), b);
      b.limit = (n: number) => ((limit = n), b);
      b.eq = (c: string, v: unknown) => (filters.push((r) => r[c] === v), b);
      b.in = (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), b);
      b.is = (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b);
      b.not = (c: string, _op: string, v: unknown) => (filters.push((r) => (r[c] ?? null) !== v), b);
      const result = () => {
        let out = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
        if (orderBy) out = [...out].sort((a, z) => String(a[orderBy!]).localeCompare(String(z[orderBy!])));
        return out.slice(0, limit);
      };
      b.maybeSingle = async () => ({ data: result()[0] ?? null, error: null });
      b.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: result(), error: null }).then(resolve);
      return b;
    },
  };
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeAdmin() }));

const { loadHeadcountEmployees, headcountFirstStart, headcountHasEmployees } = await import("./load-server");

const person = (id: string, org: string, since: string, extra: Row = {}): Row => ({
  id,
  organization_id: org,
  employment_type: "full_time",
  job_role: "office",
  employed_since: since,
  employed_until: null,
  archived_at: null,
  internship_started_on: null,
  job_role_since: null,
  ...extra,
});

beforeEach(() => {
  reads = [];
  tables = {
    // Головная H с депо S: раньше из H считалась вся фирма.
    organizations: [{ id: "H", parent_id: null }, { id: "S", parent_id: "H" }],
    employees: [
      person("h1", "H", "2024-01-01"),
      person("h2", "H", "2025-03-01", { job_role: "driver" }),
      person("s1", "S", "2022-05-01", { job_role: "driver" }),
    ],
    import_row_snapshots: [
      { id: "i1", organization_id: "H", table_name: "employees", before: null, record_id: "h2" },
      { id: "i2", organization_id: "S", table_name: "employees", before: null, record_id: "s1" },
    ],
  };
});

describe("loadHeadcountEmployees — область из списка депо", () => {
  it("головная в обычном режиме — только её люди (решение 6), депо не подтягиваются", async () => {
    const r = await loadHeadcountEmployees(["H"], "Europe/Berlin");
    expect(r).toHaveLength(2);
    expect(r.filter((e) => e.imported_default_role)).toHaveLength(1);
    expect(reads).not.toContain("organizations");
  });

  it("«Все локации»: H и S вместе", async () => {
    const r = await loadHeadcountEmployees(["H", "S"], "Europe/Berlin");
    expect(r).toHaveLength(3);
    expect(r.filter((e) => e.imported_default_role)).toHaveLength(2);
  });

  it("пустой список — пусто, без чтения", async () => {
    const r = await loadHeadcountEmployees([], "Europe/Berlin");
    expect(r).toEqual([]);
    expect(reads).toEqual([]);
  });
});

describe("headcountFirstStart — та же область", () => {
  it("головная — первая дата только по ней", async () => {
    expect(await headcountFirstStart(["H"])).toBe("2024-01-01");
  });
  it("«Все локации» — по всем депо", async () => {
    expect(await headcountFirstStart(["H", "S"])).toBe("2022-05-01");
  });
});

// E4 (/qa 08.10): «есть ли вообще сотрудники» — одна строка, та же область.
describe("headcountHasEmployees", () => {
  it("люди есть (и без дат тоже) — true; другое депо не в счёт", async () => {
    tables.employees = [person("x1", "S", "")];
    expect(await headcountHasEmployees(["S"])).toBe(true);
    expect(await headcountHasEmployees(["H"])).toBe(false);
  });
  it("пустой список депо — false, без чтения", async () => {
    expect(await headcountHasEmployees([])).toBe(false);
    expect(reads).toEqual([]);
  });
});
