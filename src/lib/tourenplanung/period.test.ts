import { describe, expect, it } from "vitest";
import { buildBoard, driverOfTourOnDay, type BoardEmployee, type BoardTour } from "./board";
import { loadPlanContext, loadTourDays, mergePlanContexts, planDays } from "./period";
import type { TourPlanEntry } from "@/types/database";

// Сентябрь 2026: 14-е — понедельник, 16-е — среда, 20-е — воскресенье.
const TODAY = "2026-09-17";

const emp = (id: string, over: Partial<BoardEmployee> = {}) => ({
  id,
  full_name: id,
  is_driver: true,
  is_flex: false,
  employed_since: "2024-01-01",
  internship_started_on: null,
  employed_until: null,
  archived_at: null,
  ...over,
});
const tour = (id: string, num: string, stamm: string | null, over: Partial<BoardTour> = {}) => ({
  id, tour_number: num, zone: null, is_active: true, assigned_employee_id: stamm, ...over,
});
let seq = 0;
const entry = (over: Partial<TourPlanEntry> & { plan_date: string; employee_id: string; kind: TourPlanEntry["kind"] }): TourPlanEntry => ({
  id: `e${++seq}`,
  organization_id: "org",
  tour_id: null,
  with_employee_id: null,
  created_by: null,
  created_at: "2026-08-01T10:00:00Z",
  removed_by: null,
  removed_at: null,
  ...over,
});

type Rows = Partial<Record<"tours" | "employees" | "vehicles" | "leaves" | "sick_leaves" | "tour_plan_entries" | "courier_day_entries", object[]>>;

/**
 * Поддельный PostgREST: понимает ровно те фильтры, что стоят в load.ts (eq, is,
 * gte, lte, in) и `range`. Фильтры не игнорируются намеренно: иначе тест на
 * архивный тур ничего бы не доказал — `is_active = true` должен реально резать.
 * `.or()` (открытый больничный) пропускаем: тестовые больничные закрыты датой.
 */
function fakeDb(rows: Rows, fail?: keyof Rows) {
  const calls: string[] = [];
  const client = {
    from(table: keyof Rows) {
      calls.push(table);
      const data = (rows[table] ?? []) as Record<string, unknown>[];
      const keep: ((r: Record<string, unknown>) => boolean)[] = [];
      // Привязку к организации подделка не проверяет: тест про водителей, а не про RLS.
      const skip = (c: string) => c === "organization_id";
      let from = 0;
      let to = Number.MAX_SAFE_INTEGER;
      const b: Record<string, unknown> = {
        select: () => b,
        order: () => b,
        or: () => b,
        eq: (c: string, v: unknown) => (keep.push((r) => skip(c) || r[c] === v), b),
        is: (c: string, v: unknown) => (keep.push((r) => r[c] === v), b),
        gte: (c: string, v: string) => (keep.push((r) => String(r[c]) >= v), b),
        lte: (c: string, v: string) => (keep.push((r) => String(r[c]) <= v), b),
        in: (c: string, v: unknown[]) => (keep.push((r) => v.includes(r[c])), b),
        range: (a: number, z: number) => ((from = a), (to = z), b),
        then: (resolve: (v: { data: unknown[] | null; error: { message: string } | null }) => unknown) =>
          Promise.resolve(
            table === fail
              ? { data: null, error: { message: "boom" } }
              : { data: data.filter((r) => keep.every((f) => f(r))).slice(from, to + 1), error: null },
          ).then(resolve),
      };
      return b;
    },
  };
  return { client: client as never, calls };
}

/** Кто вёл тур в конкретный день — по выдаче loadTourDays. */
const driverOn = (days: { day: string; tourId: string; employeeId: string | null }[], tourId: string, day: string) =>
  days.find((d) => d.tourId === tourId && d.day === day)?.employeeId ?? null;

describe("planDays — дни, по которым бывает план", () => {
  it("воскресенье не берём никогда: плана на него нет, а Stammfahrer иначе «ездил бы» и в выходной", () => {
    const days = planDays("2026-09-14", "2026-09-20");
    expect(days).toEqual(["2026-09-14", "2026-09-15", "2026-09-16", "2026-09-17", "2026-09-18"]);
  });
  it("рабочая суббота компании (134) считается, обычная — нет", () => {
    expect(planDays("2026-09-14", "2026-09-20", "mon_sat")).toContain("2026-09-19");
    expect(planDays("2026-09-14", "2026-09-20")).not.toContain("2026-09-19");
  });
  it("окно наизнанку (to раньше from) — пусто, а не бесконечный цикл", () => {
    expect(planDays("2026-09-20", "2026-09-14")).toEqual([]);
  });
});

describe("driverOfTourOnDay — ответ берётся с доски, а не считается заново", () => {
  it("замена вытесняет Stammfahrer: в среду едет заменяющий", () => {
    const board = buildBoard({
      days: ["2026-09-15", "2026-09-16"],
      today: TODAY,
      tours: [tour("t1", "6401", "stamm")],
      employees: [emp("stamm"), emp("rep")],
      vehicles: [],
      absences: [],
      entries: [entry({ plan_date: "2026-09-16", employee_id: "rep", kind: "replacement", tour_id: "t1" })],
    });
    expect(driverOfTourOnDay(board, "t1", "2026-09-15")).toBe("stamm");
    expect(driverOfTourOnDay(board, "t1", "2026-09-16")).toBe("rep");
  });
  it("незнакомый тур или день вне доски — null, а не исключение", () => {
    const board = buildBoard({ days: ["2026-09-15"], today: TODAY, tours: [], employees: [], vehicles: [], absences: [], entries: [] });
    expect(driverOfTourOnDay(board, "нет-такого", "2026-09-15")).toBeNull();
    expect(driverOfTourOnDay(board, "t1", "2026-01-01")).toBeNull();
  });
});

describe("loadTourDays — период любой длины", () => {
  it("замена в среду отдаёт заменяющего, а не Stammfahrer: перепробег спросят с того, кто ехал", async () => {
    const { client } = fakeDb({
      tours: [tour("t1", "6401", "stamm")],
      employees: [emp("stamm"), emp("rep")],
      tour_plan_entries: [entry({ plan_date: "2026-09-16", employee_id: "rep", kind: "replacement", tour_id: "t1" })],
    });
    const days = await loadTourDays(client, "org", "2026-09-14", "2026-09-18", TODAY);
    expect(driverOn(days, "t1", "2026-09-15")).toBe("stamm");
    expect(driverOn(days, "t1", "2026-09-16")).toBe("rep");
    expect(driverOn(days, "t1", "2026-09-17")).toBe("stamm");
  });

  it("FLEX-водитель, ушедший позже, за прошлый период остаётся водителем дня (OPS M3)", async () => {
    // Уволен 30.09 и в архиве с 01.10: аудит за середину сентября не теряет его дни.
    const { client } = fakeDb({
      tours: [tour("t2", "6402", null)],
      employees: [emp("flexy", { is_flex: true, employed_until: "2026-09-30", archived_at: "2026-10-01T08:00:00Z" })],
      tour_plan_entries: [entry({ plan_date: "2026-09-15", employee_id: "flexy", kind: "flex", tour_id: "t2" })],
    });
    const days = await loadTourDays(client, "org", "2026-09-14", "2026-09-18", "2026-10-05");
    expect(driverOn(days, "t2", "2026-09-15")).toBe("flexy");
  });

  it("FLEX-водитель на туре без хозяина: день его, остальные дни тура ничьи", async () => {
    const { client } = fakeDb({
      tours: [tour("t2", "6402", null)],
      employees: [emp("flexy", { is_flex: true })],
      tour_plan_entries: [entry({ plan_date: "2026-09-15", employee_id: "flexy", kind: "flex", tour_id: "t2" })],
    });
    const days = await loadTourDays(client, "org", "2026-09-14", "2026-09-18", TODAY);
    expect(driverOn(days, "t2", "2026-09-15")).toBe("flexy");
    expect(driverOn(days, "t2", "2026-09-14")).toBeNull();
  });

  it("день отпуска без замены — null: дыру нельзя записать на отсутствующего", async () => {
    const { client } = fakeDb({
      tours: [tour("t1", "6401", "stamm")],
      employees: [emp("stamm")],
      leaves: [{ employee_id: "stamm", starts_on: "2026-09-15", ends_on: "2026-09-16", leave_type: "vacation" }],
      sick_leaves: [{ employee_id: "stamm", starts_on: "2026-09-17", ends_on: "2026-09-17" }],
    });
    const days = await loadTourDays(client, "org", "2026-09-14", "2026-09-18", TODAY);
    expect(driverOn(days, "t1", "2026-09-14")).toBe("stamm");
    expect(driverOn(days, "t1", "2026-09-15")).toBeNull();
    expect(driverOn(days, "t1", "2026-09-16")).toBeNull();
    expect(driverOn(days, "t1", "2026-09-17")).toBeNull(); // больничный — та же дыра
    // День в периоде есть даже без водителя: вызывающий должен видеть, что день пропущен.
    expect(days.some((d) => d.tourId === "t1" && d.day === "2026-09-15")).toBe(true);
  });

  it("архивный тур за прошлый месяц виден: архив закрытого тура не стирает историю находок (решение 51)", async () => {
    const { client } = fakeDb({
      tours: [tour("t9", "6409", "stamm", { is_active: false })],
      employees: [emp("stamm")],
    });
    const past = await loadTourDays(client, "org", "2026-08-03", "2026-08-07", TODAY);
    expect(driverOn(past, "t9", "2026-08-05")).toBe("stamm");
    expect(past.filter((d) => d.tourId === "t9")).toHaveLength(5);
  });

  it("архивный тур в будущее не переносится: по закрытому туру никто не поедет", async () => {
    const { client } = fakeDb({
      tours: [tour("t9", "6409", "stamm", { is_active: false }), tour("t1", "6401", "stamm")],
      employees: [emp("stamm")],
    });
    const future = await loadTourDays(client, "org", "2026-09-21", "2026-09-25", TODAY);
    expect(future.some((d) => d.tourId === "t9")).toBe(false);
    expect(future.filter((d) => d.tourId === "t1")).toHaveLength(5);
  });

  it("период в 31 день грузится одним вызовом на таблицу, а не запросом на день", async () => {
    const { client, calls } = fakeDb({
      tours: [tour("t1", "6401", "stamm"), tour("t2", "6402", "stamm2")],
      employees: [emp("stamm"), emp("stamm2")],
    });
    const days = await loadTourDays(client, "org", "2026-08-01", "2026-08-31", TODAY);
    // Август 2026: 21 рабочий день пн–пт, два тура.
    expect(new Set(days.map((d) => d.day)).size).toBe(21);
    expect(days).toHaveLength(42);
    // Шесть таблиц — шесть запросов (строк меньше страницы, второй страницы нет).
    expect(calls).toHaveLength(6);
    expect(calls.filter((c) => c === "tours")).toHaveLength(1);
    expect(calls.filter((c) => c === "tour_plan_entries")).toHaveLength(1);
  });
});

describe("loadPlanContext — план, люди, отсутствия и отметки листа курьеров", () => {
  it("подмена: водитель дня — заменяющий, штатный остаётся в stammId", async () => {
    const { client } = fakeDb({
      tours: [tour("t1", "6401", "stamm")],
      employees: [emp("stamm"), emp("rep"), emp("c1", { is_flex: true })],
      leaves: [{ employee_id: "stamm", starts_on: "2026-09-15", ends_on: "2026-09-16", leave_type: "vacation" }],
      tour_plan_entries: [entry({ plan_date: "2026-09-15", employee_id: "rep", kind: "replacement", tour_id: "t1" })],
    });
    const ctx = await loadPlanContext(client, "org", "2026-09-14", "2026-09-18", TODAY);
    const on = (day: string) => ctx.days.find((d) => d.tourId === "t1" && d.day === day);
    expect(on("2026-09-14")).toMatchObject({ employeeId: "stamm", stammId: "stamm" });
    expect(on("2026-09-15")).toMatchObject({ employeeId: "rep", stammId: "stamm" });
    expect(on("2026-09-16")).toMatchObject({ employeeId: null, stammId: "stamm" });
    expect(ctx.employees.map((e) => e.id).sort()).toEqual(["c1", "rep", "stamm"]);
    expect(ctx.absences).toContainEqual({ employee_id: "stamm", starts_on: "2026-09-15", ends_on: "2026-09-16", reason: "vacation" });
  });

  it("штатный уволен — stammId пуст со дня после последнего рабочего", async () => {
    const { client } = fakeDb({ tours: [tour("t2", "6402", "gone")], employees: [emp("gone", { employed_until: "2026-09-15" })] });
    const ctx = await loadPlanContext(client, "org", "2026-09-14", "2026-09-18", TODAY);
    expect(ctx.days.find((d) => d.day === "2026-09-15")?.stammId).toBe("gone");
    expect(ctx.days.find((d) => d.day === "2026-09-16")?.stammId).toBeNull();
  });

  it("штатного нет в списке локации (переведён) — stammId пуст", async () => {
    const { client } = fakeDb({ tours: [tour("t3", "6403", "moved")], employees: [] });
    const ctx = await loadPlanContext(client, "org", "2026-09-14", "2026-09-18", TODAY);
    expect(ctx.days.every((d) => d.stammId === null)).toBe(true);
  });

  it("отметки листа: только живые Frei и «в другом месте»", async () => {
    const { client } = fakeDb({
      courier_day_entries: [
        { employee_id: "c1", plan_date: "2026-09-15", kind: "frei", removed_at: "2026-09-10T08:00:00Z" },
        { employee_id: "c1", plan_date: "2026-09-16", kind: "frei", removed_at: null },
        { employee_id: "c1", plan_date: "2026-09-17", kind: "other_place", removed_at: null },
        { employee_id: "c1", plan_date: "2026-09-18", kind: "own_depot", removed_at: null },
      ],
    });
    const ctx = await loadPlanContext(client, "org", "2026-09-14", "2026-09-18", TODAY);
    expect(ctx.marks).toEqual([
      { employeeId: "c1", day: "2026-09-16", kind: "frei" },
      { employeeId: "c1", day: "2026-09-17", kind: "other_place" },
    ]);
  });

  it("сбой чтения больничных — исключение, а не норма в больной день", async () => {
    const { client } = fakeDb({ tours: [tour("t1", "6401", "stamm")], employees: [emp("stamm")] }, "sick_leaves");
    await expect(loadPlanContext(client, "org", "2026-09-14", "2026-09-18", TODAY)).rejects.toThrow("sick_leaves");
  });

  it("сбой чтения листа курьеров — исключение", async () => {
    const { client } = fakeDb({}, "courier_day_entries");
    await expect(loadPlanContext(client, "org", "2026-09-14", "2026-09-18", TODAY)).rejects.toThrow("courier_day_entries");
  });

  it("окно без рабочих дней — пустой ответ без чтений", async () => {
    const { client, calls } = fakeDb({});
    const ctx = await loadPlanContext(client, "org", "2026-09-20", "2026-09-20", TODAY);
    expect(ctx).toEqual({ days: [], employees: [], absences: [], marks: [] });
    expect(calls).toHaveLength(0);
  });

  it("loadTourDays тоже несёт stammId и по-прежнему без листа курьеров", async () => {
    const { client, calls } = fakeDb({ tours: [tour("t1", "6401", "stamm")], employees: [emp("stamm")] });
    const days = await loadTourDays(client, "org", "2026-09-14", "2026-09-18", TODAY);
    expect(days[0].stammId).toBe("stamm");
    expect(calls).not.toContain("courier_day_entries");
  });
});

describe("mergePlanContexts — локации компании в один вход", () => {
  it("дни, отсутствия и отметки складываются, люди — без повторов", () => {
    const a = { days: [{ day: "2026-09-14", tourId: "t1", employeeId: "e1", stammId: "e1" }], employees: [emp("e1")], absences: [], marks: [] };
    const b = {
      days: [{ day: "2026-09-14", tourId: "t9", employeeId: "e2", stammId: null }],
      employees: [emp("e1"), emp("e2")],
      absences: [{ employee_id: "e2", starts_on: "2026-09-15", ends_on: null, reason: "sick" as const }],
      marks: [{ employeeId: "e2", day: "2026-09-16", kind: "frei" as const }],
    };
    const m = mergePlanContexts([a, b]);
    expect(m.days.map((d) => d.tourId)).toEqual(["t1", "t9"]);
    expect(m.employees.map((e) => e.id)).toEqual(["e1", "e2"]);
    expect(m.absences).toHaveLength(1);
    expect(m.marks).toHaveLength(1);
    expect(mergePlanContexts([])).toEqual({ days: [], employees: [], absences: [], marks: [] });
  });
});
