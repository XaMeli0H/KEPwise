import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  compatModel,
  finishPayload,
  FINISH_KEYS,
  RECORDED_KEYS,
  RECORDED_PART_KEYS,
  recordedPayload,
} from "./seed-shapes";

// Список ключей берём из самой миграции: сид, расходящийся с базой, падает здесь, а не на сбросе.
const migration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261012103000_248_repair_functions.sql"),
  "utf8",
);

/** Ключи из `array['a', 'b', …]`, следующего за маркером. */
function keysAfter(marker: string): string[] {
  const at = migration.indexOf(marker);
  if (at < 0) throw new Error(`marker not found: ${marker}`);
  const rest = migration.slice(at);
  const open = rest.indexOf("array[");
  const close = rest.indexOf("]", open);
  return [...rest.slice(open, close).matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
}

describe("seed shapes", () => {
  it("compatModel carries planKey keys and only the years that were given", () => {
    expect(compatModel("Mercedes-Benz", "Sprinter")).toEqual({
      make: "Mercedes-Benz",
      model: "Sprinter",
      make_key: "mercedesbenz",
      model_key: "sprinter",
    });
    expect(compatModel("Mercedes-Benz", "Sprinter", { from: 2019 })).toMatchObject({ year_from: 2019 });
    expect(compatModel("Ford", "Transit", { from: 2016, to: 2023 })).toMatchObject({ year_from: 2016, year_to: 2023 });
    expect(compatModel("Ford", "Transit")).not.toHaveProperty("year_from");
  });

  it("payload builders drop undefined and keep zero values", () => {
    expect(finishPayload({ labor_cost: 0, comment: undefined })).toEqual({ labor_cost: 0 });
  });

  it("finish keys are exactly those repair_set_stage accepts for → done", () => {
    const accepted = keysAfter("if r.status = 'in_progress' and p_stage = 'done' then");
    expect([...FINISH_KEYS].sort()).toEqual(accepted.sort());
  });

  it("recorded keys and part keys are exactly those repair_record_done accepts", () => {
    expect([...RECORDED_KEYS].sort()).toEqual(keysAfter("perform public.repair_json_keys(p, array['occurred_on', 'odometer'").sort());
    const parts = keysAfter("perform public.repair_json_keys(\n        v_part, array[");
    expect([...RECORDED_PART_KEYS].sort()).toEqual(parts.sort());
  });

  it("a recorded payload built by the helper uses only accepted keys", () => {
    const p = recordedPayload({
      occurred_on: "2026-08-01",
      odometer: 1000,
      description: "x",
      parts: [{ source: "one_off", name: "y", quantity: 1 }],
      reset_counter: false,
    });
    for (const k of Object.keys(p)) expect(RECORDED_KEYS).toContain(k as (typeof RECORDED_KEYS)[number]);
  });
});
