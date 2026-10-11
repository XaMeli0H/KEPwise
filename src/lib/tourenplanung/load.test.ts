// loadPeriod: строгий режим. Без него сбой любого чтения молча даёт пустой список —
// для доски это «дыра не видна», для листа курьеров — больничный день как обычный,
// с заметкой «krank bis Fr» в файле заказчику. Обычный режим обязан остаться прежним:
// на нём стоит аудит топлива.
import { describe, expect, it } from "vitest";
import { loadPeriod } from "./load";

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

/** Двойник PostgREST: фильтры применяются к строкам; `fail(table, nth)` — текст ошибки n-го запроса к таблице. */
function fakeDb(tables: Tables, fail: (table: string, nth: number) => string | null = () => null) {
  const seen: Record<string, number> = {};
  const from = (table: string) => {
    const nth = (seen[table] = (seen[table] ?? 0) + 1);
    let rows = [...(tables[table] ?? [])];
    const b: Record<string, unknown> = {};
    b.select = () => b;
    b.eq = (c: string, v: unknown) => { rows = rows.filter((r) => r[c] === v); return b; };
    b.is = (c: string, v: null) => { rows = rows.filter((r) => (r[c] ?? null) === v); return b; };
    b.gte = (c: string, v: string) => { rows = rows.filter((r) => String(r[c]) >= v); return b; };
    b.lte = (c: string, v: string) => { rows = rows.filter((r) => String(r[c]) <= v); return b; };
    b.in = (c: string, v: unknown[]) => { rows = rows.filter((r) => v.includes(r[c])); return b; };
    b.or = () => b;
    b.order = () => b;
    b.range = (a: number, z: number) => { rows = rows.slice(a, z + 1); return b; };
    b.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => {
      const message = fail(table, nth);
      return Promise.resolve(message ? { data: null, error: { message } } : { data: rows, error: null }).then(ok, bad);
    };
    return b;
  };
  return { from } as never;
}

const ORG = "org-1";
const DAYS = ["2026-10-12", "2026-10-13", "2026-10-14"];
const TODAY = "2026-10-13";

const tables = (): Tables => ({
  tours: [
    { id: "t1", organization_id: ORG, tour_number: "07", zone: null, is_active: true, assigned_employee_id: "anna" },
    // Архивный тур с живой записью недели — его добирает второй запрос.
    { id: "t-old", organization_id: ORG, tour_number: "99", zone: null, is_active: false, assigned_employee_id: null },
  ],
  employees: [{ id: "anna", organization_id: ORG, full_name: "Anna", is_driver: true, is_flex: true, employed_since: "2024-01-01", internship_started_on: null, employed_until: null, archived_at: null }],
  vehicles: [{ id: "v1", organization_id: ORG, fleet_number: "1", plate_number: "B-KE 1", assigned_employee_id: "anna", tour_id: "t1", is_archived: false }],
  leaves: [{ organization_id: ORG, employee_id: "anna", starts_on: "2026-10-14", ends_on: "2026-10-14", leave_type: "vacation" }],
  sick_leaves: [{ organization_id: ORG, employee_id: "anna", starts_on: "2026-10-12", ends_on: "2026-10-13" }],
  tour_plan_entries: [
    { id: "p1", organization_id: ORG, plan_date: "2026-10-13", tour_id: "t-old", employee_id: "anna", kind: "flex", with_employee_id: null, removed_at: null },
  ],
});

describe("loadPeriod — обычный режим (как раньше)", () => {
  it("сбой чтения больничных не роняет загрузку: больничных в ответе просто нет", async () => {
    const data = await loadPeriod(fakeDb(tables(), (t) => (t === "sick_leaves" ? "boom" : null)), ORG, DAYS, TODAY);
    expect(data.input.absences.map((a) => a.reason)).toEqual(["vacation"]);
    expect(data.input.employees).toHaveLength(1);
  });

  it("сбой добора архивных туров не роняет загрузку: тура в ответе нет", async () => {
    const data = await loadPeriod(fakeDb(tables(), (t, nth) => (t === "tours" && nth === 2 ? "boom" : null)), ORG, DAYS, TODAY);
    expect(data.input.tours.map((t) => t.id)).toEqual(["t1"]);
  });

  it("strict: false — то же, что без опции", async () => {
    const fail = (t: string) => (t === "leaves" ? "boom" : null);
    const plain = await loadPeriod(fakeDb(tables(), fail), ORG, DAYS, TODAY, { tz: "Europe/Berlin" });
    const off = await loadPeriod(fakeDb(tables(), fail), ORG, DAYS, TODAY, { tz: "Europe/Berlin", strict: false });
    expect(off).toEqual(plain);
  });
});

describe("loadPeriod — strict", () => {
  it("без сбоев отдаёт ровно то же, что обычный режим", async () => {
    const plain = await loadPeriod(fakeDb(tables()), ORG, DAYS, TODAY, { tz: "Europe/Berlin" });
    const strict = await loadPeriod(fakeDb(tables()), ORG, DAYS, TODAY, { tz: "Europe/Berlin", strict: true });
    expect(strict).toEqual(plain);
    expect(strict.input.tours.map((t) => t.id)).toEqual(["t1", "t-old"]);
    expect(strict.input.absences.map((a) => a.reason).sort()).toEqual(["sick", "vacation"]);
  });

  it("сбой чтения больничных — отказ с именем чтения", async () => {
    await expect(
      loadPeriod(fakeDb(tables(), (t) => (t === "sick_leaves" ? "boom" : null)), ORG, DAYS, TODAY, { strict: true }),
    ).rejects.toThrow(/sick_leaves.*boom/);
  });

  it.each(["tours", "employees", "vehicles", "leaves", "tour_plan_entries"])("сбой чтения %s — отказ с именем чтения", async (table) => {
    await expect(
      loadPeriod(fakeDb(tables(), (t, nth) => (t === table && nth === 1 ? "boom" : null)), ORG, DAYS, TODAY, { strict: true }),
    ).rejects.toThrow(new RegExp(`${table}.*boom`));
  });

  it("сбой добора архивных туров — тоже отказ", async () => {
    await expect(
      loadPeriod(fakeDb(tables(), (t, nth) => (t === "tours" && nth === 2 ? "boom" : null)), ORG, DAYS, TODAY, { strict: true }),
    ).rejects.toThrow(/archived tours.*boom/);
  });
});
