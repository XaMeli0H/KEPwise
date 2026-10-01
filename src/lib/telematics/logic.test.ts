import { describe, expect, it } from "vitest";
import { MAX_FORWARD_JUMP_KM, canOdometerUpdates, computeOdometerUpdates, fleetMatchSummary, manualClaimRefusal } from "./logic";

describe("canOdometerUpdates", () => {
  const now = Date.parse("2026-09-29T09:00:00Z");
  const current = new Map([
    ["v1", 271_616],
    ["v2", 80_000],
  ]);

  it("первая точка машины — любой рост: 271 616 → 272 932", () => {
    expect(canOdometerUpdates([{ vehicleId: "v1", odometerKm: 272_932.4 }], current, new Map(), "2026-09-29", now)).toEqual([
      { vehicleId: "v1", odometer: 272_932 },
    ]);
  });

  it("не пишет вниз, ноль, NaN и машины не из парка", () => {
    const readings = [
      { vehicleId: "v1", odometerKm: 271_000 },
      { vehicleId: "v2", odometerKm: 0 },
      { vehicleId: "v2", odometerKm: Number.NaN },
      { vehicleId: "ghost", odometerKm: 10_000 },
    ];
    expect(canOdometerUpdates(readings, current, new Map(), "2026-09-29", now)).toEqual([]);
  });

  it("одна точка в сутки: сегодня уже есть — не пишет", () => {
    const last = new Map([["v1", { odometer: 272_900, recordedAt: "2026-09-29T05:00:00Z", day: "2026-09-29" }]]);
    expect(canOdometerUpdates([{ vehicleId: "v1", odometerKm: 272_950 }], new Map([["v1", 272_900]]), last, "2026-09-29", now)).toEqual([]);
  });

  it("больше 1500 км за сутки от прошлой точки — мусор; за три дня можно больше", () => {
    const yesterday = new Map([["v2", { odometer: 80_000, recordedAt: "2026-09-28T09:00:00Z", day: "2026-09-28" }]]);
    expect(canOdometerUpdates([{ vehicleId: "v2", odometerKm: 81_501 }], current, yesterday, "2026-09-29", now)).toEqual([]);
    expect(canOdometerUpdates([{ vehicleId: "v2", odometerKm: 81_500 }], current, yesterday, "2026-09-29", now)).toEqual([
      { vehicleId: "v2", odometer: 81_500 },
    ]);
    const threeDays = new Map([["v2", { odometer: 80_000, recordedAt: "2026-09-26T09:00:00Z", day: "2026-09-26" }]]);
    expect(canOdometerUpdates([{ vehicleId: "v2", odometerKm: 83_000 }], current, threeDays, "2026-09-29", now)).toHaveLength(1);
  });

  it("первая точка с гигантским скачком (перепутанная машина) — не пишет", () => {
    expect(
      canOdometerUpdates([{ vehicleId: "v2", odometerKm: 80_000 + MAX_FORWARD_JUMP_KM + 1 }], current, new Map(), "2026-09-29", now),
    ).toEqual([]);
  });

  it("две точки одной машины в ответе — одна запись", () => {
    const readings = [
      { vehicleId: "v1", odometerKm: 272_000 },
      { vehicleId: "v1", odometerKm: 272_100 },
    ];
    expect(canOdometerUpdates(readings, current, new Map(), "2026-09-29", now)).toHaveLength(1);
  });
});

const vehicles = [
  { id: "v1", currentOdometer: 50_000 },
  { id: "v2", currentOdometer: 80_000 },
  { id: "v3", currentOdometer: 0 },
];
const mapping = [
  { vehicleId: "v1", externalId: "u1" },
  { vehicleId: "v2", externalId: "u2" },
  { vehicleId: "v3", externalId: "u3" },
];

describe("computeOdometerUpdates", () => {
  it("пишет только выросшие пробеги и округляет", () => {
    const readings = new Map([
      ["u1", 50_123.6],
      ["u2", 79_000], // меньше текущего — пропуск
    ]);
    expect(computeOdometerUpdates(vehicles, mapping, readings)).toEqual([
      { vehicleId: "v1", odometer: 50_124 },
    ]);
  });

  it("пропускает машины без маппинга и без показаний", () => {
    const readings = new Map([["unknown", 99_999]]);
    expect(computeOdometerUpdates(vehicles, [], readings)).toEqual([]);
    expect(computeOdometerUpdates(vehicles, mapping, new Map())).toEqual([]);
  });

  it("отсекает мусор: NaN, ноль, отрицательные, гигантский скачок", () => {
    const readings = new Map([
      ["u1", Number.NaN],
      ["u2", 80_000 + MAX_FORWARD_JUMP_KM + 1], // перепутанный юнит
      ["u3", -5],
    ]);
    expect(computeOdometerUpdates(vehicles, mapping, readings)).toEqual([]);
  });

  it("для машины с нулевым одометром скачок разрешён (первичное заполнение)", () => {
    const readings = new Map([["u3", 154_320]]);
    expect(computeOdometerUpdates(vehicles, mapping, readings)).toEqual([
      { vehicleId: "v3", odometer: 154_320 },
    ]);
  });
});

// Аудит 27.09: отказ RLS у кулдауна ручного синка выглядел как «слишком часто».
describe("почему ручной синк не забрал слот", () => {
  const now = Date.parse("2026-09-27T10:00:00Z");
  const cd = 10 * 60_000;
  it("прошлый запуск свежее кулдауна — «слишком часто»", () => {
    expect(manualClaimRefusal("2026-09-27T09:55:00Z", now, cd)).toBe("telemRateLimit");
  });
  it("прошлый запуск давно или не было — это отказ, а не кулдаун", () => {
    expect(manualClaimRefusal("2026-09-27T09:00:00Z", now, cd)).toBe("forbidden");
    expect(manualClaimRefusal(null, now, cd)).toBe("forbidden");
  });
});

// 01.10: сопоставление машин — по госномеру, без ручных селектов.
describe("сводка сшивки парка с KEPgeo", () => {
  const v = (id: string, plateKey: string, archived = false) => ({ id, label: id, plateKey, archived });
  const p = (externalId: string, plate: string, vehicleId: string | null) => ({ externalId, plate, plateKey: plate.replace(/\W/g, "").toUpperCase(), vehicleId });

  it("пустой парк и ни одной точки — ноль, без падений", () => {
    expect(fleetMatchSummary([], [])).toEqual({ matched: 0, noTracker: [], unknownTrackers: [], duplicateTrackers: [] });
  });

  it("сшитые, без трекера и трекер с чужим номером — раздельно", () => {
    const s = fleetMatchSummary(
      [v("a", "BKEP1"), v("b", "BKEP2")],
      [p("veh_1", "B-KEP 1", "a"), p("veh_9", "B-XX 9", null)],
    );
    expect(s.matched).toBe(1);
    expect(s.noTracker.map((x) => x.id)).toEqual(["b"]);
    expect(s.unknownTrackers).toEqual([{ externalId: "veh_9", plate: "B-XX 9" }]);
  });

  it("трекер архивной машины — не «номер не найден», архивная — не «без трекера»", () => {
    const s = fleetMatchSummary([v("old", "BKEP7", true)], [p("veh_7", "B-KEP 7", null)]);
    expect(s).toEqual({ matched: 0, noTracker: [], unknownTrackers: [], duplicateTrackers: [] });
  });

  it("второй трекер на номер из парка — не «номер не найден», а отдельно", () => {
    const s = fleetMatchSummary(
      [v("a", "BKEP1")],
      [p("veh_1", "B-KEP 1", "a"), p("veh_2", "B-KEP 1", null)],
    );
    expect(s.matched).toBe(1);
    expect(s.unknownTrackers).toEqual([]);
    expect(s.duplicateTrackers).toEqual([{ externalId: "veh_2", plate: "B-KEP 1" }]);
  });
});
