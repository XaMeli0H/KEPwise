// Зоны и отчёты KEPgeo (этап 5): разбор ответов, проверка ввода, круг для
// карты, период в поясе фирмы, сводка и CSV.
import { describe, expect, it } from "vitest";
import {
  buildSummaryCsv,
  parseSummary,
  parseZones,
  presetRange,
  radiusFromSlider,
  radiusLabel,
  sliderFromRadius,
  summaryRange,
  summaryTotals,
  validateZoneInput,
  isZoneKind,
  zoneKindFrom,
  parseZone,
  zoneCounts,
  zoneLabelCompact,
  ZONE_LABEL_COMPACT_SPAN_DEG,
  zoneGeometryChanged,
  zoneKindOf,
  zoneOfPoint,
  zoneLook,
  sameZoneLook,
  ZONE_KIND_COLORS,
  ZONE_KIND_ICON,
  ZONE_OTHER_COLORS,
  ZONE_OTHER_COLOR_KEYS,
  ZONE_OTHER_ICONS,
  type ZonePoint,
  zonedMidnight,
  ZONE_RADIUS_MAX_M,
  ZONE_RADIUS_MIN_M,
} from "./kepgeo-zones";

describe("validateZoneInput", () => {
  it("принимает нормальную зону и округляет радиус до метра", () => {
    const r = validateZoneInput({ name: "  Depot Nord ", lat: 52.5, lon: 13.4, radiusM: 300.4 });
    expect(r).toEqual({ ok: true, value: { name: "Depot Nord", kind: "other", icon: null, color: null, lat: 52.5, lon: 13.4, radiusM: 300 } });
  });
  it("имя обязательно, координаты — на Земле, радиус — в пределах Telematic", () => {
    expect(validateZoneInput({ name: "  ", lat: 1, lon: 1, radiusM: 100 })).toEqual({ ok: false, code: "kgZoneNameRequired" });
    expect(validateZoneInput({ name: "A", lat: 91, lon: 1, radiusM: 100 })).toEqual({ ok: false, code: "kgZoneBadCoords" });
    expect(validateZoneInput({ name: "A", lat: 1, lon: "x", radiusM: 100 })).toEqual({ ok: false, code: "kgZoneBadCoords" });
    expect(validateZoneInput({ name: "A", lat: 1, lon: 1, radiusM: ZONE_RADIUS_MIN_M - 1 })).toEqual({ ok: false, code: "kgZoneBadRadius" });
    expect(validateZoneInput({ name: "A", lat: 1, lon: 1, radiusM: ZONE_RADIUS_MAX_M + 1 })).toEqual({ ok: false, code: "kgZoneBadRadius" });
    expect(validateZoneInput(null)).toEqual({ ok: false, code: "kgZoneNameRequired" });
  });
  it("числа строкой из формы тоже понимает", () => {
    const r = validateZoneInput({ name: "A", lat: "52.5", lon: "13.4", radiusM: "500" });
    expect(r.ok && r.value.radiusM).toBe(500);
  });
});

describe("parseZones", () => {
  it("читает {zones:[…]} и голый массив, кривые строки пропускает", () => {
    const raw = [
      { id: "z1", name: "Hof", lat: 52.5, lon: 13.4, radiusM: 250, vehicleIds: ["veh_1", 7] },
      { id: 2, name: "Ohne", lat: "52.6", lon: 13.5, radiusM: 100 },
      { id: "bad", lat: "x", lon: 1, radiusM: 1 },
      null,
    ];
    const a = parseZones({ zones: raw });
    expect(a).toEqual([
      { id: "z1", name: "Hof", lat: 52.5, lon: 13.4, radiusM: 250, vehicleIds: ["veh_1"], kind: null, icon: null, color: null },
      { id: "2", name: "Ohne", lat: 52.6, lon: 13.5, radiusM: 100, vehicleIds: [], kind: null, icon: null, color: null },
    ]);
    expect(parseZones(raw)).toEqual(a);
    expect(parseZones(null)).toEqual([]);
    expect(parseZones({ zones: "no" })).toEqual([]);
  });
});

describe("radiusLabel", () => {
  const num = (n: number, d: number) => n.toFixed(d).replace(".", ",");
  it("метры до километра, дальше километры", () => {
    expect(radiusLabel(300, num)).toBe("300 m");
    expect(radiusLabel(999, num)).toBe("999 m");
    expect(radiusLabel(1000, num)).toBe("1 km");
    expect(radiusLabel(2500, num)).toBe("2,5 km");
    expect(radiusLabel(100_000, num)).toBe("100 km");
  });
});

describe("ползунок радиуса", () => {
  it("края — 50 м и 100 км, середина — круглое число, туда и обратно", () => {
    expect(radiusFromSlider(0)).toBe(50);
    expect(radiusFromSlider(1000)).toBe(100_000);
    expect(radiusFromSlider(500)).toBe(2200); // √(50·100000) ≈ 2236 → шаг 100 м
    expect(radiusFromSlider(-5)).toBe(50);
    expect(sliderFromRadius(50)).toBe(0);
    expect(sliderFromRadius(100_000)).toBe(1000);
    expect(radiusFromSlider(sliderFromRadius(300))).toBe(300);
    expect(radiusFromSlider(sliderFromRadius(5000))).toBe(5000);
  });
});

describe("presetRange", () => {
  it("7 дней — сегодня и шесть до него; месяц и квартал — с первого числа", () => {
    expect(presetRange("7d", "2026-09-26")).toEqual({ since: "2026-09-20", until: "2026-09-26" });
    expect(presetRange("month", "2026-09-26")).toEqual({ since: "2026-09-01", until: "2026-09-26" });
    expect(presetRange("quarter", "2026-09-26")).toEqual({ since: "2026-07-01", until: "2026-09-26" });
    expect(presetRange("quarter", "2026-01-02")).toEqual({ since: "2026-01-01", until: "2026-01-02" });
    // Через границу года и месяца.
    expect(presetRange("prevMonth", "2026-09-26")).toEqual({ since: "2026-08-01", until: "2026-08-31" });
    expect(presetRange("prevMonth", "2026-03-01")).toEqual({ since: "2026-02-01", until: "2026-02-28" });
    expect(presetRange("prevMonth", "2026-01-15")).toEqual({ since: "2025-12-01", until: "2025-12-31" });
    expect(presetRange("7d", "2026-01-03")).toEqual({ since: "2025-12-28", until: "2026-01-03" });
  });
});

describe("zonedMidnight", () => {
  it("ноль часов по Берлину летом — 22:00 UTC накануне, зимой — 23:00", () => {
    expect(zonedMidnight("2026-07-15", "Europe/Berlin")?.toISOString()).toBe("2026-07-14T22:00:00.000Z");
    expect(zonedMidnight("2026-01-15", "Europe/Berlin")?.toISOString()).toBe("2026-01-14T23:00:00.000Z");
    expect(zonedMidnight("2026-01-15", "UTC")?.toISOString()).toBe("2026-01-15T00:00:00.000Z");
    expect(zonedMidnight("2026-02-31", "UTC")).toBeNull();
    expect(zonedMidnight("nope", "UTC")).toBeNull();
  });
});

describe("summaryRange", () => {
  it("даёт начало первого дня и конец последнего в поясе фирмы", () => {
    const r = summaryRange("2026-09-20", "2026-09-26", "Europe/Berlin");
    expect(r).toEqual({ ok: true, sinceIso: "2026-09-19T22:00:00.000Z", untilIso: "2026-09-26T22:00:00.000Z", days: 7 });
  });
  it("один день — сутки", () => {
    const r = summaryRange("2026-09-26", "2026-09-26", "UTC");
    expect(r.ok && r.days).toBe(1);
    expect(r.ok && r.untilIso).toBe("2026-09-27T00:00:00.000Z");
  });
  it("«от» позже «до», кривая дата и больше 366 дней — отказ словами", () => {
    expect(summaryRange("2026-09-27", "2026-09-26", null)).toEqual({ ok: false, code: "kgRepRangeBad" });
    expect(summaryRange("2026-13-01", "2026-09-26", null)).toEqual({ ok: false, code: "kgRepRangeBad" });
    expect(summaryRange("2025-09-25", "2026-09-26", null)).toEqual({ ok: false, code: "kgRepRangeTooLong" });
    expect(summaryRange("2025-09-26", "2026-09-26", null).ok).toBe(true);
  });
});

describe("parseSummary / summaryTotals", () => {
  const body = {
    summary: [
      { vehicleId: "veh_1", distanceKm: 120.5, maxSpeedKmh: 98, averageSpeedKmh: 40, engineHours: 5, spentFuelLiters: 12.3 },
      { vehicleId: "veh_2", distanceKm: 30, maxSpeedKmh: 70, averageSpeedKmh: 20, engineHours: 2, spentFuelLiters: null },
      // Вторая порция той же машины — складывается.
      { vehicleId: "veh_1", distanceKm: 10, maxSpeedKmh: 110, averageSpeedKmh: 50, engineHours: 1, spentFuelLiters: 1 },
      { vehicleId: "", distanceKm: 1 },
      "junk",
    ],
    clamped: { veh_2: "2026-09-10T00:00:00Z", veh_9: 5 },
  };
  it("разбирает строки, складывает порции и читает зажим", () => {
    const s = parseSummary(body);
    expect(s.rows).toHaveLength(2);
    const v1 = s.rows.find((r) => r.vehicleId === "veh_1")!;
    expect(v1.distanceKm).toBeCloseTo(130.5);
    expect(v1.maxSpeedKmh).toBe(110);
    expect(v1.engineHours).toBe(6);
    expect(v1.spentFuelLiters).toBeCloseTo(13.3);
    // Средняя — по километрам: (40·120.5 + 50·10) / 130.5.
    expect(v1.averageSpeedKmh).toBeCloseTo((40 * 120.5 + 50 * 10) / 130.5);
    expect(s.clamped).toEqual({ veh_2: "2026-09-10T00:00:00Z" });
    expect(parseSummary(null)).toEqual({ rows: [], clamped: {} });
  });
  it("итоги: сумма км/часов/литров, максимум скорости, средняя по километрам", () => {
    const t = summaryTotals(parseSummary(body).rows);
    expect(t.vehicles).toBe(2);
    expect(t.distanceKm).toBeCloseTo(160.5);
    expect(t.maxSpeedKmh).toBe(110);
    expect(t.engineHours).toBe(8);
    expect(t.spentFuelLiters).toBeCloseTo(13.3);
    expect(t.averageSpeedKmh).toBeCloseTo((40 * 120.5 + 50 * 10 + 20 * 30) / 160.5);
    expect(summaryTotals([])).toEqual({ vehicles: 0, distanceKm: 0, maxSpeedKmh: null, averageSpeedKmh: null, engineHours: null, spentFuelLiters: null });
  });
});

describe("buildSummaryCsv", () => {
  it("строки по километрам вниз, итог последним, зажим — датой", () => {
    const csv = buildSummaryCsv(
      parseSummary({
        summary: [
          { vehicleId: "veh_2", distanceKm: 30, maxSpeedKmh: 70, averageSpeedKmh: 20, engineHours: 2, spentFuelLiters: null },
          { vehicleId: "veh_1", distanceKm: 120.5, maxSpeedKmh: 98, averageSpeedKmh: 40, engineHours: 5, spentFuelLiters: 12.3 },
        ],
        clamped: { veh_2: "2026-09-10T00:00:00Z" },
      }),
      { sheet: "KEPgeo", vehicle: "Fahrzeug", km: "km", max: "max", avg: "avg", hours: "h", fuel: "l", from: "ab", total: "Gesamt" },
      (id) => (id === "veh_1" ? "B-KEP 1011" : "B-KEP 1014"),
      (n) => String(Math.round(n * 10) / 10).replace(".", ","),
      (iso) => iso.slice(0, 10),
    );
    const lines = csv.replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0]).toBe("KEPgeo");
    expect(lines[1]).toBe("Fahrzeug;km;max;avg;h;l;ab");
    expect(lines[2]).toBe("B-KEP 1011;120,5;98;40;5;12,3;");
    expect(lines[3]).toBe("B-KEP 1014;30;70;20;2;;2026-09-10");
    expect(lines[4]).toBe("Gesamt;150,5;98;36;7;12,3;");
  });
});

describe("zoomForRadius — подлёт к зоне на общей карте", () => {
  it("маленький круг — ближе, большой — дальше, в пределах 8…17", async () => {
    const { zoomForRadius } = await import("./kepgeo-zones");
    const small = zoomForRadius(100, 52.5);
    const big = zoomForRadius(20_000, 52.5);
    expect(small).toBeGreaterThan(big);
    expect(zoomForRadius(1, 52.5)).toBe(17);
    expect(zoomForRadius(100_000_000, 52.5)).toBe(8);
  });
});

describe("места", () => {
  const depot = { id: "1", name: "Depot Nord", lat: 52.5, lon: 13.4, radiusM: 300, vehicleIds: [], kind: "depot" as const, icon: null, color: null };
  const home = { ...depot, id: "2", name: "Zuhause · Müller", radiusM: 60, kind: "home" as const };
  const home2 = { ...home, id: "3", name: "Zuhause · Schmidt" };
  const pt = (over: Partial<ZonePoint>): ZonePoint => ({ lat: 52.5, lon: 13.4, unmatched: null, driverName: null, ...over });
  const pointAtDistance = (z: { lat: number; lon: number }, m: number) => ({ lat: z.lat + m / 111_195, lon: z.lon });

  it("parseZone: kind null; validateZoneInput: незнакомый kind → other", () => {
    expect(parseZone({ id: "1", name: "A", lat: 1, lon: 1, radiusM: 100 })?.kind).toBeNull();
    const base = { name: "A", lat: 1, lon: 1, radiusM: 100 };
    expect(validateZoneInput({ ...base, kind: "garage" })).toMatchObject({ ok: true, value: { kind: "other" } });
    expect(validateZoneInput(base)).toMatchObject({ ok: true, value: { kind: "other" } });
    expect(validateZoneInput({ ...base, kind: "home" })).toMatchObject({ ok: true, value: { kind: "home" } });
  });
  it("«клиент» из v0.102.0 читается офисом, незнакомое — без типа", () => {
    expect(zoneKindFrom("customer")).toBe("office");
    expect(zoneKindFrom("office")).toBe("office");
    expect(zoneKindFrom("garage")).toBeNull();
    expect(zoneKindFrom(null)).toBeNull();
    expect(isZoneKind("customer")).toBe(false);
  });

  it("validateZoneInput: «customer» от старого клиента → office", () => {
    const v = validateZoneInput({ name: "Büro", kind: "customer", lat: 52.5, lon: 13.4, radiusM: 100 });
    expect(v.ok && v.value.kind).toBe("office");
  });

  it("isZoneKind и zoneKindOf", () => {
    expect(isZoneKind("parking")).toBe(true);
    expect(isZoneKind("garage")).toBe(false);
    expect(zoneKindOf({ kind: null })).toBe("other");
    expect(zoneKindOf({ kind: "depot" })).toBe("depot");
  });
  it("zoneOfPoint: на границе внутри, на метр дальше — вне", () => {
    expect(zoneOfPoint(pt(pointAtDistance(depot, 299.5)), [depot])?.id).toBe("1");
    expect(zoneOfPoint(pt(pointAtDistance(depot, 301)), [depot])).toBeNull();
  });
  it("zoneOfPoint: вложенные — меньший радиус", () => expect(zoneOfPoint(pt({}), [depot, home])?.id).toBe("2"));
  it("zoneOfPoint: равные радиусы — по фамилии водителя", () => {
    expect(zoneOfPoint(pt({ driverName: "Anna Schmidt" }), [home, home2])?.id).toBe("3");
    expect(zoneOfPoint(pt({ driverName: "Томас Мюллер" }), [home2, home])?.id).toBe("2");
    expect(zoneOfPoint(pt({ driverName: "Jürgen Muller" }), [home2, home])?.id).toBe("2");
  });
  it("zoneOfPoint: unmatched → null; пустые зоны → null", () => {
    expect(zoneOfPoint(pt({ unmatched: { reason: "dup" } }), [depot])).toBeNull();
    expect(zoneOfPoint(pt({}), [])).toBeNull();
  });
  it("zoneCounts: silentLong не считается, нули не возвращаются", () => {
    const m = zoneCounts([pt({}), pt({ silentLong: true }), pt({ lat: 53 })], [depot]);
    expect(m.get("1")).toBe(1);
    expect(m.size).toBe(1);
  });
  it("zoneGeometryChanged: только kind — false; радиус — true", () => {
    const next = { name: depot.name, lat: depot.lat, lon: depot.lon, radiusM: depot.radiusM, kind: "home" as const };
    expect(zoneGeometryChanged(depot, next)).toBe(false);
    expect(zoneGeometryChanged(depot, { ...next, radiusM: 301 })).toBe(true);
  });
  it("zoneGeometryChanged: prev с пробелом в имени и дробным радиусом против нормализованного next — false", () => {
    const prev = { name: "Depot ", lat: 52.5, lon: 13.4, radiusM: 312.4 };
    const v = validateZoneInput({ ...prev, kind: "depot" });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.value).toMatchObject({ name: "Depot", radiusM: 312 });
    expect(zoneGeometryChanged(prev, v.value)).toBe(false);
    expect(zoneGeometryChanged(prev, { ...v.value, name: "Depot 2" })).toBe(true);
    expect(zoneGeometryChanged(prev, { ...v.value, radiusM: 313 })).toBe(true);
  });
});

describe("вид «Другого»: значок и цвет (278)", () => {
  const base = { name: "A", lat: 1, lon: 1, radiusM: 100 };

  it("справочники: 11 значков (булавка первой), 7 цветов (серый первым)", () => {
    expect(ZONE_OTHER_ICONS).toHaveLength(11);
    expect(ZONE_OTHER_ICONS[0]).toBe("pin");
    expect(ZONE_OTHER_COLOR_KEYS).toEqual(["grey", "red", "orange", "yellow", "teal", "indigo", "fuchsia"]);
    expect(ZONE_OTHER_COLORS.grey).toEqual(ZONE_KIND_COLORS.other);
  });

  it("validateZoneInput: значок и цвет только у «Другого» и только из списка", () => {
    expect(validateZoneInput({ ...base, kind: "other", icon: "fuel", color: "red" })).toMatchObject({ ok: true, value: { icon: "fuel", color: "red" } });
    expect(validateZoneInput({ ...base, kind: "depot", icon: "fuel", color: "red" })).toMatchObject({ ok: true, value: { icon: null, color: null } });
    expect(validateZoneInput({ ...base, kind: "other", icon: "rocket", color: "beige" })).toMatchObject({ ok: true, value: { icon: null, color: null } });
    expect(validateZoneInput({ ...base, kind: "other", icon: 7, color: {} })).toMatchObject({ ok: true, value: { icon: null, color: null } });
    expect(validateZoneInput({ ...base, kind: "other", color: "toString" })).toMatchObject({ ok: true, value: { color: null } });
    // Незнакомый тип читается «Другим» — и выбор сохраняется.
    expect(validateZoneInput({ ...base, kind: "garage", icon: "flag", color: "teal" })).toMatchObject({ ok: true, value: { kind: "other", icon: "flag", color: "teal" } });
  });

  it("zoneLook: типы — значок и цвет типа, выбор у них игнорируется", () => {
    expect(zoneLook({ kind: "depot", icon: "fuel", color: "red" })).toEqual({ icon: ZONE_KIND_ICON.depot, color: ZONE_KIND_COLORS.depot });
    expect(zoneLook({ kind: "home" })).toEqual({ icon: "house", color: ZONE_KIND_COLORS.home });
  });

  it("zoneLook: «Другое» и зона без типа — выбранное, иначе булавка и серый", () => {
    expect(zoneLook({ kind: "other", icon: null, color: null })).toEqual({ icon: "pin", color: ZONE_OTHER_COLORS.grey });
    expect(zoneLook({ kind: null })).toEqual({ icon: "pin", color: ZONE_OTHER_COLORS.grey });
    expect(zoneLook({ kind: "other", icon: "coffee", color: "fuchsia" })).toEqual({ icon: "coffee", color: ZONE_OTHER_COLORS.fuchsia });
    expect(zoneLook({ kind: "other", icon: "store", color: null })).toEqual({ icon: "store", color: ZONE_OTHER_COLORS.grey });
  });

  it("sameZoneLook: умолчания равны явным, у типов значок/цвет не важны", () => {
    expect(sameZoneLook({ kind: "other", icon: null, color: null }, { kind: "other", icon: "pin", color: "grey" })).toBe(true);
    expect(sameZoneLook({ kind: "other", icon: "pin", color: "grey" }, { kind: "other", icon: "pin", color: "red" })).toBe(false);
    expect(sameZoneLook({ kind: "depot", icon: null, color: null }, { kind: "depot", icon: "fuel", color: "red" })).toBe(true);
    expect(sameZoneLook({ kind: null }, { kind: "other" })).toBe(false);
  });

  it("счёт и «в какой зоне» от вида не зависят", () => {
    const z1 = { id: "1", name: "Tanke", lat: 52.5, lon: 13.4, radiusM: 300, vehicleIds: [], kind: "other" as const, icon: "fuel" as const, color: "red" as const };
    const pt: ZonePoint = { lat: 52.5, lon: 13.4, unmatched: null, driverName: null };
    expect(zoneOfPoint(pt, [z1])?.id).toBe("1");
    expect(zoneCounts([pt, pt], [z1]).get("1")).toBe(2);
    const next = validateZoneInput({ ...z1, icon: "coffee", color: "teal" });
    expect(next.ok && zoneGeometryChanged(z1, next.value)).toBe(false);
  });
});

describe("zoneLabelCompact — зона при отдалении (28–29.10)", () => {
  it("весь Берлин (0,5°) и несколько районов (0,1°) — значок в центре; вплотную (0,03°) — круг и имя", () => {
    expect(zoneLabelCompact(0.5)).toBe(true);
    expect(zoneLabelCompact(0.1)).toBe(true);
    expect(zoneLabelCompact(0.03)).toBe(false);
  });
  it("порог ZONE_LABEL_COMPACT_SPAN_DEG включительно — компактно", () => {
    expect(zoneLabelCompact(ZONE_LABEL_COMPACT_SPAN_DEG)).toBe(true);
    expect(zoneLabelCompact(ZONE_LABEL_COMPACT_SPAN_DEG - 0.001)).toBe(false);
  });
});
