// Этап 4 KEPgeo: лента событий и ночной график — чистая логика.
import { describe, expect, it } from "vitest";
import {
  isEventsRange,
  daysLabel,
  eventDetail,
  eventIcon,
  eventLabelKey,
  groupByDay,
  isOvernight,
  needsZoneNames,
  normalizeBounds,
  parseEvents,
  parseZoneNames,
  parseScheduleResponse,
  rangeBounds,
  validateSchedule,
  weekdayLabels,
} from "./kepgeo-events";

describe("разбор ленты событий", () => {
  it("знакомые типы Traccar — ключами словаря, незнакомый — сырым", () => {
    expect(eventLabelKey("deviceOnline")).toBe("kgEvOnline");
    expect(eventLabelKey("geofenceExit")).toBe("kgEvZoneExit");
    expect(eventLabelKey("ignitionOff")).toBe("kgEvIgnitionOff");
    expect(eventLabelKey("alarm")).toBe("kgEvAlarm");
    expect(eventLabelKey("driverChanged")).toBeNull();
    expect(eventIcon("alarm")).toBe("siren");
    expect(eventIcon("somethingNew")).toBe("bell");
  });

  it("строки без типа, времени или машины отбрасываются, порядок — новые первыми", () => {
    const { events, clamped } = parseEvents({
      events: [
        { id: 1, vehicleId: "veh_1", type: "deviceMoving", eventTime: "2026-09-25T08:00:00Z", attributes: {} },
        { id: 2, vehicleId: "veh_1", type: "deviceStopped", eventTime: "2026-09-25T09:30:00Z" },
        { id: 3, vehicleId: "veh_1", type: "ignitionOn", eventTime: "not a date" },
        { id: 4, type: "ignitionOn", eventTime: "2026-09-25T10:00:00Z" },
        null,
      ],
    });
    expect(events.map((e) => e.id)).toEqual(["2", "1"]);
    expect(events[0].attributes).toEqual({});
    expect(clamped).toBeNull();
  });

  it("время Traccar с микросекундами и «+00:00» — чистый ISO (Safari такое не разбирает)", () => {
    const { events } = parseEvents({
      events: [{ id: 7, vehicleId: "veh_1", type: "deviceOnline", eventTime: "2026-09-25T09:34:47.766123+00:00" }],
    });
    expect(events).toHaveLength(1);
    expect(events[0].eventTime).toBe("2026-09-25T09:34:47.766Z");
  });

  it("зажим по назначению трекера читается, мусор — нет", () => {
    expect(parseEvents({ events: [], clamped: { veh_3: "2026-09-20T00:00:00Z", veh_4: 5 } }).clamped).toEqual({ veh_3: "2026-09-20T00:00:00.000Z" });
    expect(parseEvents(null).events).toEqual([]);
  });

  it("подробность: превышение в км/ч из узлов, тревога и ответ команды сырыми", () => {
    expect(eventDetail({ type: "deviceOverspeed", attributes: { speed: 54, speedLimit: 43.2 } })).toBe("100 km/h (> 80)");
    expect(eventDetail({ type: "deviceOverspeed", attributes: {} })).toBeNull();
    expect(eventDetail({ type: "alarm", attributes: { alarm: "powerCut" } })).toBe("powerCut");
    expect(eventDetail({ type: "commandResult", attributes: { result: "OK" } })).toBe("OK");
    expect(eventDetail({ type: "deviceOnline", attributes: { alarm: "x" } })).toBeNull();
  });

  it("группирует по дню фирмы: 23:30 UTC в Берлине — уже следующий день", () => {
    const { events } = parseEvents({
      events: [
        { id: 1, vehicleId: "veh_1", type: "deviceOnline", eventTime: "2026-09-25T23:30:00Z" },
        { id: 2, vehicleId: "veh_1", type: "deviceOffline", eventTime: "2026-09-25T10:00:00Z" },
        { id: 3, vehicleId: "veh_1", type: "deviceMoving", eventTime: "2026-09-24T10:00:00Z" },
      ],
    });
    const days = groupByDay(events, "Europe/Berlin");
    expect(days.map((d) => d.day)).toEqual(["2026-09-26", "2026-09-25", "2026-09-24"]);
    expect(days[0].events.map((e) => e.id)).toEqual(["1"]);
  });
});

describe("период ленты", () => {
  const now = new Date("2026-09-26T12:00:00Z");

  it("чипы: сутки — скользящие, 7 дней — целыми днями по поясу фирмы, как у истории", () => {
    expect(rangeBounds("24h", now, "Europe/Berlin")).toEqual({ since: "2026-09-25T12:00:00.000Z", until: "2026-09-26T12:00:00.000Z" });
    // Сегодня 26.09 по Берлину → с полуночи 20.09 (UTC+2), а не «минус 168 часов».
    expect(rangeBounds("7d", now, "Europe/Berlin")).toEqual({ since: "2026-09-19T22:00:00.000Z", until: "2026-09-26T12:00:00.000Z" });
    // Тот же момент в Нью-Йорке — полночь 20.09 там.
    expect(rangeBounds("7d", now, "America/New_York").since).toBe("2026-09-20T04:00:00.000Z");
  });

  it("произвольный период: мусор → сутки, будущее → сейчас, длиннее 31 дня — зажим", () => {
    expect(normalizeBounds("x", undefined, now)).toEqual({ since: "2026-09-25T12:00:00.000Z", until: "2026-09-26T12:00:00.000Z", clipped: false });
    expect(normalizeBounds("2026-09-20T00:00:00Z", "2030-01-01T00:00:00Z", now).until).toBe("2026-09-26T12:00:00.000Z");
    const long = normalizeBounds("2026-01-01T00:00:00Z", "2026-09-26T00:00:00Z", now);
    expect(long.clipped).toBe(true);
    expect(long.since).toBe("2026-08-26T00:00:00.000Z");
    // since после until — тоже сутки от until.
    expect(normalizeBounds("2026-09-26T13:00:00Z", "2026-09-26T12:00:00Z", now).since).toBe("2026-09-25T12:00:00.000Z");
  });
});

describe("ночной график", () => {
  it("принимает HH:MM и дни 1..7, ночь через полночь — норма", () => {
    expect(validateSchedule({ workFrom: "06:00", workUntil: "20:00", workDays: [5, 1, 2, 3, 4] })).toEqual({
      ok: true,
      value: { workFrom: "06:00", workUntil: "20:00", workDays: [1, 2, 3, 4, 5] },
    });
    expect(validateSchedule({ workFrom: "22:00", workUntil: "06:00", workDays: [1] }).ok).toBe(true);
    expect(isOvernight({ workFrom: "22:00", workUntil: "06:00" })).toBe(true);
    expect(isOvernight({ workFrom: "06:00", workUntil: "20:00" })).toBe(false);
  });

  it("отклоняет кривое время, пустые или чужие дни, совпадающие границы", () => {
    expect(validateSchedule({ workFrom: "6:00", workUntil: "20:00", workDays: [1] })).toEqual({ ok: false, error: "time" });
    expect(validateSchedule({ workFrom: "24:00", workUntil: "20:00", workDays: [1] })).toEqual({ ok: false, error: "time" });
    expect(validateSchedule({ workFrom: "06:00", workUntil: "20:00", workDays: [] })).toEqual({ ok: false, error: "days" });
    expect(validateSchedule({ workFrom: "06:00", workUntil: "20:00", workDays: [0, 8] })).toEqual({ ok: false, error: "days" });
    expect(validateSchedule({ workFrom: "06:00", workUntil: "20:00", workDays: [1, 1] })).toEqual({ ok: false, error: "days" });
    expect(validateSchedule({ workFrom: "06:00", workUntil: "06:00", workDays: [1] })).toEqual({ ok: false, error: "same" });
    expect(validateSchedule(null).ok).toBe(false);
  });

  it("ответ провайдера: график и здоровье планировщика; негодный график — нет графика", () => {
    expect(parseScheduleResponse({ schedule: { enabled: true, tz: "Europe/Berlin", workFrom: "06:00", workUntil: "20:00", workDays: [1, 2, 3, 4, 5] }, running: true })).toEqual({
      schedule: { enabled: true, tz: "Europe/Berlin", workFrom: "06:00", workUntil: "20:00", workDays: [1, 2, 3, 4, 5] },
      running: true,
    });
    expect(parseScheduleResponse({ schedule: null, running: false })).toEqual({ schedule: null, running: false });
    expect(parseScheduleResponse({ schedule: { workFrom: "x" }, running: true }).schedule).toBeNull();
    expect(parseScheduleResponse(null)).toEqual({ schedule: null, running: true });
  });

  it("дни недели через Intl, диапазоны подряд — тире", () => {
    const de = weekdayLabels("de");
    expect(de[1].startsWith("Mo")).toBe(true);
    expect(de[7].startsWith("So")).toBe(true);
    expect(daysLabel([1, 2, 3, 4, 5], de)).toBe(`${de[1]}–${de[5]}`);
    expect(daysLabel([1, 3, 5], de)).toBe(`${de[1]}, ${de[3]}, ${de[5]}`);
    expect(daysLabel([5, 1, 2, 3, 7], de)).toBe(`${de[1]}–${de[3]}, ${de[5]}, ${de[7]}`);
    expect(daysLabel([6, 7], de)).toBe(`${de[6]}, ${de[7]}`);
    const ru = weekdayLabels("ru");
    expect(ru[1].toLowerCase()).toContain("пн");
  });
});

describe("въезд и выезд из зоны — с именем зоны (28.09)", () => {
  const names = parseZoneNames({ zones: [{ id: 7, name: " Депо " }, { id: "8", name: "Мойка" }, { id: 9 }, { name: "без id" }, null] });

  it("имена зон берутся по id, строка или число — всё равно", () => {
    expect(names).toEqual({ "7": "Депо", "8": "Мойка" });
    expect(parseZoneNames(null)).toEqual({});
    expect(parseZoneNames([{ id: 1, name: "X" }])).toEqual({ "1": "X" });
  });

  it("подробность въезда/выезда — имя зоны; удалённая зона — без подробности", () => {
    expect(eventDetail({ type: "geofenceEnter", attributes: {}, zoneId: 7 }, names)).toBe("Депо");
    expect(eventDetail({ type: "geofenceExit", attributes: {}, zoneId: 8 }, names)).toBe("Мойка");
    expect(eventDetail({ type: "geofenceExit", attributes: {}, zoneId: 99 }, names)).toBeNull();
    expect(eventDetail({ type: "geofenceEnter", attributes: {}, zoneId: null }, names)).toBeNull();
    expect(eventDetail({ type: "geofenceEnter", attributes: {} })).toBeNull();
  });

  it("список зон спрашиваем, только если в ленте есть въезд или выезд", () => {
    expect(needsZoneNames([{ type: "deviceOnline", zoneId: null }])).toBe(false);
    expect(needsZoneNames([{ type: "geofenceEnter", zoneId: null }])).toBe(false);
    expect(needsZoneNames([{ type: "deviceOnline", zoneId: null }, { type: "geofenceExit", zoneId: 3 }])).toBe(true);
  });

  it("разбор ленты сохраняет zoneId события", () => {
    const { events } = parseEvents({
      events: [{ id: 1, vehicleId: "veh_1", type: "geofenceEnter", eventTime: "2026-09-28T08:00:00Z", zoneId: 7 }],
    });
    expect(events[0].zoneId).toBe(7);
    expect(eventDetail(events[0], names)).toBe("Депо");
  });
});


describe("период событий — те же кнопки, что у истории (владелец 28.09)", () => {
  it("вчера, сегодня, этот месяц и свои даты до 31 дня; старые 24h/7d понятны", () => {
    for (const r of ["yesterday", "today", "month", "24h", "7d", "d:2026-09-01:2026-09-30"]) expect(isEventsRange(r)).toBe(true);
    expect(isEventsRange("d:2026-08-01:2026-09-30")).toBe(false); // 61 день — больше предела событий
    expect(isEventsRange("1y")).toBe(false);
  });
});
