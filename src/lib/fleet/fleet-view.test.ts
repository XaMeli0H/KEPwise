// Чистые части общего загрузчика списка парка (ПК 03.10, задача 5): теги строки
// (стадия + «электро»), счётчики чипов и право на колонку — то же, что гард /fleet.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

// ── Поддельная база для загрузчика: фильтры eq/in применяются к строкам в памяти,
// поэтому чтение «только активной» локации теряет машины второго депо, как в жизни.
type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {};
/** Потолок PostgREST: без `.range()` отдаёт первую тысячу строк — со статусом 200 и без ошибки. */
const MAX_ROWS = 1000;
function fakeQuery(table: string) {
  const preds: ((r: Row) => boolean)[] = [];
  const q: Record<string, unknown> = {};
  let window: [number, number] | null = null;
  q.select = () => q;
  q.order = () => q;
  q.range = (from: number, to: number) => ((window = [from, to]), q);
  q.eq = (c: string, v: unknown) => (preds.push((r) => r[c] === v), q);
  q.in = (c: string, vs: unknown[]) => (preds.push((r) => vs.includes(r[c])), q);
  q.then = (resolve: (v: unknown) => unknown) => {
    const rows = (db[table] ?? []).filter((r) => preds.every((p) => p(r)));
    const page = window ? rows.slice(window[0], Math.min(window[1] + 1, window[0] + MAX_ROWS)) : rows.slice(0, MAX_ROWS);
    return Promise.resolve({ data: page, error: null }).then(resolve);
  };
  return q;
}
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: (t: string) => fakeQuery(t) }) }));
const fxCalls: unknown[] = [];
vi.mock("@/lib/inspection/extinguisher-query", () => ({
  getRoundStateByVehicle: async (ids: unknown) => (fxCalls.push(ids), { fx: new Map(), missing: new Map() }),
  getHuDuesByVehicle: async () => new Map(),
}));
vi.mock("@/lib/personnel/sick-notes-server", () => ({ employeePhotoHrefs: async () => new Map(), companyOrgIdsOf: async () => [] }));
/** Ответственные в отпуске или на больничном: id сотрудника → отсутствие. Пусто — все на месте. */
const away = new Map<string, unknown>();
vi.mock("@/lib/fleet/driver-away-server", () => ({ loadDriversAway: async () => away }));

import { resolveLocale, t } from "@/lib/i18n/messages";
import { fleetDashTiles, fleetEmptyKey, fleetFilterHref, fleetListRight, fleetStageCounts, fleetTags, loadFleetRoster } from "./fleet-view";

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
    expect(fleetTags("defect", "electric")).toEqual(["defect", "electric"]);
    expect(fleetTags("free", null)).toEqual(["free"]);
  });
});

describe("fleetStageCounts", () => {
  const cards = [
    { tags: ["free"] },
    { tags: ["working", "electric"] },
    { tags: ["defect", "electric"] },
    { tags: ["defect"] },
  ];
  it("по всему парку, а при ?fuel=electric — по электро-срезу", () => {
    expect(fleetStageCounts(cards, false)).toEqual({ working: 1, free: 1, defect: 2 });
    expect(fleetStageCounts(cards, true)).toEqual({ working: 1, free: 0, defect: 1 });
  });
});

describe("fleetFilterHref — две оси, как у плиток телефона", () => {
  it("стадия сохраняет ⚡, ⚡ сохраняет стадию", () => {
    expect(fleetFilterHref({ stage: null, electricOnly: true }, { stage: "free" })).toBe("/fleet?stage=free&fuel=electric");
    expect(fleetFilterHref({ stage: "defect", electricOnly: false }, { fuel: "electric" })).toBe("/fleet?stage=defect&fuel=electric");
  });
  it("null снимает только свою ось; без фильтров — корень", () => {
    expect(fleetFilterHref({ stage: "free", electricOnly: true }, { stage: null })).toBe("/fleet?fuel=electric");
    expect(fleetFilterHref({ stage: "free", electricOnly: true }, { fuel: null })).toBe("/fleet?stage=free");
    expect(fleetFilterHref({ stage: "free", electricOnly: false }, { stage: null })).toBe("/fleet");
  });
});

describe("fleetFilterHref — ось локации («Все локации»)", () => {
  it("стадия и ⚡ держат локацию; локация держит их; null снимает только её", () => {
    expect(fleetFilterHref({ stage: null, electricOnly: false, loc: "S" }, { stage: "free" })).toBe("/fleet?stage=free&loc=S");
    expect(fleetFilterHref({ stage: "free", electricOnly: true }, { loc: "S" })).toBe("/fleet?stage=free&fuel=electric&loc=S");
    expect(fleetFilterHref({ stage: "free", electricOnly: false, loc: "S" }, { loc: null })).toBe("/fleet?stage=free");
  });
});

describe("fleetDashTiles — плитки дашборда ПК (четыре, владелец 20.10)", () => {
  const labels = {
    stage: { working: "В работе", free: "Свободна", defect: "Дефект" },
    all: "Всего",
  };
  const cards = [{ tags: ["free"] }, { tags: ["working", "electric"] }, { tags: ["defect"] }];

  it("порядок — «Всего», затем три стадии; всего = сумма стадий; «Всего» нажата без фильтра", () => {
    const tiles = fleetDashTiles(cards, { stage: null, electricOnly: false }, labels);
    expect(tiles.map((x) => x.key)).toEqual(["all", "working", "free", "defect"]);
    expect(tiles[0]).toEqual({ key: "all", label: "Всего", n: 3, href: "/fleet", pressed: true });
    expect(tiles.slice(1).reduce((n, x) => n + x.n, 0)).toBe(tiles[0].n);
  });

  it("стадия выбрана: «Всего» не нажата и снимает стадию; нажатая стадия снимает себя", () => {
    const tiles = fleetDashTiles(cards, { stage: "working", electricOnly: false }, labels);
    expect(tiles[0]).toMatchObject({ pressed: false, href: "/fleet" });
    expect(tiles[1]).toMatchObject({ pressed: true, href: "/fleet" });
    expect(tiles[2]).toMatchObject({ pressed: false, href: "/fleet?stage=free" });
  });

  it("адрес ?fuel=electric ещё понимается: числа по электро-срезу, плитки держат ось", () => {
    const tiles = fleetDashTiles(cards, { stage: null, electricOnly: true }, labels);
    expect(tiles.map((x) => x.n)).toEqual([1, 1, 0, 0]);
    expect(tiles[1].href).toBe("/fleet?stage=working&fuel=electric");
  });

  it("«Все локации» с выбранным депо: числа по его срезу, ссылки плиток держат ?loc=", () => {
    const locCards = [
      { tags: ["free", "loc:H"] },
      { tags: ["working", "electric", "loc:S"] },
      { tags: ["free", "electric", "loc:S"] },
    ];
    const tiles = fleetDashTiles(locCards, { stage: null, electricOnly: false, loc: "S" }, labels);
    expect(tiles.map((x) => x.n)).toEqual([2, 1, 1, 0]);
    expect(tiles[2].href).toBe("/fleet?stage=free&loc=S");
    // Без депо — весь общий список, ссылки без loc.
    const all = fleetDashTiles(locCards, { stage: null, electricOnly: false, loc: null }, labels);
    expect(all.map((x) => x.n)).toEqual([3, 1, 2, 0]);
    expect(all[2].href).toBe("/fleet?stage=free");
  });
});

// E1 (/qa 08.10): депо без машин под одним чипом локации — «В этой локации машин
// нет», а не «Нет машин в этом состоянии» (состояния никто не выбирал).
describe("fleetEmptyKey — текст пустого списка страницы", () => {
  const f = (x: Partial<{ stage: string | null; electricOnly: boolean; loc: string | null }>) => ({
    stage: null,
    electricOnly: false,
    loc: null,
    ...x,
  });
  it("только чип локации, а в депо пусто — «в этой локации машин нет»", () => {
    expect(fleetEmptyKey(5, f({ loc: "S" }))).toBe("allLocNoVehiclesHere");
  });
  it("локация вместе со стадией или ⚡ — текст фильтра", () => {
    expect(fleetEmptyKey(5, f({ loc: "S", stage: "broken" }))).toBe("noVehiclesForFilter");
    expect(fleetEmptyKey(5, f({ loc: "S", electricOnly: true }))).toBe("noVehiclesForFilter");
    expect(fleetEmptyKey(5, f({ stage: "broken" }))).toBe("noVehiclesForFilter");
  });
  it("машин нет вовсе — «пока нет» при любом фильтре; без фильтра — тоже", () => {
    expect(fleetEmptyKey(0, f({ loc: "S" }))).toBe("noVehicles");
    expect(fleetEmptyKey(0, f({ stage: "free" }))).toBe("noVehicles");
    expect(fleetEmptyKey(3, f({}))).toBe("noVehicles");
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

// «Все локации» (07.10): общий список по депо, где есть право на автопарк.
describe("loadFleetRoster — общий режим", () => {
  const vehicle = (id: string, org: string, plate: string, extra: Row = {}): Row => ({
    id,
    organization_id: org,
    fleet_number: "4",
    plate_number: plate,
    make: "VW",
    model: "Crafter",
    year: null,
    status: "active",
    fuel_type: "diesel",
    assigned_employee_id: null,
    last_service_odometer: 1000,
    current_odometer: 5000,
    is_archived: false,
    archived_at: null,
    ...extra,
  });
  const depots = [
    { id: "H", name: "", isHead: true, federal_state: null },
    { id: "S", name: "Süd", isHead: false, federal_state: null },
    { id: "N", name: "Nord", isHead: false, federal_state: null },
  ];
  const access = (m: Record<string, string>) => ({ is_owner: false, module_access: m });
  const allSession = (extra: Partial<SessionContext> = {}) =>
    sessionWith(
      { fleet: "edit", admin: "edit" },
      {
        organization: { id: "H", timezone: "Europe/Berlin" } as unknown as SessionContext["organization"],
        depots,
        scope: {
          all: true,
          eligible: true,
          orgIds: ["H", "S", "N"],
          // В «Nord» права на автопарк нет — депо выпадает и называется строкой.
          access: { H: access({ fleet: "edit", admin: "edit" }), S: access({ fleet: "view" }), N: access({ hr: "edit" }) },
        },
        ...extra,
      },
    );

  beforeEach(() => {
    fxCalls.length = 0;
    away.clear();
    db.vehicles = [
      vehicle("v1", "H", "B-HH 2"),
      vehicle("v2", "S", "B-SS 1"),
      vehicle("v3", "N", "B-NN 3"),
      vehicle("a1", "S", "B-AR 9", { is_archived: true, archived_at: "2026-09-01" }),
    ];
    db.vehicle_health = [
      { id: "v1", organization_id: "H", health_status: "yellow", km_until_service: 500 },
      { id: "v2", organization_id: "S", health_status: "red", km_until_service: -400 },
    ];
    db.employees = [];
    db.tours = [];
  });

  it("машины обоих депо с правом, каждая со своим orgId и тегом loc:", async () => {
    const r = await loadFleetRoster(allSession());
    // Порядок — по цифрам госномера, сквозной по депо.
    expect(r.cards.map((c) => [c.key, c.orgId])).toEqual([
      ["v2", "S"],
      ["v1", "H"],
    ]);
    expect(r.cards.find((c) => c.key === "v2")?.tags).toContain("loc:S");
    expect(r.cards.find((c) => c.key === "v1")?.tags).toContain("loc:H");
    // Подпись локации — и в поиске: «№ 4» бывает в каждом депо.
    expect(r.cards.find((c) => c.key === "v2")?.haystack).toContain("süd");
    expect(r.archived.map((a) => [a.id, a.organization_id])).toEqual([["a1", "S"]]);
    expect(fxCalls).toEqual([["H", "S"]]);
  });

  // Владелец 24.11: в парке из 60 машин красная метка терялась посреди списка.
  it("просроченный сервис — вверху строк списка; плитки и группы дашборда идут по госномеру", async () => {
    db.vehicles = [
      vehicle("p1", "H", "B-HH 1"),
      vehicle("p2", "H", "B-HH 2"),
      vehicle("p3", "S", "B-SS 3"),
      vehicle("p4", "H", "B-HH 4"),
      // Красный по ТО и в ремонте: метка строки — «В ремонте», но наверх идёт тоже —
      // иначе про её ТО никто не узнает до конца ремонта (владелец 24.11).
      vehicle("p5", "H", "B-HH 5", { status: "in_maintenance" }),
      // Красный по ТО без внесённого первого ТО: сервисного сигнала нет вовсе (173).
      vehicle("p6", "H", "B-HH 6", { last_service_odometer: 0 }),
      vehicle("p7", "S", "B-SS 7"),
      // Сломана и с просроченным ТО — тоже вверху.
      vehicle("p8", "H", "B-HH 8", { status: "out_of_service" }),
      // Водитель в отпуске: машина «свободна», но красная метка сервиса остаётся — поднимается.
      vehicle("p9", "H", "B-HH 9", { assigned_employee_id: "e-away" }),
    ];
    away.set("e-away", { kind: "vacation", until: "2026-12-01" });
    db.vehicle_health = [
      { id: "p2", organization_id: "H", health_status: "yellow", km_until_service: 1500 },
      { id: "p4", organization_id: "H", health_status: "red", km_until_service: 300 },
      { id: "p5", organization_id: "H", health_status: "red", km_until_service: -900 },
      { id: "p6", organization_id: "H", health_status: "red", km_until_service: -134000 },
      { id: "p7", organization_id: "S", health_status: "red", km_until_service: -50 },
      { id: "p8", organization_id: "H", health_status: "red", km_until_service: -2000 },
      { id: "p9", organization_id: "H", health_status: "red", km_until_service: 100 },
    ];
    const r = await loadFleetRoster(allSession());
    expect(r.cards.map((c) => c.key)).toEqual(["p4", "p5", "p7", "p8", "p9", "p1", "p2", "p3", "p6"]);
    expect(r.stages.map((x) => x.id)).toEqual(["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9"]);
    // «Требует внимания → ТО по пробегу» (№31): сервисные стадии и машины в ремонте или
    // сломанные с просроченным ТО; без внесённого первого ТО (p6) — никогда.
    expect(r.service.map((x) => x.id)).toEqual(["p2", "p4", "p5", "p7", "p8", "p9"]);
    // ТО внесли — здоровье зелёное, машина на своём месте по номеру.
    db.vehicle_health = db.vehicle_health.filter((h) => h.id !== "p7");
    expect((await loadFleetRoster(allSession())).cards.map((c) => c.key)).toEqual(["p4", "p5", "p8", "p9", "p1", "p2", "p3", "p6", "p7"]);
  });

  it("чипы — все депо с правом, и с нулём; депо без права — строкой", async () => {
    db.vehicles = db.vehicles.filter((v) => v.organization_id !== "S");
    const r = await loadFleetRoster(allSession());
    expect(r.locChips).toEqual([
      { id: "H", label: t(resolveLocale(null), "depotHead"), n: 1 },
      { id: "S", label: "Süd", n: 0 },
    ]);
    expect(r.gaps).toEqual(["Nord"]);
  });

  it("строки для «Требует внимания» и графика знают своё депо", async () => {
    const r = await loadFleetRoster(allSession());
    expect(r.service.map((x) => [x.id, x.orgId])).toEqual([
      ["v2", "S"],
      ["v1", "H"],
    ]);
    expect(r.stages.map((x) => [x.id, x.orgId])).toEqual([
      ["v2", "S"],
      ["v1", "H"],
    ]);
  });

  it("плитки дашборда ПК считают машины всех депо с правом", async () => {
    const r = await loadFleetRoster(allSession());
    const tiles = fleetDashTiles(r.cards, { stage: null, electricOnly: false }, {
      stage: { working: "", free: "", defect: "" },
      all: "",
    });
    const stageSum = tiles.filter((x) => x.key !== "all").reduce((n, x) => n + x.n, 0);
    // v1 (H) и v2 (S); v3 из «Nord» без права на автопарк не входит.
    expect(stageSum).toBe(2);
    expect(r.cards).toHaveLength(2);
  });

  // T1 (/qa 08.10): работающих сотрудников по всем депо (и архивных — у них
  // is_active остаётся true) больше тысячи — одной выборкой PostgREST молча
  // отдал бы первую тысячу, и у машин дальних водителей пропали бы имя, фото и
  // поиск по водителю («Без водителя»). Страницами — никто не теряется.
  it("больше тысячи сотрудников — водитель машины не теряется (страницами)", async () => {
    db.employees = Array.from({ length: 1150 }, (_, i) => ({
      id: `e${String(i).padStart(4, "0")}`,
      organization_id: i % 2 ? "S" : "H",
      full_name: `Driver${String(i).padStart(4, "0")}`,
      photo_path: null,
      is_active: true,
    }));
    db.vehicles = [vehicle("v1", "H", "B-HH 2", { assigned_employee_id: "e1148" }), vehicle("v2", "S", "B-SS 1", { assigned_employee_id: "e1149" })];
    const r = await loadFleetRoster(allSession());
    expect(r.cards.find((c) => c.key === "v1")?.haystack).toContain("driver1148");
    expect(r.cards.find((c) => c.key === "v2")?.haystack).toContain("driver1149");
  });

  it("массового перевода нет — даже у платформенного админа", async () => {
    const r = await loadFleetRoster(allSession({ isPlatformAdmin: true }));
    expect(r.bulk).toBeUndefined();
  });

  it("обычный режим — только активная локация, без тега loc: и без чипов", async () => {
    const r = await loadFleetRoster(
      sessionWith({ fleet: "edit", admin: "edit" }, {
        organization: { id: "H", timezone: "Europe/Berlin" } as unknown as SessionContext["organization"],
        depots,
      }),
    );
    expect(r.cards.map((c) => [c.key, c.orgId])).toEqual([["v1", "H"]]);
    expect(r.cards[0].tags.some((t) => t.startsWith("loc:"))).toBe(false);
    expect(r.locChips).toEqual([]);
    expect(r.gaps).toEqual([]);
    expect(r.bulk?.currentId).toBe("H");
    expect(fxCalls).toEqual([["H"]]);
  });
});
