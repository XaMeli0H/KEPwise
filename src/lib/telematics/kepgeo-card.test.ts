// Лист машины KEPgeo (183): смысл состояния реле, сроки ссылки, маршрут, ETA.
// Формулы состояния — из спека 26.09 («Смысл состояния реле в листе»): ручная
// блокировка и ночной график друг о друге не знают, и лист обязан сказать
// человеку, что случится утром.
import { describe, expect, it } from "vitest";
import {
  shareKeyTail,
  unblockVisible,
  canFuelText,
  canRows,
  cardOdometer,
  COMMAND_REPEAT_WARN_MS,
  doorsRow,
  etaParts,
  isRepeatTooSoon,
  isShareHours,
  refusalKey,
  refusalTone,
  relayOpensAt,
  relayState,
  routeLinks,
  SHARE_HOUR_OPTIONS,
  validCoord,
} from "./kepgeo-card";

describe("состояние реле — словами", () => {
  it("реле поднято и пометка графика есть — «по графику, утром откроет сам», с временем пометки", () => {
    expect(relayState({ relay: true, blockedByScheduleAt: "2026-09-25T20:00:00Z" })).toEqual({
      key: "kgRelayScheduled",
      blocked: true,
      since: "2026-09-25T20:00:00Z",
    });
  });

  it("реле поднято без пометки — «вручную, график утром не снимет»", () => {
    expect(relayState({ relay: true, blockedByScheduleAt: null })).toEqual({ key: "kgRelayManual", blocked: true, since: null });
  });

  it("реле опущено — не заблокирована, даже если пометка графика залипла", () => {
    // Пометка — мета расписания, а не состояние реле: залипает до первой поездки.
    expect(relayState({ relay: false, blockedByScheduleAt: "2026-09-25T20:00:00Z" })).toEqual({ key: "kgRelayOpen", blocked: false, since: null });
  });

  it("реле неизвестно — так и говорим, а не «не заблокирована»", () => {
    expect(relayState({ relay: null, blockedByScheduleAt: null })).toEqual({ key: "kgRelayUnknown", blocked: false, since: null });
  });
});

describe("ссылка клиенту", () => {
  it("сроки — ровно 30 мин / 1 ч / 4 ч / сутки, и только они", () => {
    expect(SHARE_HOUR_OPTIONS).toEqual([0.5, 1, 4, 24]);
    for (const h of SHARE_HOUR_OPTIONS) expect(isShareHours(h)).toBe(true);
    expect(isShareHours(2)).toBe(false);
    expect(isShareHours(168)).toBe(false);
    expect(isShareHours("24")).toBe(false);
  });
});

describe("повтор команды", () => {
  it("раньше минуты — предупреждение, позже — нет; первой команде предупреждать нечего", () => {
    const now = 1_000_000;
    expect(isRepeatTooSoon(null, now)).toBe(false);
    expect(isRepeatTooSoon(now - COMMAND_REPEAT_WARN_MS + 1, now)).toBe(true);
    expect(isRepeatTooSoon(now - COMMAND_REPEAT_WARN_MS, now)).toBe(false);
  });
});

describe("маршрут и ETA", () => {
  it("ссылки ведут к точке машины в Apple, Google и Waze", () => {
    const l = routeLinks(52.5079884, 13.4140662);
    expect(l.apple).toBe("https://maps.apple.com/?daddr=52.507988,13.414066");
    expect(l.google).toBe("https://www.google.com/maps/dir/?api=1&destination=52.507988%2C13.414066");
    expect(l.waze).toBe("https://waze.com/ul?ll=52.507988%2C13.414066&navigate=yes");
  });

  it("секунды пути → часы и минуты; меньше минуты — одна минута", () => {
    expect(etaParts(3900)).toEqual({ h: 1, m: 5 });
    expect(etaParts(740)).toEqual({ h: 0, m: 12 });
    expect(etaParts(10)).toEqual({ h: 0, m: 1 });
  });

  it("координаты из браузера — только числа в пределах Земли", () => {
    expect(validCoord(52.5, 13.4)).toBe(true);
    expect(validCoord(91, 13.4)).toBe(false);
    expect(validCoord(52.5, -181)).toBe(false);
    expect(validCoord("52.5", 13.4)).toBe(false);
    expect(validCoord(Number.NaN, 13.4)).toBe(false);
  });
});

describe("молчащий трекер — серая записка, не тревога (28.09)", () => {
  it("offline — info, остальные отказы — warn", () => {
    expect(refusalTone("offline")).toBe("info");
    expect(refusalTone("moving")).toBe("warn");
    expect(refusalTone("stale")).toBe("warn");
  });
});

describe("причина отказа → ключ словаря", () => {
  it("каждая причина Telematic названа своим словом, незнакомая — общим", () => {
    expect(refusalKey("offline")).toBe("kgRefuseOffline");
    expect(refusalKey("stale")).toBe("kgRefuseStale");
    expect(refusalKey("moving")).toBe("kgRefuseMoving");
    expect(refusalKey("ignition")).toBe("kgRefuseIgnition");
    expect(refusalKey("cooldown")).toBe("kgRefuseCooldown");
    expect(refusalKey("daily-limit")).toBe("kgRefuseDailyLimit");
    expect(refusalKey("something-new")).toBe("kgRefuseOther");
  });
});

describe("время открытия по графику (этап 4)", () => {
  // Правило Telematic (schedule.py): свободна только в рабочие часы рабочего
  // дня, нерабочий день заперт целиком — открывает начало ближайшей смены.
  const weekdays = { enabled: true, tz: "Europe/Berlin", workFrom: "06:00", workUntil: "20:00", workDays: [1, 2, 3, 4, 5] };
  // 2026-09-25 — пятница; летнее время Берлина = UTC+2.
  const at = (iso: string) => new Date(iso);

  it("ночью перед рабочим днём — сегодня/завтра по дню: утром того же дня — только время", () => {
    // Чт 03:00 Берлина — смена сегодня в 06:00.
    expect(relayOpensAt("kgRelayScheduled", weekdays, at("2026-09-24T01:00:00Z"))).toEqual({ time: "06:00", weekday: null });
    // Чт 21:00 — смена завтра, в пятницу.
    expect(relayOpensAt("kgRelayScheduled", weekdays, at("2026-09-24T19:00:00Z"))).toEqual({ time: "06:00", weekday: 5 });
  });

  it("пятница вечером → понедельник: выходные машина заперта весь день", () => {
    expect(relayOpensAt("kgRelayScheduled", weekdays, at("2026-09-25T19:00:00Z"))).toEqual({ time: "06:00", weekday: 1 });
    // Суббота днём — тоже понедельник, а не «в 06:00».
    expect(relayOpensAt("kgRelayScheduled", weekdays, at("2026-09-26T10:00:00Z"))).toEqual({ time: "06:00", weekday: 1 });
  });

  it("ночная смена через полночь: хвост после полуночи — рабочие часы вчерашнего дня", () => {
    const night = { enabled: true, tz: "Europe/Berlin", workFrom: "22:00", workUntil: "06:00", workDays: [1, 2, 3, 4, 5] };
    // Сб 03:00 — хвост пятничной смены: рабочие часы, график откроет в ближайшую минуту.
    expect(relayOpensAt("kgRelayScheduled", night, at("2026-09-26T01:00:00Z"))).toBeNull();
    // Сб 10:00 — следующая смена в понедельник 22:00.
    expect(relayOpensAt("kgRelayScheduled", night, at("2026-09-26T08:00:00Z"))).toEqual({ time: "22:00", weekday: 1 });
    // Пт 12:00 — смена сегодня в 22:00.
    expect(relayOpensAt("kgRelayScheduled", night, at("2026-09-25T10:00:00Z"))).toEqual({ time: "22:00", weekday: null });
  });

  it("день считается в поясе графика, а не по UTC", () => {
    // Пт 23:30 UTC = сб 01:30 в Берлине: по Берлину — выходной, по UTC был бы ещё пятничный вечер.
    expect(relayOpensAt("kgRelayScheduled", weekdays, at("2026-09-25T23:30:00Z"))).toEqual({ time: "06:00", weekday: 1 });
    // Тот же момент в Нью-Йорке — пт 19:30, смена ещё идёт (до 20:00): рабочие часы.
    expect(relayOpensAt("kgRelayScheduled", { ...weekdays, tz: "America/New_York" }, at("2026-09-25T23:30:00Z"))).toBeNull();
  });

  it("единственный рабочий день уже прошёл — через неделю, тот же день", () => {
    const monday = { ...weekdays, workDays: [1] };
    // Пн 2026-09-21 21:00 Берлина.
    expect(relayOpensAt("kgRelayScheduled", monday, at("2026-09-21T19:00:00Z"))).toEqual({ time: "06:00", weekday: 1 });
  });

  it("без графика, при выключенном или при ручной блокировке — времени нет", () => {
    const now = at("2026-09-24T01:00:00Z");
    expect(relayOpensAt("kgRelayScheduled", null, now)).toBeNull();
    expect(relayOpensAt("kgRelayScheduled", { ...weekdays, enabled: false }, now)).toBeNull();
    expect(relayOpensAt("kgRelayManual", weekdays, now)).toBeNull();
    expect(relayOpensAt("kgRelayOpen", weekdays, now)).toBeNull();
  });
});

// ─── Данные шины CAN (184) ───────────────────────────────────────────────

describe("cardOdometer", () => {
  it("шина сильнее плоского поля, источник — в подписи", () => {
    expect(cardOdometer({ odometerKm: 100, can: { odometerKm: 184517, odometerSource: "can" } })).toEqual({ km: 184517, labelKey: "kgRowOdometer" });
    expect(cardOdometer({ odometerKm: null, can: { odometerKm: 2841, odometerSource: "counted" } })).toEqual({ km: 2841, labelKey: "kgRowOdometerCounted" });
  });
  it("без шины — плоский (тоже щиток), без обоих — null", () => {
    expect(cardOdometer({ odometerKm: 187075, can: null })).toEqual({ km: 187075, labelKey: "kgRowOdometer" });
    expect(cardOdometer({ odometerKm: null, can: null })).toBeNull();
  });
});

describe("canFuelText", () => {
  const nf = new Intl.NumberFormat("de");
  const l = (v: string) => `${v} l`;
  it("литры целыми, как в приложении KEPgeo, и проценты", () => {
    expect(canFuelText({ fuelLiters: 30.4, fuelPercent: 41 }, nf, l)).toBe("30 l · 41 %");
    expect(canFuelText({ fuelLiters: 17.6 }, nf, l)).toBe("18 l");
    expect(canFuelText({ fuelPercent: 23 }, nf, l)).toBe("23 %");
    expect(canFuelText({ rpm: 800 }, nf, l)).toBeNull();
  });
});

describe("canRows", () => {
  it("главные — обороты и израсходованное; числа по языку", () => {
    const { main } = canRows({ rpm: 1450, fuelUsedLiters: 14232.04 }, "de");
    expect(main).toEqual([
      { labelKey: "kgCanRpm", value: { key: "kgCanRpmV", v: "1.450" } },
      { labelKey: "kgCanFuelUsed", value: { key: "kgCanLitersV", v: "14.232" } },
    ]);
    expect(canRows({ rpm: 1450 }, "ru").main[0].value).toEqual({ key: "kgCanRpmV", v: "1\u00a0450" });
  });
  it("остальное — под «Mehr», только с значениями; VIN копируется", () => {
    const { main, more } = canRows(
      { fuelRateLph: 12.4, engineHours: 100.5, coolantC: 89.2, engineLoadPct: 38, adbluePercent: 55, adblueLiters: 12.3, canSpeedKmh: 47, acceleratorPct: 21, doors: 0, securityFlags: "0x05", vin: "WMA03VUY4M9012676" },
      "de",
    );
    expect(main).toEqual([]);
    expect(more.map((r) => r.labelKey)).toEqual([
      "kgCanFuelRate", "kgCanEngineHours", "kgCanCoolant", "kgCanEngineLoad", "kgCanAdblue", "kgCanSpeed", "kgCanAccelerator", "kgCanDoors", "kgCanSecurity", "vin",
    ]);
    expect(more.find((r) => r.labelKey === "kgCanFuelRate")!.value).toEqual({ key: "kgCanRateV", v: "12,4" });
    expect(more.find((r) => r.labelKey === "kgCanCoolant")!.value).toEqual({ text: "89 °C" });
    expect(more.find((r) => r.labelKey === "kgCanAdblue")!.value).toEqual({ text: "12,3 l · 55 %" });
    expect(more.find((r) => r.labelKey === "vin")!.copy).toBe("WMA03VUY4M9012676");
    expect(canRows({}, "de")).toEqual({ main: [], more: [] });
  });
  it("зажигание выключено — без застывших оборотов, расхода, нагрузки, педали и скорости по шине", () => {
    const can = { rpm: 495, fuelUsedLiters: 29, fuelRateLph: 1.2, engineLoadPct: 20, canSpeedKmh: 0, acceleratorPct: 0, coolantC: 80 };
    const off = canRows(can, "ru", false);
    expect(off.main.map((r) => r.labelKey)).toEqual(["kgCanFuelUsed"]);
    expect(off.more.map((r) => r.labelKey)).toEqual(["kgCanCoolant"]);
    expect(canRows(can, "ru", true).main.map((r) => r.labelKey)).toEqual(["kgCanRpm", "kgCanFuelUsed"]);
    expect(canRows(can, "ru", null).main.map((r) => r.labelKey)).toEqual(["kgCanRpm", "kgCanFuelUsed"]);
  });
  it("двери: 0 — всё закрыто, иначе код маски", () => {
    expect(doorsRow(0).value).toEqual({ key: "kgCanDoorsClosed", v: "" });
    expect(doorsRow(5).value).toEqual({ key: "kgCanDoorsOpen", v: "5" });
  });
});

// Аудит 27.09, M1: при «нет данных» о реле «Блокировать» видна — «Разблокировать» тоже.
describe("видимость «Разблокировать»", () => {
  it("реле неизвестно — видна (обратный путь рядом с «Блокировать»)", () => {
    expect(unblockVisible(relayState({ relay: null, blockedByScheduleAt: null }), false)).toBe(true);
  });
  it("заблокирована — видна; известно «открыта» — нет; read_only — всегда", () => {
    expect(unblockVisible(relayState({ relay: true, blockedByScheduleAt: null }), false)).toBe(true);
    expect(unblockVisible(relayState({ relay: false, blockedByScheduleAt: null }), false)).toBe(false);
    expect(unblockVisible(relayState({ relay: false, blockedByScheduleAt: null }), true)).toBe(true);
  });
});

// Аудит 27.09: ключ ссылки клиенту — это доступ к машине без входа; в журнал
// команд (его читают все с просмотром KEPgeo) идёт только хвост.
describe("ключ ссылки клиенту в журнале", () => {
  it("только последние четыре знака", () => {
    expect(shareKeyTail("aB3dE5fG7hJ9")).toBe("…7hJ9");
    expect(shareKeyTail("abc")).toBe("…");
  });

  it("действия не пишут полный ключ в message", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(process.cwd(), "src/lib/actions/kepgeo.ts"), "utf8");
    expect(src).not.toMatch(/message:\s*`[^`]*\$\{share\.key\}/);
    expect(src).not.toMatch(/message:\s*key\b/);
    // С 30.09 ссылки клиенту из листа убраны (владелец) вместе с действиями:
    // выпуск ссылки не должен оставаться вызываемым в обход интерфейса.
    expect(src).not.toMatch(/createShare\(/);
    expect(src).not.toMatch(/export async function createVehicleShare/);
  });
});
