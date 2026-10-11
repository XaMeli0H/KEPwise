// История машины KEPgeo (этап 3): пресеты периода по поясу фирмы, разбор
// ответов провайдера, зажим `clampedTo`, CSV в европейском формате.
import { describe, expect, it } from "vitest";
import {
  feedRows,
  trackCameraMove,
  customRange,
  durationParts,
  historyFileName,
  isHistoryRange,
  isoOrNull,
  localMidnightUtc,
  parseStops,
  parseSummary,
  parseTrack,
  parseTrips,
  rangeBounds,
  shiftDate,
  stopsCsv,
  trackAllowed,
  trackBounds,
  tripsCsv,
  tripTotals,
  validateCustom,
} from "./kepgeo-history";

const TZ = "Europe/Berlin";

describe("пресеты периода", () => {
  it("24 часа — скользящие сутки до «сейчас»", () => {
    const now = new Date("2026-09-26T06:00:00Z");
    expect(rangeBounds("24h", now, TZ)).toEqual({ since: "2026-09-25T06:00:00.000Z", until: "2026-09-26T06:00:00.000Z" });
  });

  it("7 дней — с полуночи по Берлину шесть дней назад, а не минус 168 часов", () => {
    // 26.09 08:00 Берлин → сегодня 26.09, старт 20.09 00:00 CEST = 19.09 22:00Z
    const now = new Date("2026-09-26T06:00:00Z");
    expect(rangeBounds("7d", now, TZ)).toEqual({ since: "2026-09-19T22:00:00.000Z", until: "2026-09-26T06:00:00.000Z" });
  });

  it("ночью по Берлину «сегодня» — берлинское, не UTC", () => {
    // 25.09 23:30Z = 26.09 01:30 Берлин: неделя считается от 26-го
    const now = new Date("2026-09-25T23:30:00Z");
    expect(rangeBounds("7d", now, TZ).since).toBe("2026-09-19T22:00:00.000Z");
  });

  it("30 дней — 29 дней назад с полуночи", () => {
    const now = new Date("2026-09-26T06:00:00Z");
    expect(rangeBounds("30d", now, TZ).since).toBe("2026-08-27T22:00:00.000Z");
  });

  it("через перевод часов период короче предела провайдера", () => {
    // 27.10.2026 — после конца летнего времени (25.10): старт 21.10 ещё в CEST
    const now = new Date("2026-10-27T12:00:00Z");
    const { since, until } = rangeBounds("7d", now, TZ);
    expect(since).toBe("2026-10-20T22:00:00.000Z");
    expect(Date.parse(until) - Date.parse(since)).toBeLessThanOrEqual(7 * 86_400_000);
  });

  // /qa 26.09, T1: неделя конца летнего времени (25.10.2026) — день перевода
  // длится 25 ч, и «с полуночи шесть дней назад» в последний час суток длиннее
  // 7×24 ч; провайдер (reports.py: `until − since > 7 дней`) отказывал `bad-range`.
  it.each([
    ["2026-10-25T22:30:00Z", "25.10 23:30 — сам день перевода"],
    ["2026-10-28T22:30:00Z", "28.10 23:30 — середина недели"],
    ["2026-10-31T22:30:00Z", "31.10 23:30 — последний день, где полночь 25.10 ещё в окне"],
  ])("«7 дней» %s (%s) не длиннее 168 ч", (iso) => {
    const now = new Date(iso);
    const { since, until } = rangeBounds("7d", now, TZ);
    expect(Date.parse(until) - Date.parse(since)).toBeLessThanOrEqual(7 * 86_400_000);
    expect(until).toBe(now.toISOString());
  });

  it("25.10 23:30 — начало зажато ровно на «сейчас − 168 ч», а не полночь 19.10 (168,5 ч)", () => {
    const now = new Date("2026-10-25T22:30:00Z");
    expect(localMidnightUtc("2026-10-19", TZ).toISOString()).toBe("2026-10-18T22:00:00.000Z");
    expect(rangeBounds("7d", now, TZ).since).toBe("2026-10-18T22:30:00.000Z");
  });

  it("весенний перевод (29.03.2026, день 23 ч) — период короче, зажим не нужен: с полуночи", () => {
    const now = new Date("2026-04-01T21:30:00Z"); // 01.04 23:30 CEST
    const { since, until } = rangeBounds("7d", now, TZ);
    expect(since).toBe("2026-03-25T23:00:00.000Z"); // полночь 26.03 по Берлину (CET)
    expect(Date.parse(until) - Date.parse(since)).toBeLessThan(7 * 86_400_000);
  });

  it("30 дней трека не имеют — начало не зажимается, остаётся полночью", () => {
    const now = new Date("2026-10-25T22:30:00Z");
    expect(rangeBounds("30d", now, TZ).since).toBe(localMidnightUtc("2026-09-26", TZ).toISOString());
  });

  it("полночь в поясе: зимой UTC+1, летом UTC+2", () => {
    expect(localMidnightUtc("2026-01-15", TZ).toISOString()).toBe("2026-01-14T23:00:00.000Z");
    expect(localMidnightUtc("2026-07-15", TZ).toISOString()).toBe("2026-07-14T22:00:00.000Z");
    expect(localMidnightUtc("2026-07-15", null).toISOString()).toBe("2026-07-14T22:00:00.000Z");
  });

  it("сдвиг даты переходит через месяц и год", () => {
    expect(shiftDate("2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftDate("2026-01-03", -6)).toBe("2025-12-28");
  });

  it("трек — только до 7 дней; 30 дней показывает поездки и сводку", () => {
    expect(trackAllowed("24h")).toBe(true);
    expect(trackAllowed("7d")).toBe(true);
    expect(trackAllowed("30d")).toBe(false);
  });

  it("пресет из запроса проверяется, чужие строки не проходят", () => {
    expect(isHistoryRange("7d")).toBe(true);
    expect(isHistoryRange("14d")).toBe(false);
    expect(isHistoryRange(7)).toBe(false);
  });
});

describe("время провайдера", () => {
  it("микросекунды и +00:00 Traccar → чистый ISO", () => {
    expect(isoOrNull("2026-09-25T09:34:47.766000+00:00")).toBe("2026-09-25T09:34:47.766Z");
    expect(isoOrNull("2026-09-25T09:34:47Z")).toBe("2026-09-25T09:34:47.000Z");
  });
  it("мусор — null, а не Invalid Date", () => {
    expect(isoOrNull("вчера")).toBeNull();
    expect(isoOrNull(null)).toBeNull();
    expect(isoOrNull("")).toBeNull();
  });
});

describe("разбор ответов", () => {
  it("трек: точки с нормализованным временем, зажим сохранён", () => {
    const r = parseTrack({
      points: [
        { lat: 52.5, lon: 13.4, fixTime: "2026-09-25T09:34:47.766000+00:00", speedKmh: 12, courseDeg: 90, ignition: true, moving: true },
        { lat: 0, lon: 0, fixTime: "2026-09-25T09:35:47Z" },
        { lat: "52", lon: 13 },
        { lat: 52.51, lon: 13.41 },
      ],
      clampedTo: "2026-09-12T00:00:00Z",
    });
    expect(r.points).toEqual([
      { lat: 52.5, lon: 13.4, fixTime: "2026-09-25T09:34:47.766Z", speedKmh: 12, courseDeg: 90, ignition: true, moving: true },
      { lat: 52.51, lon: 13.41, fixTime: null, speedKmh: null, courseDeg: null, ignition: null, moving: null },
    ]);
    expect(r.clampedTo).toBe("2026-09-12T00:00:00.000Z");
  });

  it("трек: пустое или чужое тело — ноль точек без исключения", () => {
    expect(parseTrack(null)).toEqual({ points: [], clampedTo: null });
    expect(parseTrack({ points: "x" })).toEqual({ points: [], clampedTo: null });
    expect(parseTrack([])).toEqual({ points: [], clampedTo: null });
  });

  it("поездки: числа как есть, адреса null там, где провайдер их не знает", () => {
    const r = parseTrips({
      trips: [
        {
          vehicleId: "veh_2",
          startTime: "2026-09-25T09:35:37.778+00:00",
          endTime: "2026-09-26T06:03:49.565+00:00",
          durationS: 73692,
          distanceKm: 393.4,
          averageSpeedKmh: 19,
          maxSpeedKmh: 50,
          spentFuelLiters: 39.2,
          startLat: 52.5334898,
          startLon: 13.405,
          endLat: 52.5141636,
          endLon: 13.3854024,
          startAddress: null,
          endAddress: "",
        },
      ],
    });
    expect(r.trips).toHaveLength(1);
    expect(r.trips[0]).toMatchObject({ durationS: 73692, distanceKm: 393.4, startAddress: null, endAddress: null, endLon: 13.3854024 });
    expect(r.trips[0].startTime).toBe("2026-09-25T09:35:37.778Z");
    expect(r.clampedTo).toBeNull();
  });

  it("стоянки: координаты только годные, иначе null парой", () => {
    const r = parseStops({
      stops: [
        { startTime: "2026-09-25T09:34:47Z", endTime: "2026-09-25T09:35:37Z", durationS: 50, lat: 52.53, lon: 13.405, address: "Alexanderplatz", engineHours: 0, spentFuelLiters: 0 },
        { startTime: "2026-09-25T10:00:00Z", endTime: null, durationS: null, lat: 200, lon: 13.4 },
      ],
      clampedTo: "2026-09-12T00:00:00Z",
    });
    expect(r.stops[0]).toMatchObject({ lat: 52.53, lon: 13.405, address: "Alexanderplatz", durationS: 50, engineHours: 0 });
    expect(r.stops[1]).toMatchObject({ lat: null, lon: null, address: null, endTime: null });
    expect(r.clampedTo).toBe("2026-09-12T00:00:00.000Z");
  });

  it("сводка: строка своей машины и зажим из карты clamped", () => {
    const body = {
      summary: [
        { vehicleId: "veh_1", distanceKm: 10, maxSpeedKmh: 40, averageSpeedKmh: 20, engineHours: 1.5, spentFuelLiters: 2, startTime: "2026-09-20T00:00:00Z", endTime: "2026-09-26T06:00:00Z" },
        { vehicleId: "veh_2", distanceKm: 393.4, maxSpeedKmh: 50, averageSpeedKmh: 55, engineHours: 7.2, spentFuelLiters: 39.2 },
      ],
      clamped: { veh_2: "2026-09-25T09:34:47Z" },
    };
    expect(parseSummary(body, "veh_2")).toEqual({
      summary: { startTime: null, endTime: null, distanceKm: 393.4, maxSpeedKmh: 50, averageSpeedKmh: 55, engineHours: 7.2, spentFuelLiters: 39.2 },
      clampedTo: "2026-09-25T09:34:47.000Z",
    });
    expect(parseSummary(body, "veh_1").clampedTo).toBeNull();
    expect(parseSummary(body, "veh_9")).toEqual({ summary: null, clampedTo: null });
    expect(parseSummary({ summary: [] }, "veh_1").summary).toBeNull();
  });
});

describe("геометрия и итоги", () => {
  it("рамка трека — по крайним точкам; без точек — null", () => {
    expect(trackBounds([])).toBeNull();
    expect(
      trackBounds([
        { lat: 52.5, lon: 13.4 },
        { lat: 52.6, lon: 13.3 },
        { lat: 52.4, lon: 13.5 },
      ]),
    ).toEqual({ minLon: 13.3, minLat: 52.4, maxLon: 13.5, maxLat: 52.6 });
  });

  it("итог поездок складывает то, что есть, и не падает на null", () => {
    const t = { startTime: null, endTime: null, averageSpeedKmh: null, maxSpeedKmh: null, startLat: null, startLon: null, endLat: null, endLon: null, startAddress: null, endAddress: null };
    expect(
      tripTotals([
        { ...t, durationS: 600, distanceKm: 5.5, spentFuelLiters: 0.6 },
        { ...t, durationS: null, distanceKm: 4.5, spentFuelLiters: null },
      ]),
    ).toEqual({ count: 2, distanceKm: 10, durationS: 600, spentFuelLiters: 0.6 });
  });

  it("длительность — часы и минуты, меньше минуты — одна минута", () => {
    expect(durationParts(73692)).toEqual({ h: 20, m: 28 });
    expect(durationParts(50)).toEqual({ h: 0, m: 1 });
    expect(durationParts(3600)).toEqual({ h: 1, m: 0 });
  });
});

describe("CSV", () => {
  const time = (iso: string | null) => (iso ? `T(${iso})` : "");
  const tripLabels = {
    sheet: "Fahrten", start: "Start", end: "Ende", durationMin: "Dauer (Min)", distanceKm: "Strecke (km)", avgKmh: "Ø km/h",
    maxKmh: "Max km/h", fuelL: "Kraftstoff (l)", from: "Von", to: "Nach", startLat: "Start Breite", startLon: "Start Länge", endLat: "Ende Breite", endLon: "Ende Länge",
  };

  it("поездки: точка с запятой, десятичная запятая для de, BOM, адрес с «;» в кавычках", () => {
    const csv = tripsCsv(
      [
        {
          startTime: "2026-09-25T09:35:37.778Z", endTime: "2026-09-26T06:03:49.565Z", durationS: 73692, distanceKm: 393.4, averageSpeedKmh: 19, maxSpeedKmh: 50,
          spentFuelLiters: 39.2, startLat: 52.5334898, startLon: 13.405, endLat: 52.5141636, endLon: 13.3854024, startAddress: "Alexanderplatz; Berlin", endAddress: null,
        },
      ],
      { locale: "de", labels: tripLabels, time },
    );
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]).toBe("Fahrten");
    expect(lines[1]).toBe("Start;Ende;Dauer (Min);Strecke (km);Ø km/h;Max km/h;Kraftstoff (l);Von;Nach;Start Breite;Start Länge;Ende Breite;Ende Länge");
    expect(lines[2]).toBe('T(2026-09-25T09:35:37.778Z);T(2026-09-26T06:03:49.565Z);1228;393,4;19;50;39,2;"Alexanderplatz; Berlin";;52,5335;13,405;52,5142;13,3854');
  });

  it("английский документ пишет числа с точкой", () => {
    const csv = tripsCsv(
      [{ startTime: null, endTime: null, durationS: null, distanceKm: 1.5, averageSpeedKmh: null, maxSpeedKmh: null, spentFuelLiters: null, startLat: null, startLon: null, endLat: null, endLon: null, startAddress: null, endAddress: null }],
      { locale: "en", labels: tripLabels, time },
    );
    expect(csv.slice(1).split("\r\n")[2]).toBe(";;;1.5;;;;;;;;;");
  });

  it("стоянки: своя шапка и строки", () => {
    const csv = stopsCsv(
      [{ startTime: "2026-09-25T09:34:47Z", endTime: "2026-09-25T09:35:37Z", durationS: 50, lat: 52.53, lon: 13.405, address: null, engineHours: 0.1, spentFuelLiters: 0 }],
      { locale: "de", labels: { sheet: "Stopps", start: "Start", end: "Ende", durationMin: "Dauer (Min)", place: "Ort", lat: "Breite", lon: "Länge", engineHours: "Motorstunden", fuelL: "Kraftstoff (l)" }, time },
    );
    const lines = csv.slice(1).split("\r\n");
    expect(lines[1]).toBe("Start;Ende;Dauer (Min);Ort;Breite;Länge;Motorstunden;Kraftstoff (l)");
    expect(lines[2]).toBe("T(2026-09-25T09:34:47Z);T(2026-09-25T09:35:37Z);1;;52,53;13,405;0,1;0");
  });

  it("имя файла без пробелов и чужих знаков", () => {
    expect(historyFileName("trips", "B-KEP 1011", "7d", "2026-09-26")).toBe("kepgeo-trips-B-KEP-1011-7d-2026-09-26.csv");
    expect(historyFileName("stops", " /// ", "24h", "2026-09-26")).toBe("kepgeo-stops-vehicle-24h-2026-09-26.csv");
  });
});

// Аудит 27.09, M3: трек вписывался заново на каждом минутном обновлении.
describe("камера трека — один раз на загруженный трек", () => {
  const pts = [{ lat: 52.5, lon: 13.4 }, { lat: 52.6, lon: 13.5 }];

  it("новый трек — вписать; тот же массив после обновления страницы — не трогать", () => {
    expect(trackCameraMove(null, pts, true)).toBe("fit");
    expect(trackCameraMove(pts, pts, true)).toBeNull();
  });

  it("другой период — новый массив — вписать снова", () => {
    expect(trackCameraMove(pts, [...pts], true)).toBe("fit");
  });

  it("трека нет — к машине один раз, дальше машина едет без прыжков карты", () => {
    expect(trackCameraMove(null, null, true)).toBe("fly");
    expect(trackCameraMove("center", null, true)).toBeNull();
    expect(trackCameraMove(null, null, false)).toBeNull();
  });

  it("трек пришёл после подлёта к машине — вписать", () => {
    expect(trackCameraMove("center", pts, true)).toBe("fit");
  });
});


describe("свои даты периода (владелец 28.09)", () => {
  it("целые дни в поясе фирмы; прошлый период кончается полуночью следующего дня", () => {
    // 01–15.09 по Берлину (летнее время, UTC+2).
    expect(rangeBounds(customRange("2026-09-01", "2026-09-15"), new Date("2026-09-28T13:00:00Z"), TZ)).toEqual({
      since: "2026-08-31T22:00:00.000Z",
      until: "2026-09-15T22:00:00.000Z",
    });
  });

  it("период по сегодня кончается «сейчас», а не завтрашней полуночью", () => {
    const now = new Date("2026-09-28T13:16:00Z");
    expect(rangeBounds(customRange("2026-09-28", "2026-09-28"), now, TZ)).toEqual({
      since: "2026-09-27T22:00:00.000Z",
      until: now.toISOString(),
    });
  });

  it("трек — до 7 дней; неделя с переводом часов не длиннее 168 ч", () => {
    expect(trackAllowed(customRange("2026-09-01", "2026-09-07"))).toBe(true);
    expect(trackAllowed(customRange("2026-09-01", "2026-09-08"))).toBe(false);
    // 19–25.10: в неделе день 25 ч, начало зажато до «конец − 7×24 ч».
    const b = rangeBounds(customRange("2026-10-19", "2026-10-25"), new Date("2026-11-01T12:00:00Z"), TZ);
    expect(Date.parse(b.until) - Date.parse(b.since)).toBeLessThanOrEqual(7 * 86_400_000);
  });

  it("сервер принимает только осмысленные даты не длиннее 92 дней", () => {
    expect(isHistoryRange(customRange("2026-07-01", "2026-09-30"))).toBe(true); // 92 дня
    expect(isHistoryRange(customRange("2026-06-30", "2026-09-30"))).toBe(false);
    expect(isHistoryRange(customRange("2026-09-15", "2026-09-01"))).toBe(false);
    expect(isHistoryRange(customRange("2026-02-31", "2026-03-01"))).toBe(false);
    expect(isHistoryRange("d:2026-09-01")).toBe(false);
  });

  it("форма объясняет отказ словами", () => {
    expect(validateCustom("2026-09-01", "2026-09-15", "2026-09-28")).toEqual({ ok: true, range: "d:2026-09-01:2026-09-15" });
    expect(validateCustom("2026-09-20", "2026-09-29", "2026-09-28")).toEqual({ ok: false, code: "kgRepRangeBad" });
    expect(validateCustom("2026-09-15", "2026-09-01", "2026-09-28")).toEqual({ ok: false, code: "kgRepRangeBad" });
    expect(validateCustom("2026-01-01", "2026-09-28", "2026-09-28")).toEqual({ ok: false, code: "kgHistRangeTooLong" });
  });

  it("имя файла — с датами периода, без двоеточий", () => {
    expect(historyFileName("trips", "KW BL 21", customRange("2026-09-01", "2026-09-15"), "2026-09-28")).toBe(
      "kepgeo-trips-KW-BL-21-2026-09-01_2026-09-15-2026-09-28.csv",
    );
  });
});

describe("кнопки «Вчера · Сегодня · Этот месяц» (владелец 28.09)", () => {
  const now = new Date("2026-09-28T13:16:00Z"); // 15:16 по Берлину
  it("сегодня — с полуночи фирмы до сейчас", () => {
    expect(rangeBounds("today", now, TZ)).toEqual({ since: "2026-09-27T22:00:00.000Z", until: now.toISOString() });
  });
  it("вчера — целые сутки", () => {
    expect(rangeBounds("yesterday", now, TZ)).toEqual({ since: "2026-09-26T22:00:00.000Z", until: "2026-09-27T22:00:00.000Z" });
  });
  it("вчера по Берлину, когда в UTC ещё позавчера не кончилось", () => {
    // 00:30 по Берлину 29.09 = 22:30 UTC 28.09: «вчера» — это 28.09.
    expect(rangeBounds("yesterday", new Date("2026-09-28T22:30:00Z"), TZ).since).toBe("2026-09-27T22:00:00.000Z");
  });
  it("этот месяц — с первого числа; трека за месяц нет", () => {
    expect(rangeBounds("month", now, TZ)).toEqual({ since: "2026-08-31T22:00:00.000Z", until: now.toISOString() });
    expect(trackAllowed("month")).toBe(false);
    expect(trackAllowed("today")).toBe(true);
    expect(trackAllowed("yesterday")).toBe(true);
    expect(isHistoryRange("month")).toBe(true);
  });
});

// 11.10: «где машина была в 13:00» — поездки и стоянки одной лентой по времени.
describe("лента «По порядку»", () => {
  const trip = (startTime: string | null, endTime: string | null) =>
    ({ startTime, endTime, durationS: 600, distanceKm: 5, averageSpeedKmh: 30, maxSpeedKmh: 50, spentFuelLiters: 0.7, startAddress: "A", endAddress: "B", startLat: 52.5, startLon: 13.4, endLat: 52.6, endLon: 13.5 }) as never;
  const stop = (startTime: string | null, endTime: string | null, address: string | null = "Depot") =>
    ({ startTime, endTime, durationS: 1800, address, lat: 52.5, lon: 13.4, engineHours: null, spentFuelLiters: null }) as never;

  it("сливает поездки и стоянки по времени начала", () => {
    const rows = feedRows(
      [trip("2026-10-01T09:17:00Z", "2026-10-01T10:14:00Z"), trip("2026-10-01T07:24:00Z", "2026-10-01T08:47:00Z")],
      [stop("2026-10-01T08:47:00Z", "2026-10-01T09:17:00Z")],
    );
    expect(rows.map((r) => `${r.kind} ${r.start.slice(11, 16)}`)).toEqual(["trip 07:24", "stop 08:47", "trip 09:17"]);
    expect(rows[0].place).toBe("A → B");
    expect(rows[1].place).toBe("Depot");
    expect(rows[1].distanceKm).toBeNull();
  });
  it("строка без времени начала в ленту не идёт; ключи разные у одинакового времени", () => {
    const rows = feedRows([trip(null, null), trip("2026-10-01T07:00:00Z", null)], [stop("2026-10-01T07:00:00Z", null, null)]);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.key)).size).toBe(2);
    expect(rows.find((r) => r.kind === "stop")?.place).toBeNull();
  });
});

// Ревью стыков 11.10: листание по дням — основной путь, и день перевода часов (25 ч)
// не должен терять первый час из-за зажима «N×24 ч».
describe("день перевода часов целиком", () => {
  it("25.10.2026 в Берлине начинается с полуночи, а не с 01:00", () => {
    const now = new Date("2026-10-27T10:00:00Z");
    const b = rangeBounds("d:2026-10-25:2026-10-25", now, "Europe/Berlin");
    expect(b.since).toBe("2026-10-24T22:00:00.000Z");
    expect(b.until).toBe("2026-10-25T23:00:00.000Z");
  });
});
