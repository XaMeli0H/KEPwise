import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OrgSessionContext } from "@/lib/auth/session";
import { firmLocations, hasCouriers, loadCourierPeriod, placeSuggestions } from "./courier-load";
import { buildCourierMonth } from "./courier-month";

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
  id, organization_id: ORG.id, origin_org_id: ORG.id, tour_id: null, place_org_id: null, label: "", note: "",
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

  it("живая запись ставит день, снятая — нет, и начало учёта снятую не помнит", async () => {
    const { client } = fakeDb({
      employees: [emp("anna", { is_flex: true })],
      courier_day_entries: [
        entry("e1", { plan_date: "2026-10-13", employee_id: "anna", kind: "frei" }),
        entry("e2", { plan_date: "2026-10-14", employee_id: "anna", kind: "frei", removed_at: "2026-10-14T08:00:00Z" }),
        // Ошибочная клетка 02.09: поставили и сразу убрали — начало учёта не сдвигается назад.
        entry("e0", { plan_date: "2026-09-02", employee_id: "anna", kind: "own_depot", removed_at: "2026-10-12T08:00:00Z" }),
      ],
    });
    const p = await loadCourierPeriod(client, ORG, WEEK, TODAY, { week: "mon_sat", state: null });
    const byDate = Object.fromEntries(p.days.map((d) => [d.date, d.state.kind]));
    expect(byDate["2026-10-13"]).toBe("frei");
    expect(byDate["2026-10-14"]).toBe("unassigned");
    expect(p.trackingFrom).toBe("2026-10-13");
  });

  it("сняли самую раннюю запись — начало учёта переезжает к следующей живой; живых нет — учёт не начат", async () => {
    const rows = (firstRemoved: boolean, secondRemoved: boolean) => [
      entry("a", { plan_date: "2026-10-05", employee_id: "anna", kind: "frei", removed_at: firstRemoved ? "2026-10-06T08:00:00Z" : null }),
      entry("b", { plan_date: "2026-10-13", employee_id: "anna", kind: "frei", removed_at: secondRemoved ? "2026-10-14T08:00:00Z" : null }),
    ];
    const from = async (a: boolean, b: boolean) =>
      (await loadCourierPeriod(fakeDb({ employees: [emp("anna", { is_flex: true })], courier_day_entries: rows(a, b) }).client, ORG, WEEK, TODAY, { week: "mon_sat", state: null })).trackingFrom;
    expect(await from(false, false)).toBe("2026-10-05");
    expect(await from(true, false)).toBe("2026-10-13");
    expect(await from(true, true)).toBeNull();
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

  it("начало учёта — только по записям, сделанным в этой локации: приехавшие с переведённым курьером не в счёт", async () => {
    const moved = (id: string, plan_date: string, over: Row = {}) =>
      entry(id, { plan_date, employee_id: "anna", kind: "frei", origin_org_id: "old-depot", ...over });
    const { client } = fakeDb({
      employees: [emp("anna", { is_flex: true })],
      courier_day_entries: [
        // История из прежней локации: organization_id уже здешний (переезд), origin — прежний.
        moved("m1", "2026-08-03"),
        moved("m2", "2026-08-04", { removed_at: "2026-08-04T08:00:00Z" }),
        // Локация, где запись сделана, удалена — origin обнулён: тоже не своя.
        moved("m3", "2026-07-01", { origin_org_id: null }),
        entry("own", { plan_date: "2026-10-13", employee_id: "anna", kind: "frei" }),
      ],
    });
    const p = await loadCourierPeriod(client, ORG, WEEK, TODAY, { week: "mon_sat", state: null });
    expect(p.trackingFrom).toBe("2026-10-13");
  });

  it("в локации только приехавшие записи — учёт ещё не начат, хотя сами дни в листе есть", async () => {
    const { client } = fakeDb({
      employees: [emp("anna", { is_flex: true })],
      courier_day_entries: [entry("m1", { plan_date: "2026-10-13", employee_id: "anna", kind: "frei", origin_org_id: "old-depot" })],
    });
    const p = await loadCourierPeriod(client, ORG, WEEK, TODAY, { week: "mon_sat", state: null });
    expect(p.trackingFrom).toBeNull();
    expect(p.days.find((d) => d.date === "2026-10-13")?.state.kind).toBe("frei");
  });

  describe("живое имя локации (спек § 5.2)", () => {
    const HEAD = "head-1";
    const DEPOT = { id: ORG.id, timezone: ORG.timezone, parent_id: HEAD };
    const orgs = [
      { id: HEAD, parent_id: null, name: "Firma GmbH", location_name: null },
      { id: ORG.id, parent_id: HEAD, name: "Depot Süd", location_name: null },
      { id: "loc-2", parent_id: HEAD, name: "Depot Nordstadt", location_name: null },
      { id: "alien", parent_id: "other-head", name: "Чужое депо", location_name: null },
    ];
    const place = (id: string, plan_date: string, place_org_id: string, label: string) =>
      entry(id, { plan_date, employee_id: "anna", kind: "other_place", place_org_id, label });
    const monthOf = (p: Awaited<ReturnType<typeof loadCourierPeriod>>) =>
      buildCourierMonth(p.days, { dates: WEEK, workdays: p.workdays, today: TODAY, trackingFrom: p.trackingFrom, external: true, where: (s) => s.kind });

    it("переименованная локация — одна подпись и один код в месяце", async () => {
      const { client } = fakeDb({
        employees: [emp("anna", { is_flex: true })],
        organizations: orgs,
        courier_day_entries: [place("e1", "2026-10-12", "loc-2", "Depot Nord"), place("e2", "2026-10-13", "loc-2", "Depot Nordstadt")],
      });
      const p = await loadCourierPeriod(client, DEPOT, WEEK, TODAY, { week: "mon_sat", state: null });
      const labels = p.days.filter((d) => d.state.kind === "other_place").map((d) => (d.state.kind === "other_place" ? d.state.label : ""));
      expect(labels).toEqual(["Depot Nordstadt", "Depot Nordstadt"]);
      expect(monthOf(p).legend).toEqual([{ code: "NOR", label: "Depot Nordstadt" }]);
    });

    it("головная без названия локации подписана названием компании — как в подписи при записи", async () => {
      const { client } = fakeDb({
        employees: [emp("anna", { is_flex: true })],
        organizations: orgs,
        courier_day_entries: [place("e1", "2026-10-12", HEAD, "Alte Firma")],
      });
      const p = await loadCourierPeriod(client, DEPOT, WEEK, TODAY, { week: "mon_sat", state: null });
      expect(p.days.find((d) => d.date === "2026-10-12")?.state).toEqual({ kind: "other_place", label: "Firma GmbH", custom: false });
    });

    it("локация, которую читатель не видит, — снимок; чужая фирма в справочник не попадает", async () => {
      const { client, calls } = fakeDb({
        employees: [emp("anna", { is_flex: true })],
        // RLS отдала читателю только его депо: соседнего «loc-2» среди строк нет.
        organizations: orgs.filter((o) => o.id !== "loc-2"),
        courier_day_entries: [place("e1", "2026-10-12", "loc-2", "Depot Nord"), place("e2", "2026-10-13", "alien", "Fremd")],
      });
      const p = await loadCourierPeriod(client, DEPOT, WEEK, TODAY, { week: "mon_sat", state: null });
      expect(p.days.find((d) => d.date === "2026-10-12")?.state).toEqual({ kind: "other_place", label: "Depot Nord", custom: false });
      // «alien» лежит в таблице двойника, но выборка ограничена своей компанией.
      expect(p.days.find((d) => d.date === "2026-10-13")?.state).toEqual({ kind: "other_place", label: "Fremd", custom: false });
      expect(calls.filter((c) => c.table === "organizations")).toHaveLength(1);
    });

    it("сбой чтения локаций экран не роняет: период загружен, место подписано снимком, сбой — в логе", async () => {
      const { client } = fakeDb(
        {
          employees: [emp("anna", { is_flex: true })],
          organizations: orgs,
          courier_day_entries: [place("e1", "2026-10-12", "loc-2", "Depot Nord"), entry("e2", { plan_date: "2026-10-13", employee_id: "anna", kind: "frei" })],
        },
        { organizations: "boom" },
      );
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        const p = await loadCourierPeriod(client, DEPOT, WEEK, TODAY, { week: "mon_sat", state: null });
        // Живое имя «Depot Nordstadt» прочитать не удалось — стоит снимок записи.
        expect(p.days.find((d) => d.date === "2026-10-12")?.state).toEqual({ kind: "other_place", label: "Depot Nord", custom: false });
        expect(p.days.find((d) => d.date === "2026-10-13")?.state.kind).toBe("frei");
        expect(p.days).toHaveLength(7);
        expect(logged).toHaveBeenCalledTimes(1);
        expect(logged.mock.calls[0].join(" ")).toMatch(/courier locations.*boom/);
      } finally {
        logged.mockRestore();
      }
    });

    it("а сбой чтения больничных в ту же секунду по-прежнему отказ: мягким стало только чтение имён", async () => {
      const { client } = fakeDb({ employees: [emp("anna", { is_flex: true })] }, { organizations: "boom", sick_leaves: "down" });
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        await expect(loadCourierPeriod(client, DEPOT, WEEK, TODAY, { week: "mon_sat", state: null })).rejects.toThrow(/sick_leaves.*down/);
      } finally {
        logged.mockRestore();
      }
    });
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

  describe("кто в месяце не работал — в месячном листе не стоит (решение 45)", () => {
    const OCT = Array.from({ length: 31 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);
    const NOW = "2026-10-20";
    const month = async (tables: Tables, external: boolean) => {
      const p = await loadCourierPeriod(fakeDb(tables).client, ORG, OCT, NOW, { week: "mon_fri", state: null });
      return buildCourierMonth(p.days, { dates: OCT, workdays: p.workdays, today: NOW, trackingFrom: p.trackingFrom, external, where: (s) => s.kind });
    };
    const anna = emp("anna", { is_flex: true });

    it("ушёл в августе и лежит в архиве — строки в октябре нет ни на экране, ни в файле", async () => {
      const tables = { employees: [anna, emp("gone", { is_flex: true, employed_until: "2026-08-31", archived_at: "2026-09-01T08:00:00Z" })] };
      for (const external of [false, true]) expect((await month(tables, external)).rows.map((r) => r.employee_id)).toEqual(["anna"]);
    });

    it("выходит в декабре — строки в октябре нет", async () => {
      const tables = { employees: [anna, emp("soon", { is_flex: true, employed_since: "2026-12-01" })] };
      for (const external of [false, true]) expect((await month(tables, external)).rows.map((r) => r.employee_id)).toEqual(["anna"]);
    });

    it("ушёл 7-го — строка есть, дни после ухода пустые", async () => {
      const tables = {
        employees: [emp("mid", { is_flex: true, employed_until: "2026-10-07" })],
        courier_day_entries: [entry("e1", { plan_date: "2026-10-05", employee_id: "mid", kind: "frei" })],
      };
      for (const external of [false, true]) {
        const m = await month(tables, external);
        expect(m.rows.map((r) => r.employee_id)).toEqual(["mid"]);
        const by = (d: string) => m.rows[0].cells.find((c) => c.date === d)!;
        expect(by("2026-10-05").code).toBe("FR");
        expect(by("2026-10-07").kind).toBe("unfilled"); // последний день работы — ещё его день
        expect(m.rows[0].cells.filter((c) => c.date > "2026-10-07").every((c) => c.kind === "blank" && !c.leftover)).toBe(true);
      }
    });

    it("ушёл раньше, но на день месяца осталась живая запись — на экране строка с помеченной клеткой, в файле строки нет", async () => {
      const tables = {
        employees: [anna, emp("gone", { is_flex: true, employed_until: "2026-08-31" })],
        courier_day_entries: [entry("e1", { plan_date: "2026-10-06", employee_id: "gone", kind: "own_depot", place_org_id: ORG.id, label: "Depot" })],
      };
      const screen = await month(tables, false);
      const row = screen.rows.find((r) => r.employee_id === "gone")!;
      expect(row.leftoverOnly).toBe(true);
      expect(row.cells.filter((c) => c.leftover).map((c) => c.date)).toEqual(["2026-10-06"]);
      expect((await month(tables, true)).rows.map((r) => r.employee_id)).toEqual(["anna"]);
    });

    it("стёртый по ст. 17 FLEX курьером не бывает: ни строки, ни дня — даже с живой записью", async () => {
      const tables = {
        employees: [
          anna,
          // Обезличивание оставляет is_flex и даты; имя — «Gelöschte Person», причина архива — метка стирания.
          emp("erased", { is_flex: true, full_name: "Gelöschte Person", archived_at: "2026-10-15T08:00:00Z", archive_reason: "DSGVO Art. 17" }),
          // Обычный архивный (уволен 15.10) с другой причиной — остаётся: первую половину месяца он работал.
          emp("fired", { is_flex: true, archived_at: "2026-10-15T08:00:00Z", archive_reason: "Kündigung" }),
        ],
        courier_day_entries: [entry("e1", { plan_date: "2026-10-06", employee_id: "erased", kind: "frei" })],
      };
      const p = await loadCourierPeriod(fakeDb(tables).client, ORG, OCT, NOW, { week: "mon_fri", state: null });
      expect(p.days.some((d) => d.employee_id === "erased")).toBe(false);
      // Доска своих людей не теряет: вход доски прежний.
      expect(p.input.employees.map((e) => e.id).sort()).toEqual(["anna", "erased", "fired"]);
      for (const external of [false, true]) {
        const m = await month(tables, external);
        expect(m.rows.map((r) => r.employee_id).sort()).toEqual(["anna", "fired"]);
        expect(JSON.stringify(m)).not.toMatch(/Gelöschte/);
      }
    });

    it("сбой чтения стёртых — отказ, а не лист со стёртым человеком", async () => {
      // Двойник роняет таблицу целиком: первым падает чтение сотрудников доски — отказ в любом случае.
      await expect(
        loadCourierPeriod(fakeDb({ employees: [anna] }, { employees: "boom" }).client, ORG, OCT, NOW, { week: "mon_fri", state: null }),
      ).rejects.toThrow(/employees|erased/);
    });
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
    // Одна снятая запись и ни одного FLEX — курьеров нет: подсказка, где выбирают FLEX, возвращается.
    expect(
      await hasCouriers(
        fakeDb({ employees: [emp("a")], courier_day_entries: [entry("e", { plan_date: "2026-10-13", employee_id: "a", kind: "frei", removed_at: "2026-10-13T09:00:00Z" })] }).client,
        ORG.id,
      ),
    ).toBe(false);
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
  it("начало учёта читается по origin_org_id; записям периода эта колонка не нужна", () => {
    expect(src).toMatch(/\.select\("plan_date"\)\s*\.eq\("organization_id", org\.id\)\s*\.eq\("origin_org_id", org\.id\)\s*\.is\("removed_at", null\)/);
    expect(src.match(/origin_org_id/g)?.length).toBeGreaterThanOrEqual(2);
    for (const m of src.matchAll(/\.select\(\s*"([^"]*)"/g)) expect(m[1]).not.toMatch(/origin_org_id/);
  });
  it("в клиентский payload не уезжают id аккаунтов коллег", () => {
    for (const m of src.matchAll(/\.select\(\s*"([^"]*)"/g)) expect(m[1]).not.toMatch(/created_by|removed_by/);
  });
});
