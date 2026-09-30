// «Действия» одной машины (QA 30.09): фильтр по машине KEPwise (`vehicle_id`),
// а не по трекеру — трекер переставляют, и по `external_id` чужие команды
// попадали в журнал машины, а свои пропадали. Точка не из парка — по трекеру.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({ organization: { id: "org1" }, company: null }),
  hasModuleAccess: () => true,
}));
vi.mock("@/lib/telematics/positions-query", () => ({ kepgeoEnabledFor: async () => true }));

let position: { vehicle_id: string | null } | null = null;
const match = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      if (table === "vehicle_positions") {
        const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: position }) };
        return q;
      }
      const q = {
        select: () => q,
        eq: () => q,
        match: (m: Record<string, string>) => {
          match(m);
          return q;
        },
        order: () => q,
        limit: async () => ({ data: [], error: null }),
      };
      return q;
    },
  }),
}));

const { listCommandJournal } = await import("./kepgeo-journal");

beforeEach(() => vi.clearAllMocks());

describe("фильтр «Действий» машины", () => {
  it("машина парка — по vehicle_id", async () => {
    position = { vehicle_id: "v42" };
    await listCommandJournal("veh_7");
    expect(match).toHaveBeenCalledWith({ vehicle_id: "v42" });
  });

  it("точка не из парка — по external_id", async () => {
    position = { vehicle_id: null };
    await listCommandJournal("veh_7");
    expect(match).toHaveBeenCalledWith({ external_id: "veh_7" });
    position = null;
    await listCommandJournal("veh_8");
    expect(match).toHaveBeenLastCalledWith({ external_id: "veh_8" });
  });

  it("весь журнал — без фильтра", async () => {
    await listCommandJournal(null);
    expect(match).toHaveBeenCalledWith({});
  });
});
