import { describe, expect, it } from "vitest";
import { loadReportVehicles } from "./vehicles-server";

// Подделка PostgREST: пишет фильтры каждого запроса. Список машин читается
// сервисным ключом — граница держится только на этих фильтрах.
type Call = { table: string; filters: [string, string, unknown][]; range: [number, number] | null };

function fakeDb(tables: Record<string, Record<string, unknown>[]>) {
  const calls: Call[] = [];
  const from = (table: string) => {
    const call: Call = { table, filters: [], range: null };
    calls.push(call);
    const b: Record<string, unknown> = {};
    const chain = (op: string) => (col: string, val: unknown) => { call.filters.push([op, col, val]); return b; };
    Object.assign(b, {
      select: () => b, order: () => b,
      range: (f: number, t: number) => { call.range = [f, t]; return b; },
      eq: chain("eq"), in: chain("in"), is: chain("is"),
      not: (col: string, _op: string, val: unknown) => { call.filters.push(["not", col, val]); return b; },
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
        let rows = tables[table] ?? [];
        for (const [op, col, val] of call.filters) {
          if (op === "in") rows = rows.filter((r) => (val as unknown[]).includes(r[col]));
          if (op === "eq") rows = rows.filter((r) => r[col] === val);
          if (op === "is") rows = rows.filter((r) => (r[col] ?? null) === val);
          if (op === "not") rows = rows.filter((r) => (r[col] ?? null) !== val);
        }
        if (call.range) rows = rows.slice(call.range[0], call.range[1] + 1);
        return Promise.resolve({ data: rows, error: null }).then(res, rej);
      },
    });
    return b;
  };
  return { db: { from } as never, calls };
}

const V = (id: string, org: string, extra: Record<string, unknown> = {}) => ({
  id, organization_id: org, fleet_number: id.toUpperCase(), plate_number: `B-${id}`, make: "Mercedes", model: "Sprinter",
  is_archived: false, archived_at: null, ...extra,
});

describe("машины для досье", () => {
  it("нет разрешённых локаций — пусто и ни одного запроса", async () => {
    const { db, calls } = fakeDb({});
    expect(await loadReportVehicles(db, [])).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("только разрешённые локации: чужая машина не попадает, фильтр в каждом запросе", async () => {
    const { db, calls } = fakeDb({
      vehicles: [V("a1", "org-a"), V("x1", "org-x"), V("a2", "org-a", { is_archived: true, archived_at: "2026-05-01T10:00:00Z" })],
      import_row_snapshots: [],
    });
    const list = await loadReportVehicles(db, ["org-a"]);
    expect(list.map((v) => v.id)).toEqual(["a1", "a2"]);
    for (const c of calls) expect(c.filters).toContainEqual(["in", "organization_id", ["org-a"]]);
    expect(calls.every((c) => c.range !== null)).toBe(true);
  });

  it("активные сверху, архивные ниже с датой; подпись и поиск", async () => {
    const { db } = fakeDb({
      vehicles: [V("z9", "org-a", { is_archived: true, archived_at: "2026-05-01T10:00:00Z" }), V("b2", "org-a", { make: null, model: null })],
      import_row_snapshots: [],
    });
    const [active, archived] = await loadReportVehicles(db, ["org-a"]);
    expect(active).toMatchObject({ id: "b2", archivedAt: null, label: "B-b2 · № B2", organizationId: "org-a" });
    expect(active.search).toContain("b2");
    expect(archived).toMatchObject({ id: "z9", archivedAt: "2026-05-01T10:00:00Z", label: "Mercedes Sprinter · B-z9 · № Z9" });
  });

  it("архив без даты (is_archived) всё равно архив", async () => {
    const { db } = fakeDb({ vehicles: [V("q1", "org-a", { is_archived: true }), V("q2", "org-a")], import_row_snapshots: [] });
    const list = await loadReportVehicles(db, ["org-a"]);
    expect(list.map((v) => [v.id, v.archived])).toEqual([["q2", false], ["q1", true]]);
  });

  it("«откат импорта» — только если запуск действительно откатан, запуски — в границе", async () => {
    const { db, calls } = fakeDb({
      vehicles: [
        V("r1", "org-a", { is_archived: true, archived_at: "2026-06-01T00:00:00Z" }),
        V("r2", "org-a", { is_archived: true, archived_at: "2026-06-01T00:00:00Z" }),
        V("r3", "org-a", { is_archived: true, archived_at: "2026-06-01T00:00:00Z" }),
      ],
      import_row_snapshots: [
        { id: "s1", organization_id: "org-a", table_name: "vehicles", record_id: "r1", run_id: "run-rolled", before: null },
        { id: "s2", organization_id: "org-a", table_name: "vehicles", record_id: "r2", run_id: "run-live", before: null },
        { id: "s3", organization_id: "org-a", table_name: "vehicles", record_id: "r3", run_id: "run-rolled", before: { plate_number: "x" } },
      ],
      import_runs: [
        { id: "run-rolled", organization_id: "org-a", rolled_back_at: "2026-06-01T00:00:00Z" },
        { id: "run-live", organization_id: "org-a", rolled_back_at: null },
      ],
    });
    const list = await loadReportVehicles(db, ["org-a"]);
    expect(list.filter((v) => v.importRolledBack).map((v) => v.id)).toEqual(["r1"]);
    const runs = calls.find((c) => c.table === "import_runs");
    expect(runs?.filters).toContainEqual(["in", "organization_id", ["org-a"]]);
  });

  it("активную машину снимками не проверяем", async () => {
    const { db, calls } = fakeDb({ vehicles: [V("a1", "org-a")] });
    await loadReportVehicles(db, ["org-a"]);
    expect(calls.map((c) => c.table)).toEqual(["vehicles"]);
  });

  it("тысячи архивных — список id режется на куски, адрес запроса не распухает", async () => {
    const many = Array.from({ length: 450 }, (_, i) => V(`m${i}`, "org-a", { is_archived: true, archived_at: "2026-01-01T00:00:00Z" }));
    const { db, calls } = fakeDb({ vehicles: many, import_row_snapshots: [] });
    const list = await loadReportVehicles(db, ["org-a"]);
    expect(list).toHaveLength(450);
    const snapCalls = calls.filter((c) => c.table === "import_row_snapshots");
    expect(snapCalls.length).toBeGreaterThan(1);
    for (const c of snapCalls) {
      const ids = c.filters.find(([op, col]) => op === "in" && col === "record_id")?.[2] as string[];
      expect(ids.length).toBeLessThanOrEqual(200);
    }
  });
});
