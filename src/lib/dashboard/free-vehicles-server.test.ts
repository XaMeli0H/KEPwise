// Загрузчик «Свободные машины по дням»: в «Все локации» праздник — по земле депо
// машины (своя у депо, иначе компании), а не активной локации. Обычный режим —
// земля активной локации, как прежде.
import { describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

vi.mock("server-only", () => ({}));

type Stage = { id: string; driverId: string | null; stage: "free"; orgId: string };
let stages: Stage[] = [];
vi.mock("@/lib/fleet/fleet-view", () => ({
  fleetListRight: () => true,
  loadFleetRoster: async () => ({ today: "2026-10-26", stages }),
}));
vi.mock("@/lib/fleet/driver-away-server", () => ({
  loadAwayRows: async () => ({ leaves: [], sick: [], error: null }),
}));

import { loadFreeVehiclesDaily } from "./free-vehicles-server";

const access = (m: Record<string, string>) => ({ is_owner: false, module_access: m });
const depots = [
  { id: "H", name: "", isHead: true, federal_state: null },
  { id: "S", name: "Süd", isHead: false, federal_state: "BY" },
];
const base = {
  isPlatformAdmin: false,
  // Активная — головная без своей земли: земля компании NI.
  organization: { id: "H", timezone: "Europe/Berlin", vacation_week: "mon_fri", federal_state: null },
  company: { id: "H", federal_state: "NI", vacation_week: "mon_fri" },
  membership: { is_owner: false, module_access: { fleet: "view" } },
  depots,
};
const allSession = {
  ...base,
  scope: { all: true, eligible: true, orgIds: ["H", "S"], access: { H: access({ fleet: "view" }), S: access({ fleet: "view" }) } },
} as unknown as SessionContext;
const normalSession = { ...base, scope: { all: false, eligible: true } } as unknown as SessionContext;

const at = (days: Awaited<ReturnType<typeof loadFreeVehiclesDaily>>, date: string) => days.find((d) => d.date === date)!;

describe("loadFreeVehiclesDaily — праздники по депо", () => {
  it("«Все локации»: Реформация (31.10) — только у машины H (NI), День всех святых (01.11) — только у S (BY)", async () => {
    stages = [
      { id: "h1", driverId: null, stage: "free", orgId: "H" },
      { id: "s1", driverId: null, stage: "free", orgId: "S" },
    ];
    const days = await loadFreeVehiclesDaily(allSession);
    expect(at(days, "2026-10-31")).toMatchObject({ holiday: "reformation", holidayOrgs: ["H"] });
    expect(at(days, "2026-11-01")).toMatchObject({ holiday: "allSaints", holidayOrgs: ["S"] });
  });

  it("обычный режим: земля активной локации, без перечня депо", async () => {
    stages = [{ id: "h1", driverId: null, stage: "free", orgId: "H" }];
    const days = await loadFreeVehiclesDaily(normalSession);
    expect(at(days, "2026-10-31")).toEqual({ date: "2026-10-31", vacation: 0, absent: 0, none: 1, offDay: true, holiday: "reformation" });
    expect(at(days, "2026-11-01").holiday).toBeUndefined();
  });
});
