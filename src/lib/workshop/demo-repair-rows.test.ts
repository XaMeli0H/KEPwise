import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildDemoRepairRows, DEMO_REPAIR_PLAN } from "./demo-repair-rows";
import { itemFitsVehicle } from "./logic";
import { DEMO_WORKSHOP_CATALOG, VANS } from "../demo/seed";

const MIGRATIONS = [
  "20260618140000_016_maintenance.sql",
  "20260831220000_079_workshop.sql",
  "20261012101000_246_workshop_company_wide.sql",
  "20261012102000_247_repair_stages_schema.sql",
].map((f) => readFileSync(resolve(process.cwd(), "supabase/migrations", f), "utf8").replace(/--.*$/gm, ""));
const sql = MIGRATIONS.join("\n");

/** Столбцы таблицы без умолчания и с not null, с учётом add/drop column. */
function requiredColumns(table: string): string[] {
  const cols = new Map<string, boolean>(); // имя -> обязателен
  const def = (name: string, rest: string) => {
    const r = /\bnot null\b/i.test(rest) && !/\bdefault\b/i.test(rest) && !/\bgenerated\b/i.test(rest);
    cols.set(name, r);
  };
  // Порядок по файлам важен: create → alter (79, 246, 247 идут позже 16).
  for (const text of MIGRATIONS) {
    const create = new RegExp(`create table public\\.${table} \\(([\\s\\S]*?)\\n\\);`, "i").exec(text);
    if (create) {
      cols.clear();
      for (const line of create[1].split("\n")) {
        const m = /^\s+(\w+)\s+(.*)$/.exec(line);
        if (!m || ["constraint", "primary", "unique", "check", "foreign"].includes(m[1].toLowerCase())) continue;
        def(m[1], m[2]);
      }
    }
    for (const alter of text.matchAll(new RegExp(`alter table public\\.${table}\\b([\\s\\S]*?);`, "gi"))) {
      for (const part of alter[1].split(/,\s*\n/)) {
        const drop = /drop column (?:if exists )?(\w+)/i.exec(part);
        if (drop) cols.delete(drop[1]);
        const add = /add column (?:if not exists )?(\w+)\s+([\s\S]*)/i.exec(part);
        if (add) def(add[1], add[2]);
      }
    }
  }
  return [...cols].filter(([, req]) => req).map(([n]) => n).filter((n) => n !== "id");
}

const enumValues = (name: string) => {
  const m = new RegExp(`create type public\\.${name} as enum \\(([^)]*)\\)`, "i").exec(sql);
  return [...(m?.[1] ?? "").matchAll(/'(\w+)'/g)].map((x) => x[1]);
};

let n = 0;
const rows = buildDemoRepairRows({
  companyId: "company",
  userId: "owner",
  today: "2026-10-11",
  newId: () => `id-${++n}`,
  open: { id: "v-open", orgId: "org-a", odometer: 60000 },
  done: { id: "v-done", orgId: "org-a", odometer: 50000 },
  recorded: { id: "v-rec", orgId: "org-b", odometer: 40000 },
  cancelled: { id: "v-can", orgId: "org-a", odometer: 30000 },
  stockOpen: { id: "item-1", name: "Innenraumfilter", part_number: "IF-450", unit: "pcs", price: 11.2, compatible_models: [] },
  stockDone: { id: "item-2", name: "Bremsbeläge", part_number: "BB", unit: "set", price: 58.9, compatible_models: [] },
});

describe("demo repair rows against migrations 246–247", () => {
  it.each([
    ["repairs", rows.repairs],
    ["repair_parts", rows.repair_parts],
    ["repair_stage_events", rows.repair_stage_events],
    ["workshop_movements", rows.workshop_movements],
  ] as const)("%s: every NOT NULL column without default is present and keys are uniform", (table, list) => {
    expect(list.length).toBeGreaterThan(0);
    const required = requiredColumns(table);
    expect(required.length).toBeGreaterThan(2);
    const keys0 = Object.keys(list[0]).sort();
    for (const row of list) {
      for (const col of required) expect(row, `${table}.${col}`).toHaveProperty(col);
      for (const col of required) expect((row as Record<string, unknown>)[col], `${table}.${col} is null`).not.toBeNull();
      expect(Object.keys(row).sort()).toEqual(keys0);
    }
  });

  it("the migration parser itself sees the columns it should", () => {
    expect(requiredColumns("repairs")).toEqual(expect.arrayContaining(["organization_id", "vehicle_id", "description", "recorded_by", "company_id"]));
    expect(requiredColumns("repairs")).not.toContain("severity");
    expect(requiredColumns("workshop_movements")).toEqual(expect.arrayContaining(["company_id", "item_id", "kind", "quantity", "occurred_on", "recorded_by"]));
    expect(requiredColumns("workshop_movements")).not.toContain("organization_id");
    expect(requiredColumns("repair_parts")).toEqual(expect.arrayContaining(["repair_id", "source", "name", "quantity", "created_by"]));
    expect(requiredColumns("repair_stage_events")).toEqual(expect.arrayContaining(["company_id", "vehicle_id", "to_stage", "actor_id"]));
  });

  it("no column that migrations dropped is written", () => {
    for (const m of rows.workshop_movements) {
      expect(m).not.toHaveProperty("organization_id");
      expect(m).not.toHaveProperty("vehicle_id");
    }
    for (const r of rows.repairs) {
      for (const dropped of ["severity", "is_service", "service_item_id", "service_point_before"]) expect(r).not.toHaveProperty(dropped);
      expect(r).not.toHaveProperty("odometer_entry_id");
    }
  });

  it("stages and kinds are valid", () => {
    const stages = enumValues("repair_stage");
    expect(stages).toEqual(["new", "in_progress", "done", "cancelled"]);
    for (const r of rows.repairs) {
      expect(stages).toContain(r.status);
      expect(["repair", "recorded"]).toContain(r.kind);
      expect(["breakdown", "accident"]).toContain(r.cause);
    }
    const toStages = ["new", "in_progress", "done", "cancelled", "deleted"];
    for (const e of rows.repair_stage_events) {
      expect(toStages).toContain(e.to_stage);
      if (e.from_stage !== null) expect(stages).toContain(e.from_stage);
    }
    for (const p of rows.repair_parts) expect(["stock", "one_off"]).toContain(p.source);
  });

  it("the scenario set: one in progress, a done repair, a recorded work, a cancelled one", () => {
    const by = (s: string, k?: string) => rows.repairs.filter((r) => r.status === s && (!k || r.kind === k));
    expect(by("in_progress")).toHaveLength(1);
    expect(by("done", "repair")).toHaveLength(1);
    expect(by("done", "recorded")).toHaveLength(1);
    expect(by("cancelled")).toHaveLength(1);
    expect(by("cancelled")[0].cancel_reason).not.toBe("");
  });

  // B12 (фикс-волна 11.10): фильтр «на гарантии» в демо не должен быть пуст. Такой ремонт в наборе
  // есть (завершённый, гарантия на работу — год от даты работы); здесь это закреплено, чтобы
  // правка дат его не увела в прошлое. Сравнение — как в приложении: «до» включительно.
  it("one done repair carries a work warranty that is still valid today", () => {
    const today = "2026-10-11";
    const valid = rows.repairs.filter(
      (r) => r.status === "done" && typeof r.work_warranty_until === "string" && r.work_warranty_until >= today,
    );
    expect(valid).toHaveLength(1);
    expect(valid[0].kind).toBe("repair");
    // Запас — месяцы, а не дни: ночной сброс пересоздаёт набор от «сегодня», но срок не должен быть впритык.
    expect(String(valid[0].work_warranty_until) >= "2027-06-01").toBe(true);
    // Гарантия без завершения не бывает: у открытого и отменённого ремонта её нет.
    for (const r of rows.repairs.filter((x) => x.status !== "done")) expect(r.work_warranty_until).toBeNull();
  });

  it("repair organization is the vehicle's own organization", () => {
    const vehicleOrg: Record<string, string> = { "v-open": "org-a", "v-done": "org-a", "v-rec": "org-b", "v-can": "org-a" };
    for (const r of rows.repairs) expect(r.organization_id).toBe(vehicleOrg[r.vehicle_id as string]);
    for (const p of rows.repair_parts) {
      const repair = rows.repairs.find((r) => r.id === p.repair_id);
      expect(p.organization_id).toBe(repair?.organization_id);
    }
  });

  it("a stock part's movement points at the same item, part and price; free outs need no reason", () => {
    const stock = rows.repair_parts.filter((p) => p.source === "stock");
    expect(stock.length).toBe(2);
    for (const p of stock) {
      const mv = rows.workshop_movements.filter((m) => m.repair_part_id === p.id);
      expect(mv).toHaveLength(1);
      expect(mv[0].item_id).toBe(p.item_id);
      expect(mv[0].quantity).toBe(p.quantity);
      expect(mv[0].unit_price).toBe(p.unit_price);
      expect(mv[0].kind).toBe("out");
      expect(mv[0].company_id).toBe(p.company_id);
    }
    for (const p of rows.repair_parts.filter((x) => x.source === "one_off")) expect(p.item_id).toBeNull();
  });

  it("events form a chain per repair and end at the repair's stage", () => {
    for (const r of rows.repairs) {
      const ev = rows.repair_stage_events.filter((e) => e.repair_id === r.id).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
      expect(ev.length).toBeGreaterThan(0);
      expect(ev[0].from_stage).toBeNull();
      expect(ev.at(-1)?.to_stage).toBe(r.status);
      for (let k = 1; k < ev.length; k++) expect(ev[k].from_stage).toBe(ev[k - 1].to_stage);
    }
  });

  it("timestamps of one repair go in order: recorded ≤ started ≤ finished, recorded ≤ cancelled", () => {
    for (const r of rows.repairs) {
      const recorded = String(r.recorded_at);
      const label = String(r.description);
      if (r.started_at) expect(recorded <= String(r.started_at), `${label}: started before recorded`).toBe(true);
      if (r.finished_at) {
        expect(recorded <= String(r.finished_at), `${label}: finished before recorded`).toBe(true);
        if (r.started_at) expect(String(r.started_at) <= String(r.finished_at), `${label}: finished before started`).toBe(true);
      }
      if (r.cancelled_at) expect(recorded <= String(r.cancelled_at), `${label}: cancelled before recorded`).toBe(true);
      // Записанная работа сделана ДО записи; у настоящего ремонта дата работы — день завершения.
      if (r.kind === "recorded") {
        expect(String(r.occurred_on) <= recorded.slice(0, 10), `${label}: work after its record`).toBe(true);
      }
    }
  });

  it("dates are spread over past weeks and never in the future", () => {
    const days = new Set(rows.repairs.map((r) => r.occurred_on));
    expect(days.size).toBe(4);
    for (const r of rows.repairs) expect(String(r.occurred_on) <= "2026-10-11").toBe(true);
    for (const e of rows.repair_stage_events) expect(String(e.created_at).slice(0, 10) <= "2026-10-11").toBe(true);
    // fuel-seed берёт самую раннюю дату ремонта машины, стоящей в in_maintenance
    expect(rows.repairs.find((r) => r.status === "in_progress")?.occurred_on).toBe("2026-10-09");
  });
});

describe("demo repair parts fit their vehicles by the app's own rule", () => {
  // Номера демо-машин: B-DT 2001 + индекс в VANS (см. seedDemoCompany).
  const vanOf = (plate: string) => {
    const v = VANS[Number(plate.slice(-4)) - 2001];
    expect(v, plate).toBeDefined();
    return v;
  };
  const vehicleOf = (plate: string) => {
    const v = vanOf(plate);
    return { id: plate, make: v.make, model: v.model, year: v.year, current_odometer: 0 };
  };
  const itemOf = (part: string) => {
    const c = DEMO_WORKSHOP_CATALOG.find((x) => x.part === part);
    expect(c, part).toBeDefined();
    return { compatible_models: c!.models };
  };

  it("every stock part of every demo repair fits the vehicle", () => {
    for (const key of ["open", "done"] as const) {
      const plan = DEMO_REPAIR_PLAN[key];
      expect(itemFitsVehicle(itemOf(plan.part), vehicleOf(plan.plate)), `${plan.part} on ${plan.plate}`).toBe(true);
    }
  });

  it("the open repair stands on the van the seed already keeps in maintenance", () => {
    expect(vanOf(DEMO_REPAIR_PLAN.open.plate).status).toBe("in_maintenance");
    for (const key of ["done", "recorded", "cancelled"] as const) {
      expect(vanOf(DEMO_REPAIR_PLAN[key].plate).status).not.toBe("in_maintenance");
    }
  });
});
