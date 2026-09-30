import { describe, expect, it } from "vitest";
import { KEPGEO_TAB_LABEL, KEPGEO_TABS, kepgeoHref, parseKepgeoView, rememberEventsFilter, sameView } from "./kepgeo-view";

const sp = (q: string) => new URLSearchParams(q);

describe("адрес шторки KEPgeo", () => {
  it("пустой адрес — список машин", () => {
    expect(parseKepgeoView(sp(""))).toEqual({ tab: "map", history: null, vehicle: null, range: "today" });
    expect(parseKepgeoView(null)).toEqual({ tab: "map", history: null, vehicle: null, range: "today" });
  });

  it("вкладки читаются, незнакомая — к списку", () => {
    for (const tab of KEPGEO_TABS) expect(parseKepgeoView(sp(`tab=${tab}`)).tab).toBe(tab);
    expect(parseKepgeoView(sp("tab=admin")).tab).toBe("map");
  });

  it("фильтр событий — только во вкладке событий", () => {
    expect(parseKepgeoView(sp("tab=events&vehicle=veh_7&range=7d"))).toEqual({ tab: "events", history: null, vehicle: "veh_7", range: "7d" });
    expect(parseKepgeoView(sp("tab=zones&vehicle=veh_7&range=7d"))).toEqual({ tab: "zones", history: null, vehicle: null, range: "today" });
    expect(parseKepgeoView(sp("tab=events&range=1y")).range).toBe("today");
    // Старые ссылки остаются понятными; период длиннее 31 дня — к умолчанию.
    expect(parseKepgeoView(sp("tab=events&range=24h")).range).toBe("24h");
    expect(parseKepgeoView(sp("tab=events&range=d:2026-09-01:2026-09-10")).range).toBe("d:2026-09-01:2026-09-10");
    expect(parseKepgeoView(sp("tab=events&range=d:2026-07-01:2026-09-10")).range).toBe("today");
  });

  it("история — только в списке, id с разумной длиной", () => {
    expect(parseKepgeoView(sp("history=veh_7")).history).toBe("veh_7");
    expect(parseKepgeoView(sp("tab=events&history=veh_7")).history).toBeNull();
    expect(parseKepgeoView(sp(`history=${"x".repeat(65)}`)).history).toBeNull();
    expect(parseKepgeoView(sp("history=%20%20")).history).toBeNull();
  });

  it("ссылка — только отличия от умолчаний", () => {
    expect(kepgeoHref({})).toBe("/kepgeo");
    expect(kepgeoHref({ tab: "map" })).toBe("/kepgeo");
    expect(kepgeoHref({ tab: "journal" })).toBe("/kepgeo?tab=journal");
    expect(kepgeoHref({ tab: "events", range: "today" })).toBe("/kepgeo?tab=events");
    expect(kepgeoHref({ tab: "events", vehicle: "veh 7", range: "7d" })).toBe("/kepgeo?tab=events&vehicle=veh+7&range=7d");
    expect(kepgeoHref({ history: "veh_7" })).toBe("/kepgeo?history=veh_7");
    expect(kepgeoHref({ tab: "zones", history: "veh_7", vehicle: "veh_7" })).toBe("/kepgeo?tab=zones");
  });

  it("«Действия» машины (30.09) — журнал с машиной в адресе, туда и обратно", () => {
    expect(kepgeoHref({ tab: "journal", vehicle: "veh_7" })).toBe("/kepgeo?tab=journal&vehicle=veh_7");
    expect(parseKepgeoView(sp("tab=journal&vehicle=veh_7")).vehicle).toBe("veh_7");
    expect(parseKepgeoView(sp("tab=locks&vehicle=veh_7"))).toMatchObject({ tab: "locks", vehicle: null });
  });

  it("туда и обратно — тот же вид", () => {
    const views = [
      { tab: "events", vehicle: "veh_1", range: "7d" },
      { tab: "map", history: "veh_2" },
      { tab: "reports" },
    ] as const;
    for (const v of views) {
      const href = kepgeoHref(v);
      const back = parseKepgeoView(new URL(href, "https://x").searchParams);
      expect(kepgeoHref(back)).toBe(href);
    }
  });

  it("сравнение видов", () => {
    const a = parseKepgeoView(sp("tab=events&vehicle=veh_1"));
    expect(sameView(a, parseKepgeoView(sp("vehicle=veh_1&tab=events")))).toBe(true);
    expect(sameView(a, parseKepgeoView(sp("tab=events")))).toBe(false);
  });

  it("у каждой вкладки есть подпись", () => {
    for (const tab of KEPGEO_TABS) expect(KEPGEO_TAB_LABEL[tab]).toMatch(/^kg/);
  });
});

// Аудит 27.09, M2: скрытая лента событий вне своей вкладки получала умолчания
// адреса — лишний запрос к провайдеру и потерянный фильтр при возврате.
describe("фильтр событий переживает уход с вкладки", () => {
  const last = { vehicle: "veh_7", range: "7d" as const };

  it("на другой вкладке — последний фильтр, тот же объект (без перерисовки)", () => {
    expect(rememberEventsFilter(parseKepgeoView(sp("tab=zones")), last)).toBe(last);
    expect(rememberEventsFilter(parseKepgeoView(sp("")), last)).toBe(last);
  });

  it("на вкладке событий — правда в адресе", () => {
    expect(rememberEventsFilter(parseKepgeoView(sp("tab=events&vehicle=veh_2")), last)).toEqual({ vehicle: "veh_2", range: "today" });
    expect(rememberEventsFilter(parseKepgeoView(sp("tab=events&vehicle=veh_7&range=7d")), last)).toBe(last);
  });

  it("возврат на вкладку по кнопке восстанавливает фильтр в адресе", () => {
    const back = rememberEventsFilter(parseKepgeoView(sp("tab=reports")), last);
    expect(kepgeoHref({ tab: "events", ...back })).toBe("/kepgeo?tab=events&vehicle=veh_7&range=7d");
  });
});
