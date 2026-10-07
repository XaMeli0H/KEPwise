// Сроки огнетушителей списка парка: одна выборка по нескольким депо («Все локации», 07.10).
import { describe, expect, it, vi } from "vitest";

const orgFilters: string[] = [];
function fakeQuery() {
  const q: Record<string, unknown> = {};
  const pass = () => q;
  q.select = pass;
  q.is = pass;
  q.order = pass;
  q.range = pass;
  q.eq = (c: string, v: string) => (c === "organization_id" && orgFilters.push(`eq:${v}`), q);
  q.in = (c: string, v: string[]) => (c === "organization_id" && orgFilters.push(`in:${v.join(",")}`), q);
  q.then = (resolve: (v: unknown) => unknown) =>
    Promise.resolve({
      data: [{ vehicle_id: "v2", equipment: null, fire_extinguisher_due: "2026-11-30" }],
      error: null,
    }).then(resolve);
  return q;
}
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: () => fakeQuery() }) }));

import { getFxDuesByVehicle } from "./extinguisher-query";

describe("getFxDuesByVehicle", () => {
  it("читает все переданные депо одним запросом", async () => {
    orgFilters.length = 0;
    await getFxDuesByVehicle(["H", "S"]);
    expect(orgFilters).toEqual(["in:H,S"]);
  });
});
