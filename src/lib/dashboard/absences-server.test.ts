// Загрузчики дашборда «Сотрудники» (отсутствия по дням, ближайшие события) в
// «Все локации» (07.10): читают депо из scopeOrgIds по тому же праву, что список
// (кадры, без кадров — автопарк), праздники — по земле депо человека, больничные
// депо вне отбора не читаются вовсе. Подставная база применяет eq/in, поэтому
// чтение «только активной» локации теряет людей второго депо, как в жизни.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
/** Фильтры по организации, как их задал загрузчик: «таблица:in:H,S». */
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
      b.lte = (c: string, v: string) => (filters.push((r) => String(r[c]) <= v), b);
      b.gte = (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), b);
      // Только форма загрузчика больничных: «ends_on.is.null,ends_on.gte.<дата>».
      b.or = (expr: string) => {
        const m = /^ends_on\.is\.null,ends_on\.gte\.(\d{4}-\d{2}-\d{2})$/.exec(expr);
        if (!m) throw new Error(`unexpected or(): ${expr}`);
        filters.push((r) => r.ends_on == null || String(r.ends_on) >= m[1]);
        return b;
      };
      b.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: (tables[table] ?? []).filter((r) => filters.every((f) => f(r))), error: null }).then(resolve);
      return b;
    },
  };
}
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient() }));

import { loadAbsenceDaily, loadUpcomingEvents } from "./absences-server";

const access = (m: Record<string, string>) => ({ is_owner: false, module_access: m });
// H — головная без своей земли (компания NI), S — Бавария, X — депо без права на кадры.
const depots = [
  { id: "H", name: "", isHead: true, federal_state: null },
  { id: "S", name: "Süd", isHead: false, federal_state: "BY" },
  { id: "X", name: "Ost", isHead: false, federal_state: "BE" },
];
const base = {
  isPlatformAdmin: false,
  organization: { id: "H", timezone: "Europe/Berlin", vacation_week: "mon_fri", federal_state: null },
  company: { id: "H", federal_state: "NI", vacation_week: "mon_fri" },
  membership: { is_owner: false, module_access: { hr: "view" } },
  depots,
};
const allSession = (over: Record<string, unknown> = {}) =>
  ({
    ...base,
    scope: {
      all: true,
      eligible: true,
      orgIds: ["H", "S", "X"],
      access: { H: access({ hr: "view" }), S: access({ hr: "view" }), X: access({ fleet: "view" }) },
    },
    ...over,
  }) as unknown as SessionContext;
const normalSession = (over: Record<string, unknown> = {}) =>
  ({ ...base, scope: { all: false, eligible: true }, ...over }) as unknown as SessionContext;

const emp = (id: string, org: string, birth: string | null = null, archived: string | null = null) => ({
  id,
  full_name: id.toUpperCase(),
  birth_date: birth,
  archived_at: archived,
  organization_id: org,
});

describe("дашборд «Сотрудники»: отсутствия и события по депо", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // Пн 25.05.2026, Pfingstmontag; 04.06 — Fronleichnam только в BY.
    vi.setSystemTime(new Date("2026-05-25T10:00:00Z"));
    orgFilters = [];
    tables = {
      employees: [emp("h1", "H", "1990-05-30"), emp("s1", "S", "1991-06-01"), emp("x1", "X", "1992-05-27")],
      leaves: [
        { employee_id: "h1", leave_type: "vacation", starts_on: "2026-06-01", ends_on: "2026-06-05", organization_id: "H" },
        { employee_id: "s1", leave_type: "vacation", starts_on: "2026-06-02", ends_on: "2026-06-03", organization_id: "S" },
        { employee_id: "x1", leave_type: "vacation", starts_on: "2026-06-01", ends_on: "2026-06-05", organization_id: "X" },
      ],
      sick_leaves: [
        { employee_id: "s1", starts_on: "2026-05-26", ends_on: "2026-05-27", organization_id: "S" },
        { employee_id: "x1", starts_on: "2026-05-26", ends_on: null, organization_id: "X" },
      ],
    };
  });
  afterEach(() => vi.useRealTimers());

  const day = (days: { date: string }[], date: string) => days.find((d) => d.date === date)!;

  it("«Все локации»: люди H и S вместе, депо X без права на кадры не читается вовсе", async () => {
    const r = await loadAbsenceDaily(allSession());
    expect(orgFilters.sort()).toEqual(["employees:in:H,S", "leaves:in:H,S", "sick_leaves:in:H,S"]);
    // 02.06: отпуск h1 и s1 — двое (x1 не в отборе).
    expect(day(r.days, "2026-06-02")).toMatchObject({ vacation: 2, sick: 0 });
    // 26.05: больничный s1; открытый больничный x1 не прочитан — сноски нет.
    expect(day(r.days, "2026-05-26")).toMatchObject({ sick: 1 });
    expect(r.openSick).toBe(false);
  });

  it("«Все локации»: праздник — по земле депо человека (NI у H из компании, BY у S)", async () => {
    const r = await loadAbsenceDaily(allSession());
    expect(day(r.days, "2026-05-25")).toMatchObject({ offDay: true, holiday: "whitMonday" });
    expect(day(r.days, "2026-05-25")).not.toHaveProperty("holidayOrgs");
    expect(day(r.days, "2026-06-04")).toMatchObject({ offDay: false, holiday: "corpusChristi", holidayOrgs: ["S"], vacation: 1 });
  });

  it("«Все локации» без кадров у зрителя: депо — по праву на автопарк, как у списка", async () => {
    const s = allSession({
      membership: { is_owner: false, module_access: { fleet: "view" } },
      scope: {
        all: true,
        eligible: true,
        orgIds: ["H", "S", "X"],
        access: { H: access({ fleet: "view" }), S: access({ hr: "view" }), X: access({ fleet: "view" }) },
      },
    });
    await loadAbsenceDaily(s);
    expect(orgFilters.sort()).toEqual(["employees:in:H,X", "leaves:in:H,X", "sick_leaves:in:H,X"]);
  });

  it("провайдер: больничных не читаем ни в одном депо", async () => {
    const r = await loadAbsenceDaily(allSession({ isPlatformAdmin: true }));
    expect(orgFilters.some((f) => f.startsWith("sick_leaves"))).toBe(false);
    expect(r.sickHidden).toBe(true);
  });

  it("обычный режим: только активная локация, праздники её земли, без перечня депо", async () => {
    const r = await loadAbsenceDaily(normalSession());
    expect(orgFilters.sort()).toEqual(["employees:in:H", "leaves:in:H", "sick_leaves:in:H"]);
    expect(day(r.days, "2026-06-02")).toMatchObject({ vacation: 1, sick: 0 });
    // NI: Fronleichnam нет.
    expect(day(r.days, "2026-06-04")).toEqual({ date: "2026-06-04", vacation: 1, sick: 0, other: 0, offDay: false });
  });

  it("«Ближайшие»: дни рождения людей H и S с их депо, праздник S назван с депо", async () => {
    const r = await loadUpcomingEvents(allSession());
    expect(r.stateMissing).toBe(false);
    expect(r.missingOrgs).toEqual([]);
    expect(r.events).toEqual([
      { kind: "holiday", date: "2026-05-25", holiday: "whitMonday" },
      { kind: "birthday", date: "2026-05-30", employeeId: "h1", name: "H1", orgId: "H" },
      { kind: "birthday", date: "2026-06-01", employeeId: "s1", name: "S1", orgId: "S" },
      { kind: "holiday", date: "2026-06-04", holiday: "corpusChristi", holidayOrgs: ["S"] },
    ]);
    // x1 (27.05) — из депо без права: его дня рождения нет.
  });

  it("«Ближайшие»: депо без земли (ни своей, ни у компании) названо отдельно", async () => {
    const r = await loadUpcomingEvents(allSession({ company: { id: "H", federal_state: null, vacation_week: "mon_fri" } }));
    expect(r.stateMissing).toBe(false);
    expect(r.missingOrgs).toEqual(["H"]);
    expect(r.events.find((e) => e.date === "2026-05-25")).toEqual({
      kind: "holiday",
      date: "2026-05-25",
      holiday: "whitMonday",
      holidayOrgs: ["S"],
    });
  });

  it("«Ближайшие», обычный режим: как прежде — земля активной, без депо у строк", async () => {
    const r = await loadUpcomingEvents(normalSession());
    expect(r.stateMissing).toBe(false);
    expect(r.events.slice(0, 2)).toEqual([
      { kind: "holiday", date: "2026-05-25", holiday: "whitMonday" },
      { kind: "birthday", date: "2026-05-30", employeeId: "h1", name: "H1" },
    ]);
  });
});
