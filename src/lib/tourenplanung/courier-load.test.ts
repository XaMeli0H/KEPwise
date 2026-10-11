import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OrgSessionContext } from "@/lib/auth/session";
import { firmLocations, hasCouriers, loadCourierPeriod, placeSuggestions } from "./courier-load";

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

// Минимальный двойник PostgREST-клиента: цепочка фильтров применяется к строкам
// таблицы, так что тест проверяет не «был вызван eq», а что выборка отдаёт нужное.
function fakeDb(tables: Tables, errors: Record<string, string> = {}) {
  const calls: { table: string; select: string; opts?: unknown }[] = [];
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    let head = false;
    const b: Record<string, unknown> = {};
    b.select = (cols: string, opts?: { head?: boolean }) => {
      calls.push({ table, select: cols, opts });
      head = Boolean(opts?.head);
      return b;
    };
    b.eq = (c: string, v: unknown) => { rows = rows.filter((r) => r[c] === v); return b; };
    b.is = (c: string, v: null) => { rows = rows.filter((r) => (r[c] ?? null) === v); return b; };
    b.gte = (c: string, v: string) => { rows = rows.filter((r) => String(r[c]) >= v); return b; };
    b.lte = (c: string, v: string) => { rows = rows.filter((r) => String(r[c]) <= v); return b; };
    b.in = (c: string, v: unknown[]) => { rows = rows.filter((r) => v.includes(r[c])); return b; };
    b.or = (expr: string) => {
      // Только вид `col.eq.val,col.eq.val` — этого хватает организациям.
      const parts = expr.split(",").map((p) => p.split("."));
      if (parts.every((p) => p[1] === "eq")) rows = rows.filter((r) => parts.some(([c, , v]) => r[c] === v));
      return b;
    };
    b.order = (c: string) => { rows = rows.sort((x, y) => String(x[c]).localeCompare(String(y[c]))); return b; };
    b.range = (a: number, z: number) => { rows = rows.slice(a, z + 1); return b; };
    b.limit = (n: number) => { rows = rows.slice(0, n); return b; };
    b.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve(
        errors[table]
          ? { count: null, data: null, error: { message: errors[table] } }
          : head
            ? { count: rows.length, data: null, error: null }
            : { data: rows, error: null },
      ).then(ok, bad);
    return b;
  };
  return { client: { from } as never, calls };
}

let adminTables: Tables = {};
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb(adminTables).client }));

const ORG = { id: "org-1", timezone: "Europe/Berlin" };
// Пн 12 – вс 18.10.2026.
const WEEK = ["2026-10-12", "2026-10-13", "2026-10-14", "2026-10-15", "2026-10-16", "2026-10-17", "2026-10-18"];
const TODAY = "2026-10-14";

const emp = (id: string, over: Row = {}): Row => ({
  id, organization_id: ORG.id, full_name: id, is_driver: true, is_flex: false,
  employed_since: "2024-01-01", internship_started_on: null, employed_until: null, archived_at: null, ...over,
});
const entry = (id: string, over: Row): Row => ({
  id, organization_id: ORG.id, tour_id: null, place_org_id: null, label: "", note: "",
  created_by: "u1", created_at: "2026-10-01T10:00:00Z", removed_by: null, removed_at: null, ...over,
});

describe("loadCourierPeriod", () => {
  it("курьер FLEX без записей — «не назначен» на каждый день, рабочие дни без воскресенья и праздника", async () => {
    const { client } = fakeDb({ employees: [emp("anna", { is_flex: true })] });
    const p = await loadCourierPeriod(client, ORG, WEEK, TODAY, { week: "mon_sat", state: "BY" });
    expect(p.days).toHaveLength(7);
    expect(p.days.every((d) => d.state.kind === "unassigned")).toBe(true);
    expect(p.workdays.has("2026-10-17")).toBe(true); // суббота при шестидневке
    expect(p.workdays.has("2026-10-18")).toBe(false);
    expect(p.trackingFrom).toBeNull();
    expect(p.earlier).toEqual([]);
    expect(p.input.days).toEqual(WEEK);
    expect(p.board.days).toEqual(WEEK);
  });

  it("пятидневка и праздник убирают день; без земли праздников нет", async () => {
    const { client } = fakeDb({ employees: [] });
    const five = await loadCourierPeriod(client, ORG, WEEK, TODAY, { week: "mon_fri", state: null });
    expect(five.workdays.has("2026-10-17")).toBe(false);
    // 3 октября — День единства; окно, пересекающее его.
    const days = ["2026-10-02", "2026-10-03", "2026-10-05"];
    const by = await loadCourierPeriod(client, ORG, days, TODAY, { week: "mon_sat", state: "BY" });
    expect(by.workdays.has("2026-10-03")).toBe(false);
    const none = await loadCourierPeriod(client, ORG, days, TODAY, { week: "mon_sat", state: null });
    expect(none.workdays.has("2026-10-03")).toBe(true);
  });

  it("живая запись ставит день, снятая — нет, но trackingFrom помнит и её", async () => {
    const { client } = fakeDb({
      employees: [emp("anna", { is_flex: true })],
      courier_day_entries: [
        entry("e1", { plan_date: "2026-10-13", employee_id: "anna", kind: "frei" }),
        entry("e2", { plan_date: "2026-10-14", employee_id: "anna", kind: "frei", removed_at: "2026-10-14T08:00:00Z" }),
        entry("e0", { plan_date: "2026-09-30", employee_id: "anna", kind: "frei", removed_at: "2026-10-01T08:00:00Z" }),
      ],
    });
    const p = await loadCourierPeriod(client, ORG, WEEK, TODAY, { week: "mon_sat", state: null });
    const byDate = Object.fromEntries(p.days.map((d) => [d.date, d.state.kind]));
    expect(byDate["2026-10-13"]).toBe("frei");
    expect(byDate["2026-10-14"]).toBe("unassigned");
    expect(p.trackingFrom).toBe("2026-09-30");
  });

  it("записи другой организации не попадают ни в дни, ни в начало учёта", async () => {
    const { client } = fakeDb({
      employees: [emp("anna", { is_flex: true })],
      courier_day_entries: [entry("x", { organization_id: "other", plan_date: "2026-01-05", employee_id: "anna", kind: "frei" })],
    });
    const p = await loadCourierPeriod(client, ORG, WEEK, TODAY, { week: "mon_sat", state: null });
    expect(p.days.every((d) => d.state.kind === "unassigned")).toBe(true);
    expect(p.trackingFrom).toBeNull();
  });

  it("больничный виден по умолчанию и скрыт при hideSick; отпуск остаётся", async () => {
    const tables: Tables = {
      employees: [emp("anna", { is_flex: true }), emp("boris", { is_flex: true })],
      sick_leaves: [{ organization_id: ORG.id, employee_id: "anna", starts_on: "2026-10-12", ends_on: "2026-10-16" }],
      leaves: [{ organization_id: ORG.id, employee_id: "boris", starts_on: "2026-10-12", ends_on: "2026-10-16", leave_type: "vacation" }],
    };
    const { client } = fakeDb(tables);
    const open = await loadCourierPeriod(client, ORG, WEEK, TODAY, { week: "mon_sat", state: null });
    const anna = open.days.find((d) => d.employee_id === "anna" && d.date === "2026-10-13");
    expect(anna?.state).toMatchObject({ kind: "absent", absence: { reason: "sick" } });

    const hidden = await loadCourierPeriod(client, ORG, WEEK, TODAY, { week: "mon_sat", state: null, hideSick: true });
    expect(hidden.days.find((d) => d.employee_id === "anna" && d.date === "2026-10-13")?.state.kind).toBe("unassigned");
    expect(hidden.days.find((d) => d.employee_id === "boris" && d.date === "2026-10-13")?.state).toMatchObject({ kind: "absent", absence: { reason: "vacation" } });
    expect(hidden.input.absences.some((a) => a.reason === "sick")).toBe(false);
    expect(hidden.board.days).toEqual(WEEK);
  });

  it("сбой чтения больничных — отказ, а не лист, где больничный день стал обычным", async () => {
    const tables: Tables = {
      employees: [emp("anna", { is_flex: true })],
      sick_leaves: [{ organization_id: ORG.id, employee_id: "anna", starts_on: "2026-10-12", ends_on: "2026-10-16" }],
    };
    await expect(
      loadCourierPeriod(fakeDb(tables, { sick_leaves: "upstream timeout" }).client, ORG, WEEK, TODAY, { week: "mon_sat", state: null }),
    ).rejects.toThrow(/sick_leaves.*upstream timeout/);
  });

  it.each(["employees", "leaves", "tours", "tour_plan_entries", "vehicles"])("сбой чтения %s — тоже отказ", async (table) => {
    const { client } = fakeDb({ employees: [emp("anna", { is_flex: true })] }, { [table]: "boom" });
    await expect(loadCourierPeriod(client, ORG, WEEK, TODAY, { week: "mon_sat", state: null })).rejects.toThrow(new RegExp(table));
  });

  it("не-FLEX с живой записью остаётся в днях, пока запись есть", async () => {
    const { client } = fakeDb({
      employees: [emp("cora")],
      courier_day_entries: [entry("e1", { plan_date: "2026-10-13", employee_id: "cora", kind: "own_depot", place_org_id: ORG.id, label: "Depot" })],
    });
    const p = await loadCourierPeriod(client, ORG, WEEK, TODAY, { week: "mon_sat", state: null });
    expect(p.days.find((d) => d.employee_id === "cora" && d.date === "2026-10-13")?.state.kind).toBe("own_depot");
  });
});

describe("hasCouriers", () => {
  it("пусто — false; FLEX — true; архивный FLEX не считается; запись дня без FLEX — true", async () => {
    expect(await hasCouriers(fakeDb({}).client, ORG.id)).toBe(false);
    expect(await hasCouriers(fakeDb({ employees: [emp("a", { is_flex: true })] }).client, ORG.id)).toBe(true);
    expect(await hasCouriers(fakeDb({ employees: [emp("a", { is_flex: true, archived_at: "2026-01-01T00:00:00Z" })] }).client, ORG.id)).toBe(false);
    expect(await hasCouriers(fakeDb({ employees: [emp("a")] }).client, ORG.id)).toBe(false);
    expect(
      await hasCouriers(fakeDb({ courier_day_entries: [entry("e", { plan_date: "2026-10-13", employee_id: "a", kind: "frei" })] }).client, ORG.id),
    ).toBe(true);
    // Чужие данные не в счёт.
    expect(await hasCouriers(fakeDb({ employees: [emp("a", { is_flex: true, organization_id: "other" })] }).client, ORG.id)).toBe(false);
  });
});

describe("placeSuggestions", () => {
  const e = (id: string, over: Row) => entry(id, { plan_date: "2026-10-01", employee_id: "a", kind: "other_place", place_org_id: null, ...over });
  it("свои названия живых записей за год: без повторов, обрезка пробелов, по алфавиту", async () => {
    const { client } = fakeDb({
      courier_day_entries: [
        e("1", { label: "Wien" }),
        e("2", { label: " Wien " }),
        e("3", { label: "Berlin" }),
        e("4", { label: "Zürich" }),
        e("5", { label: "Köln", removed_at: "2026-10-02T00:00:00Z" }), // снята
        e("6", { label: "Depot Nord", place_org_id: "loc-2" }), // локация из списка, не своё название
        e("7", { label: "Rom", kind: "tour_help" }),
        e("8", { label: "Paris", plan_date: "2025-10-13" }), // старше 365 дней
        e("9", { label: "Graz", plan_date: "2025-10-15" }), // ровно в окне
        e("10", { label: "  " }),
        e("11", { label: "Bonn", organization_id: "other" }),
      ],
    });
    expect(await placeSuggestions(client, ORG.id, TODAY)).toEqual(["Berlin", "Graz", "Wien", "Zürich"]);
  });
  it("нет записей — пустой список", async () => {
    expect(await placeSuggestions(fakeDb({}).client, ORG.id, TODAY)).toEqual([]);
  });
});

describe("firmLocations", () => {
  const session = (orgId: string, companyId: string | null) =>
    ({ organization: { id: orgId, parent_id: companyId && companyId !== orgId ? companyId : null }, company: companyId ? { id: companyId, name: "Firma" } : null }) as unknown as OrgSessionContext;
  const org = (id: string, parent: string | null, name: string, location_name: string | null = null) => ({ id, parent_id: parent, name, location_name });

  beforeEach(() => {
    adminTables = {
      organizations: [
        org("head", null, "Firma GmbH", "Zentrale"),
        org("d2", "head", "Depot Süd"),
        org("d1", "head", "Depot Nord"),
        org("alien", "other-head", "Чужое депо"),
        org("other-head", null, "Чужая фирма", "Чужая"),
      ],
    };
  });

  it("из депо: головная (с именем локации) и соседи, кроме своей, по порядку depotsFor", async () => {
    expect(await firmLocations(session("d1", "head"))).toEqual([
      { id: "head", name: "Zentrale" },
      { id: "d2", name: "Depot Süd" },
    ]);
  });
  it("из головной: только депо по алфавиту; чужая фирма не видна", async () => {
    expect(await firmLocations(session("head", "head"))).toEqual([
      { id: "d1", name: "Depot Nord" },
      { id: "d2", name: "Depot Süd" },
    ]);
  });
  it("головная без имени локации — пустое имя, подпись за вызывающим", async () => {
    adminTables.organizations[0].location_name = null;
    expect((await firmLocations(session("d1", "head")))[0]).toEqual({ id: "head", name: "" });
  });
  it("без company в сессии компания — сама активная организация", async () => {
    expect(await firmLocations(session("head", null))).toEqual([
      { id: "d1", name: "Depot Nord" },
      { id: "d2", name: "Depot Süd" },
    ]);
  });
  it("единственная локация — пустой список", async () => {
    adminTables.organizations = [org("solo", null, "Solo GmbH")];
    expect(await firmLocations(session("solo", "solo"))).toEqual([]);
  });
});

describe("исходник — замки, которые не видны поведением", () => {
  const src = readFileSync("src/lib/tourenplanung/courier-load.ts", "utf8");
  it('помечен "server-only"', () => {
    expect(src).toMatch(/^import "server-only";/m);
  });
  it("выборка записей дней идёт через readAll с порядком и range", () => {
    // Тело каждого readAll — до следующего readAll (или конца файла).
    const bodies = src.split("readAll(").slice(1);
    const mine = bodies.filter((c) => c.slice(0, 300).includes('"courier_day_entries"'));
    expect(mine.length).toBeGreaterThanOrEqual(2); // дни периода и подсказки мест
    for (const c of mine) {
      expect(c).toMatch(/\.order\(/);
      expect(c).toMatch(/\.range\(/);
    }
  });
  it("firmLocations читает организации сервисным ключом и помнит про гард", () => {
    const body = src.slice(src.indexOf("export async function firmLocations"));
    expect(body).toMatch(/createAdminClient\(\)/);
    expect(src).toMatch(/только после гарда/);
  });
  it("в клиентский payload не уезжают id аккаунтов коллег", () => {
    for (const m of src.matchAll(/\.select\(\s*"([^"]*)"/g)) expect(m[1]).not.toMatch(/created_by|removed_by/);
  });
});
