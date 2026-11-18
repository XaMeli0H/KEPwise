import { describe, expect, it, vi } from "vitest";
import { collectVehicleDossier, DossierScopeError } from "./collect-server";

// Голова компании — отдельный запрос служебным клиентом; в этих тестах компания всегда "co".
vi.mock("@/lib/fuel-audit/fuel-org-server", () => ({ fuelHeadOf: async () => "co" }));

// Подделка клиента PostgREST: записывает фильтры каждого запроса (приём из
// src/lib/personnel/release-server.test.ts). Сервисный ключ обходит RLS, поэтому
// граница досье держится только на этих фильтрах — их и проверяем.
type Call = { table: string; filters: [string, string, unknown][] };
type Reply = { data: unknown; error: { message: string } | null };

const ok = (data: unknown): Reply => ({ data, error: null });
const ORGS = ["org-a", "org-b", "co"].map((id) => ({ id, name: id, location_name: null, parent_id: id === "co" ? null : "co", timezone: "Europe/Berlin" }));

/** По одной строке на каждого родителя — чтобы второй круг запросов действительно выполнялся. */
function world(table: string): Reply {
  switch (table) {
    case "organizations": return ok(ORGS);
    case "vehicle_handovers": return ok([{ id: "h1" }]);
    case "vehicle_damage_inspections": return ok([{ id: "i1" }]);
    case "repairs": return ok([{ id: "r1" }]);
    case "vehicle_damage_repairs": return ok([{ id: "dr1" }]);
    case "import_row_snapshots": return ok([{ run_id: "run1" }]);
    default: return ok([]);
  }
}

function fakeDb(vehicleOrg: string | null, reply: (table: string) => Reply | undefined = () => undefined) {
  const calls: Call[] = [];
  const builder = (table: string) => {
    const call: Call = { table, filters: [] };
    calls.push(call);
    const b: Record<string, unknown> = {};
    const chain = (op: string) => (col: string, val: unknown) => { call.filters.push([op, col, val]); return b; };
    Object.assign(b, {
      select: () => b, order: () => b, range: () => b, limit: () => b,
      eq: chain("eq"), neq: chain("neq"), in: chain("in"), is: chain("is"), gte: chain("gte"), lte: chain("lte"),
      lt: chain("lt"), or: (expr: string) => { call.filters.push(["or", "", expr]); return b; },
      not: (col: string, _op: string, val: unknown) => { call.filters.push(["not", col, val]); return b; },
      maybeSingle: async () => ({
        data: table === "vehicles" && vehicleOrg ? { id: "veh", organization_id: vehicleOrg, assigned_employee_id: null, is_archived: true } : null,
        error: null,
      }),
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(reply(table) ?? world(table)).then(res, rej),
    });
    return b;
  };
  return { db: { from: builder, storage: {} } as never, calls };
}

const params = {
  vehicleId: "veh", period: { from: null, to: null }, locale: "de" as const, format: "pdf" as const,
  attachments: "none" as const, showNames: false, sections: [],
};
const COMPANY_ORGS = ["org-a", "org-b", "co"];
const SECOND_ROUND = [
  "vehicle_handover_signatures", "vehicle_handover_photos", "vehicle_handover_report_hashes",
  "vehicle_damage_marks", "vehicle_damage_inspection_completions", "vehicle_damage_signatures",
  "vehicle_damage_report_hashes", "vehicle_damage_repair_items", "repair_parts",
];

describe("сборщик досье: граница", () => {
  it("машина вне разрешённых локаций — null, дальше запросов нет", async () => {
    const { db, calls } = fakeDb(null);
    expect(await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "co" }, params)).toBeNull();
    expect(calls.map((c) => c.table)).toEqual(["vehicles"]);
  });

  it("нет разрешённых локаций — null без единого запроса", async () => {
    const { db, calls } = fakeDb("org-a");
    expect(await collectVehicleDossier(db, { orgIds: [], companyId: "co" }, params)).toBeNull();
    expect(calls).toEqual([]);
  });

  it("первый запрос машины ограничен разрешёнными локациями", async () => {
    const { db, calls } = fakeDb("org-a");
    await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "co" }, params);
    expect(calls[0].table).toBe("vehicles");
    expect(calls[0].filters).toContainEqual(["in", "organization_id", ["org-a"]]);
    expect(calls[0].filters).toContainEqual(["eq", "id", "veh"]);
  });

  it("каждый запрос дочерних таблиц машины несёт организацию", async () => {
    const { db, calls } = fakeDb("org-a");
    await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "co" }, params);
    // company_transfers (237) без organization_id: граница — target_org и target_id (тест ниже).
    const scoped = calls.slice(1).filter((c) => !["organizations", "service_plan_items", "vehicle_service_points", "company_transfers", "fuel_transactions"].includes(c.table));
    expect(scoped.length).toBeGreaterThan(20);
    for (const c of scoped) {
      expect(c.filters.some(([, col]) => col === "organization_id"), `${c.table} без organization_id`).toBe(true);
    }
  });

  it("строки машины — по организации самой машины, а не по всем разрешённым", async () => {
    const { db, calls } = fakeDb("org-b");
    await collectVehicleDossier(db, { orgIds: ["org-a", "org-b"], companyId: "co" }, params);
    const byVehicle = calls.slice(1).filter((c) => c.filters.some(([op, col]) => op === "eq" && col === "vehicle_id"));
    // Единственное чтение машины шире её локации — показания пробега ДЛЯ РАСХОДА ТОПЛИВА: по
    // локациям компании машины, как их читает аудит (ниже — отдельной проверкой).
    const fuelOdometer = (c: Call) => c.table === "vehicle_odometer_entries" && c.filters.some(([op, col]) => op === "in" && col === "organization_id");
    const vehicleScoped = byVehicle.filter((c) => c.table !== "vehicle_service_points" && c.table !== "fuel_transactions" && !fuelOdometer(c));
    expect(vehicleScoped.length).toBeGreaterThan(8);
    for (const c of vehicleScoped) {
      expect(c.filters, c.table).toContainEqual(["eq", "organization_id", "org-b"]);
    }
  });

  it("показания для расхода топлива — по локациям КОМПАНИИ машины (как в аудите), журнал раздела — по её локации", async () => {
    const { db, calls } = fakeDb("org-b");
    await collectVehicleDossier(db, { orgIds: ["org-b"], companyId: "co" }, params);
    const odo = calls.filter((c) => c.table === "vehicle_odometer_entries");
    // Чтение исправлений актов (по handover_id) — отдельное: здесь только чтения по машине.
    const byVeh = odo.filter((c) => c.filters.some(([op, col]) => op === "eq" && col === "vehicle_id"));
    const wide = byVeh.filter((c) => c.filters.some(([op, col]) => op === "in" && col === "organization_id"));
    expect(wide).toHaveLength(1);
    // Граница — организации компании из базы, а не список разрешённых локаций из запроса.
    expect(wide[0].filters).toContainEqual(["in", "organization_id", COMPANY_ORGS]);
    expect(wide[0].filters).toContainEqual(["eq", "vehicle_id", "veh"]);
    expect(wide[0].filters).toContainEqual(["is", "voided_at", null]);
    // Остальные чтения журнала — по локации машины.
    const narrow = byVeh.filter((c) => c !== wide[0]);
    expect(narrow.length).toBeGreaterThan(0);
    for (const c of narrow) expect(c.filters).toContainEqual(["eq", "organization_id", "org-b"]);
  });

  it("заправки — из головы компании по машине, без аннулированных (230)", async () => {
    const { db, calls } = fakeDb("org-b");
    await collectVehicleDossier(db, { orgIds: ["org-a", "org-b"], companyId: "co" }, params);
    const tx = calls.filter((c) => c.table === "fuel_transactions");
    expect(tx).toHaveLength(1);
    expect(tx[0].filters).toContainEqual(["eq", "organization_id", "co"]);
    expect(tx[0].filters).toContainEqual(["eq", "vehicle_id", "veh"]);
    expect(tx[0].filters).toContainEqual(["is", "voided_at", null]);
  });

  it("второй круг (подписи, фото, хеши, отметки, позиции, запчасти) — по организации машины", async () => {
    const { db, calls } = fakeDb("org-b");
    await collectVehicleDossier(db, { orgIds: ["org-a", "org-b"], companyId: "co" }, params);
    for (const t of SECOND_ROUND) {
      const c = calls.find((x) => x.table === t);
      expect(c, `${t} не запрошена`).toBeDefined();
      expect(c!.filters, t).toContainEqual(["eq", "organization_id", "org-b"]);
    }
  });

  it("хеши актов — отдельно по осмотрам и по ремонтам повреждений, без or со всеми id", async () => {
    const { db, calls } = fakeDb("org-a");
    await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "co" }, params);
    const hashes = calls.filter((x) => x.table === "vehicle_damage_report_hashes");
    expect(hashes).toHaveLength(2);
    expect(hashes.some((c) => c.filters.some(([op]) => op === "or"))).toBe(false);
    expect(hashes.map((c) => c.filters.find(([op]) => op === "in"))).toEqual([["in", "inspection_id", ["i1"]], ["in", "repair_id", ["dr1"]]]);
  });

  it("хеши: пустая половина без запроса, обе пустые — запросов нет", async () => {
    const noRepairs = fakeDb("org-a", (t) => (t === "vehicle_damage_repairs" ? ok([]) : undefined));
    await collectVehicleDossier(noRepairs.db, { orgIds: ["org-a"], companyId: "co" }, params);
    const only = noRepairs.calls.filter((x) => x.table === "vehicle_damage_report_hashes");
    expect(only).toHaveLength(1);
    expect(only[0].filters).toContainEqual(["in", "inspection_id", ["i1"]]);
    const neither = fakeDb("org-a", (t) => (t === "vehicle_damage_repairs" || t === "vehicle_damage_inspections" ? ok([]) : undefined));
    await collectVehicleDossier(neither.db, { orgIds: ["org-a"], companyId: "co" }, params);
    expect(neither.calls.some((x) => x.table === "vehicle_damage_report_hashes")).toBe(false);
  });

  it("250 актов передачи (17.11.2026): ни один запрос не несёт больше 100 id, подписи собраны все", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `h${i}`);
    const { db, calls } = fakeDb("org-a", (t) =>
      t === "vehicle_handovers" ? ok(ids.map((id) => ({ id })))
        : t === "vehicle_handover_signatures" ? ok([{ id: "s", handover_id: "h0", role: "to", signer_employee_id: null, signature_path: "p", signed_at: "2026-01-01T00:00:00Z" }])
          : undefined);
    const data = await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "co" }, params);
    const perHandover = calls.filter((c) => ["vehicle_handover_signatures", "vehicle_handover_photos", "vehicle_handover_report_hashes"].includes(c.table));
    expect(perHandover).toHaveLength(9);
    for (const c of calls) {
      for (const [op, , val] of c.filters) if (op === "in" && Array.isArray(val)) expect(val.length, c.table).toBeLessThanOrEqual(100);
    }
    // Каждая порция вернула строку-заглушку: 3 порции → 3 подписи, ни одна не потеряна.
    expect(data?.handoverSignatures).toHaveLength(3);
  });

  it("ошибка порции второго круга роняет досье, а не теряет подписи", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `h${i}`);
    let n = 0;
    const { db } = fakeDb("org-a", (t) => {
      if (t === "vehicle_handovers") return ok(ids.map((id) => ({ id })));
      if (t === "vehicle_handover_signatures") return ++n === 2 ? { data: null, error: { message: "414" } } : ok([]);
      return undefined;
    });
    await expect(collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "co" }, params)).rejects.toThrow("dossier: vehicle_handover_signatures: 414");
  });

  it("имена, журнал переездов и импорт — по организациям компании", async () => {
    const { db, calls } = fakeDb("org-a");
    await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "co" }, params);
    for (const t of ["employees", "audit_log", "import_row_snapshots", "import_runs"]) {
      const c = calls.find((x) => x.table === t);
      expect(c, `${t} не запрошена`).toBeDefined();
      expect(c!.filters, t).toContainEqual(["in", "organization_id", COMPANY_ORGS]);
    }
  });

  it("регламент — по компании, полисы — по разрешённым локациям", async () => {
    const { db, calls } = fakeDb("org-a");
    await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "co" }, params);
    for (const t of ["service_plan_items", "vehicle_service_points"]) {
      expect(calls.find((c) => c.table === t)?.filters, t).toContainEqual(["eq", "company_id", "co"]);
    }
    expect(calls.find((c) => c.table === "insurance_policies")?.filters).toContainEqual(["in", "organization_id", ["org-a"]]);
  });

  it("компания не та, что у машины, — ошибка, а не чужой регламент", async () => {
    const other = fakeDb("org-a", (t) => (t === "organizations" ? ok([{ id: "co2", name: "X", location_name: null, parent_id: null, timezone: "Europe/Berlin" }]) : undefined));
    await expect(collectVehicleDossier(other.db, { orgIds: ["org-a"], companyId: "co2" }, params)).rejects.toBeInstanceOf(DossierScopeError);
    await expect(collectVehicleDossier(other.db, { orgIds: ["org-a"], companyId: "co2" }, params)).rejects.toThrow("dossier: scope: vehicle org not in company");
    const missing = fakeDb("org-a", (t) => (t === "organizations" ? ok([]) : undefined));
    await expect(collectVehicleDossier(missing.db, { orgIds: ["org-a"], companyId: "co" }, params)).rejects.toBeInstanceOf(DossierScopeError);
  });

  it("ошибка запроса не превращается в пустой раздел", async () => {
    const { db } = fakeDb("org-a", (t) => (t === "repairs" ? { data: null, error: { message: "boom" } } : undefined));
    await expect(collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "co" }, params)).rejects.toThrow("dossier: repairs: boom");
  });

  it("ошибка поиска машины — ошибка, а не «машина не найдена»", async () => {
    const { db } = fakeDb("org-a");
    const broken = {
      from: (t: string) => {
        const b = (db as unknown as { from: (t: string) => Record<string, unknown> }).from(t);
        return t === "vehicles" ? { ...b, select: () => ({ eq: () => ({ in: () => ({ maybeSingle: async () => ({ data: null, error: { message: "down" } }) }) }) }) } : b;
      },
    } as never;
    await expect(collectVehicleDossier(broken, { orgIds: ["org-a"], companyId: "co" }, params)).rejects.toThrow("dossier: vehicles: down");
  });

  it("снимок передачи: фирма-источник из журнала — по машине-получателю в её организации", async () => {
    const { db, calls } = fakeDb("org-b", (t) =>
      t === "vehicle_damage_inspections"
        ? ok([{ id: "i1", status: "submitted", created_at: "2026-10-07T09:00:00Z", submitted_at: "2026-10-07T09:00:00Z", origin: "transfer" }])
        : t === "company_transfers"
          ? ok([{ transferred_at: "2026-10-07T09:00:00.030Z", source_name: "Alpha GmbH" }])
          : undefined);
    const data = await collectVehicleDossier(db, { orgIds: ["org-b"], companyId: "co" }, params);
    const c = calls.find((x) => x.table === "company_transfers")!;
    // Все разрешённые локации, а не только нынешняя: машину могли перевезти между
    // локациями получателя после передачи, а строка журнала осталась на прежней.
    expect(c.filters).toContainEqual(["in", "target_org", ["org-b"]]);
    expect(c.filters).toContainEqual(["eq", "target_id", "veh"]);
    expect(data?.inspections[0]).toMatchObject({ origin: "transfer", carried_from: "Alpha GmbH" });
  });

  it("без снимка передачи журнал не читается", async () => {
    const { db, calls } = fakeDb("org-a");
    await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "co" }, params);
    expect(calls.some((x) => x.table === "company_transfers")).toBe(false);
  });

  it("переезд из журнала обеих локаций — одна строка, а не две", async () => {
    const payload = { from: "org-b", to: "org-a" };
    const { db } = fakeDb("org-a", (t) =>
      t === "audit_log"
        ? ok([
            { created_at: "2026-09-10T08:00:00.999+00:00", payload },
            { created_at: "2026-09-10T08:00:01.004+00:00", payload },
            { created_at: "2026-09-12T09:00:00+00:00", payload: { from: "org-a", to: "org-b" } },
            { created_at: "2026-09-12T09:00:00.010+00:00", payload: { from: "org-a", to: "org-b" } },
          ])
        : undefined);
    const data = await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "co" }, params);
    expect(data?.moves).toEqual([
      { created_at: "2026-09-10T08:00:00.999+00:00", from: "org-b", to: "org-a" },
      { created_at: "2026-09-12T09:00:00+00:00", from: "org-a", to: "org-b" },
    ]);
  });
});
