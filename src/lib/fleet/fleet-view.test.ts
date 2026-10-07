// Чистые части общего загрузчика списка парка (ПК 03.10, задача 5): теги строки
// (стадия + «электро»), счётчики чипов и право на колонку — то же, что гард /fleet.
import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { fleetDashTiles, fleetFilterHref, fleetListRight, fleetStageCounts, fleetTags, loadFleetRoster } from "./fleet-view";

function sessionWith(modules: Record<string, string>, extra: Partial<SessionContext> = {}): SessionContext {
  return {
    userId: "u1",
    email: "u@x",
    profile: null,
    membership: {
      organization_id: "org-1",
      user_id: "u1",
      is_owner: false,
      is_active: true,
      module_access: modules,
    } as unknown as SessionContext["membership"],
    organization: { id: "org-1", timezone: "Europe/Berlin" } as unknown as SessionContext["organization"],
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    supportExpiresAt: null,
    billing: null,
    company: null,
    depots: [],
    companies: [],
    scope: { all: false, eligible: false },
    ...extra,
  };
}

describe("fleetTags", () => {
  it("стадия-фильтр, и «electric» для электро", () => {
    expect(fleetTags("working", "diesel")).toEqual(["working"]);
    expect(fleetTags("service", "electric")).toEqual(["service", "electric"]);
    expect(fleetTags("free", null)).toEqual(["free"]);
  });
});

describe("fleetStageCounts", () => {
  const cards = [
    { tags: ["free"] },
    { tags: ["working", "electric"] },
    { tags: ["service", "electric"] },
    { tags: ["service"] },
  ];
  it("по всему парку, а при тумблере «Электро» — по электро-срезу", () => {
    expect(fleetStageCounts(cards, false)).toEqual({ free: 1, working: 1, service: 2, in_repair: 0, broken: 0 });
    expect(fleetStageCounts(cards, true)).toEqual({ free: 0, working: 1, service: 1, in_repair: 0, broken: 0 });
  });
});

describe("fleetFilterHref — две оси, как у плиток телефона", () => {
  it("стадия сохраняет ⚡, ⚡ сохраняет стадию", () => {
    expect(fleetFilterHref({ stage: null, electricOnly: true }, { stage: "free" })).toBe("/fleet?stage=free&fuel=electric");
    expect(fleetFilterHref({ stage: "service", electricOnly: false }, { fuel: "electric" })).toBe("/fleet?stage=service&fuel=electric");
  });
  it("null снимает только свою ось; без фильтров — корень", () => {
    expect(fleetFilterHref({ stage: "free", electricOnly: true }, { stage: null })).toBe("/fleet?fuel=electric");
    expect(fleetFilterHref({ stage: "free", electricOnly: true }, { fuel: null })).toBe("/fleet?stage=free");
    expect(fleetFilterHref({ stage: "free", electricOnly: false }, { stage: null })).toBe("/fleet");
  });
});

describe("fleetDashTiles — плитки дашборда ПК", () => {
  const labels = {
    stage: { free: "Свободна", working: "В работе", service: "Сервис", in_repair: "Ремонт", broken: "Сломана" },
    electric: "Электро",
  };
  const cards = [{ tags: ["free"] }, { tags: ["working", "electric"] }, { tags: ["service"] }];

  it("порядок — пять стадий, затем ⚡; ⚡ есть и при нуле", () => {
    const tiles = fleetDashTiles([{ tags: ["free"] }], 0, { stage: null, electricOnly: false }, labels);
    expect(tiles.map((x) => x.key)).toEqual(["free", "working", "service", "in_repair", "broken", "electric"]);
    expect(tiles[5]).toEqual({ key: "electric", label: "Электро", n: 0, href: "/fleet?fuel=electric", pressed: false });
  });

  it("при ⚡: числа по электро-срезу, стадии держат ⚡, нажатая снимает свою ось", () => {
    const tiles = fleetDashTiles(cards, 1, { stage: "working", electricOnly: true }, labels);
    expect(tiles.map((x) => x.n)).toEqual([0, 1, 0, 0, 0, 1]);
    expect(tiles[0].href).toBe("/fleet?stage=free&fuel=electric");
    expect(tiles[1]).toMatchObject({ pressed: true, href: "/fleet?fuel=electric" });
    expect(tiles[5]).toMatchObject({ pressed: true, href: "/fleet?stage=working" });
  });
});

describe("fleetListRight", () => {
  it("fleet (view или edit) — колонка есть", () => {
    expect(fleetListRight(sessionWith({ fleet: "edit" }))).toBe(true);
    expect(fleetListRight(sessionWith({ fleet: "view" }))).toBe(true);
  });
  it("только maintenance, incidents, scheduling, inspection — колонки нет", () => {
    expect(fleetListRight(sessionWith({ maintenance: "edit" }))).toBe(false);
    expect(fleetListRight(sessionWith({ incidents: "edit" }))).toBe(false);
    expect(fleetListRight(sessionWith({ scheduling: "edit" }))).toBe(false);
    expect(fleetListRight(sessionWith({ inspection: "edit" }))).toBe(false);
    expect(fleetListRight(sessionWith({}))).toBe(false);
  });
});

// Второй слой (M-1, 04.10): загрузчик сам отказывает без права на список —
// до первого запроса к базе.
describe("loadFleetRoster — без права на список", () => {
  it("сессия без права → Forbidden", async () => {
    await expect(loadFleetRoster(sessionWith({ hr: "edit" }))).rejects.toMatchObject({ name: "ActionError", digest: "Forbidden" });
  });
});
