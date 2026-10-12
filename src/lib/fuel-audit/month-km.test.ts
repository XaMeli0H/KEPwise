import { describe, expect, it } from "vitest";
import type { DriverDay } from "./expected-km";
import { monthBounds, monthKm, monthKmFinding, monthKmKey, monthKmPass, monthReadings, parseKmKey, type KmReading } from "./month-km";
import { halfKeyFor } from "./rules";

const MONTH = "2026-09";
/** Рабочие дни сентября 2026 (пн–пт) одним водителем: норма 100 + 20 вне тура. */
function plan(from: string, to: string, over: Partial<DriverDay> = {}): DriverDay[] {
  const out: DriverDay[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    const d = new Date(t);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    out.push({ day: d.toISOString().slice(0, 10), employeeId: "e1", tourKmNorm: 100, extraKm: 20, ...over });
  }
  return out;
}
const run = (readings: KmReading[], driverDays: DriverDay[], extra: { broken?: boolean; holidays?: Map<string, string> } = {}) =>
  monthKm({ vehicleId: "v1", month: MONTH, readings, driverDays, holidays: extra.holidays ?? new Map(), tolerancePercent: 15, broken: extra.broken });

describe("monthBounds", () => {
  it("февраль високосного года", () => expect(monthBounds("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" }));
});

describe("monthReadings — два показания вокруг месяца", () => {
  it("берёт последнее до 1-го числа и первое после последнего дня", () => {
    const r = monthReadings(
      [{ day: "2026-08-28", odometer: 900 }, { day: "2026-08-30", odometer: 1000 }, { day: "2026-09-15", odometer: 2000 }, { day: "2026-10-02", odometer: 3000 }, { day: "2026-10-05", odometer: 3300 }],
      MONTH,
    );
    expect(r).toEqual({ first: { day: "2026-08-30", odometer: 1000 }, last: { day: "2026-10-02", odometer: 3000 } });
  });
  it("нет показаний за границей — первое и последнее внутри месяца", () => {
    const r = monthReadings([{ day: "2026-09-03", odometer: 1000 }, { day: "2026-09-27", odometer: 3000 }], MONTH);
    expect(r).toEqual({ first: { day: "2026-09-03", odometer: 1000 }, last: { day: "2026-09-27", odometer: 3000 } });
  });
  it("показание дальше 7 дней от месяца не берётся: август и конец октября сентябрь не считают", () => {
    expect(monthReadings([{ day: "2026-08-05", odometer: 1000 }, { day: "2026-10-25", odometer: 9000 }], MONTH)).toBe("no_readings");
  });
  it("одно показание — нечем считать", () => {
    expect(monthReadings([{ day: "2026-09-10", odometer: 1000 }], MONTH)).toBe("no_readings");
  });
  it("между показаниями меньше 14 дней", () => {
    expect(monthReadings([{ day: "2026-09-10", odometer: 1000 }, { day: "2026-09-20", odometer: 2000 }], MONTH)).toBe("short_span");
  });
  it("показание меньше предыдущего — мусор в одометре; равное (машина стояла) — нет", () => {
    expect(monthReadings([{ day: "2026-09-01", odometer: 2000 }, { day: "2026-09-10", odometer: 1500 }, { day: "2026-09-30", odometer: 3000 }], MONTH)).toBe("bad_odometer");
    expect(monthReadings([{ day: "2026-09-01", odometer: 2000 }, { day: "2026-09-10", odometer: 2000 }, { day: "2026-09-30", odometer: 3000 }], MONTH)).not.toBe("bad_odometer");
  });
  it("пустое поле «0 км» показанием не считается", () => {
    expect(monthReadings([{ day: "2026-09-01", odometer: 0 }, { day: "2026-09-02", odometer: 1000 }, { day: "2026-09-30", odometer: 3000 }], MONTH))
      .toEqual({ first: { day: "2026-09-02", odometer: 1000 }, last: { day: "2026-09-30", odometer: 3000 } });
  });
});

describe("monthKm — исход по машине", () => {
  // 1–30 сентября 2026: 22 рабочих дня × 120 км = 2640; с допуском 15 % — 3036.
  const full = plan("2026-09-01", "2026-09-30");
  it("в норме", () => {
    const row = run([{ day: "2026-09-01", odometer: 10_000 }, { day: "2026-09-30", odometer: 13_000 }], full);
    expect(row).toMatchObject({ outcome: "within", km: 3000, fromDay: "2026-09-01", toDay: "2026-09-30" });
  });
  it("выше нормы с допуском", () => {
    const row = run([{ day: "2026-09-01", odometer: 10_000 }, { day: "2026-09-30", odometer: 13_100 }], full);
    expect(row).toMatchObject({ outcome: "over", km: 3100 });
    if (row.outcome !== "silent") expect(row.limit).toBeCloseTo(3036, 5);
  });
  it("ровно по границе — не находка", () => {
    expect(run([{ day: "2026-09-01", odometer: 10_000 }, { day: "2026-09-30", odometer: 13_036 }], full).outcome).toBe("within");
  });
  it("норма берётся за ТОТ ЖЕ отрезок, что и факт: показания 3-го и 24-го — дни плана только между ними", () => {
    const row = run([{ day: "2026-09-03", odometer: 10_000 }, { day: "2026-09-24", odometer: 12_000 }], full);
    // 3–24 сентября: 16 рабочих дней × 120 = 1920; 2000 км — в пределах допуска.
    expect(row).toMatchObject({ outcome: "within", km: 2000 });
    if (row.outcome !== "silent") expect(row.expected.km).toBe(1920);
  });
  it("праздник из нормы вычитается", () => {
    const row = run([{ day: "2026-09-01", odometer: 10_000 }, { day: "2026-09-30", odometer: 12_000 }], full, { holidays: new Map([["2026-09-10", "x"]]) });
    if (row.outcome === "silent") throw new Error("silent");
    expect(row.expected.km).toBe(2520);
  });
  it("день без нормы тура на отрезке — молчим: факт его включает, норма нет", () => {
    const days = [...plan("2026-09-01", "2026-09-29"), ...plan("2026-09-30", "2026-09-30", { tourKmNorm: null })];
    expect(run([{ day: "2026-09-01", odometer: 10_000 }, { day: "2026-09-30", odometer: 19_000 }], days)).toEqual({ vehicleId: "v1", outcome: "silent", reason: "norm_gaps" });
  });
  it("норм нет ни на один день — тоже norm_gaps, а не «плана нет»", () => {
    expect(run([{ day: "2026-09-01", odometer: 10_000 }, { day: "2026-09-30", odometer: 19_000 }], plan("2026-09-01", "2026-09-30", { extraKm: null })))
      .toMatchObject({ outcome: "silent", reason: "norm_gaps" });
  });
  it("машина по плану не ездила", () => {
    expect(run([{ day: "2026-09-01", odometer: 10_000 }, { day: "2026-09-30", odometer: 19_000 }], [])).toMatchObject({ outcome: "silent", reason: "no_plan" });
  });
  it("находка P по машине — молчим, даже если показания растут", () => {
    expect(run([{ day: "2026-09-01", odometer: 10_000 }, { day: "2026-09-30", odometer: 99_000 }], full, { broken: true }))
      .toMatchObject({ outcome: "silent", reason: "bad_odometer" });
  });
});

describe("находка и ключи", () => {
  it("период находки — месяц, ключ кончается месяцем, в details — даты показаний", () => {
    const row = run([{ day: "2026-09-01", odometer: 10_000 }, { day: "2026-09-30", odometer: 13_300 }], plan("2026-09-01", "2026-09-30"));
    if (row.outcome === "silent") throw new Error("silent");
    const f = monthKmFinding(row, MONTH, 15);
    expect(f).toMatchObject({ rule: "K", severity: "soft", subjectKind: "vehicle_period", vehicleId: "v1", periodFrom: "2026-09-01", periodTo: "2026-09-30", dedupeKey: "K:veh:v1:2026-09" });
    expect(f.details).toMatchObject({ km: 3300, expectedKm: 2640, percent: 25, limit: 3036, days: 22, skipped: 0, drivers: 1, byDriver: "e1:22:2640", fromDay: "2026-09-01", toDay: "2026-09-30", fromKm: 10_000, toKm: 13_300 });
  });
  it("parseKmKey читает и месячный ключ, и прежний половинный", () => {
    expect(monthKmKey("abc", "2026-09")).toBe("K:veh:abc:2026-09");
    expect(parseKmKey("K:veh:abc:2026-09")).toEqual({ vehicleId: "abc", month: "2026-09" });
    expect(parseKmKey("K:veh:abc:2026-09-H2")).toEqual({ vehicleId: "abc", month: "2026-09" });
    expect(parseKmKey("P:veh:abc:2026-09-H2")).toBeNull();
  });
});

describe("monthKmPass — проход по месяцам окна", () => {
  const days = plan("2026-09-01", "2026-09-30");
  const over: KmReading[] = [{ day: "2026-09-01", odometer: 10_000 }, { day: "2026-09-30", odometer: 14_000 }];
  const within: KmReading[] = [{ day: "2026-09-01", odometer: 10_000 }, { day: "2026-09-30", odometer: 12_000 }];
  const base = {
    months: [MONTH],
    computedHalves: new Set(["2026-09-H2"]),
    produced: [],
    stored: [],
    vehicleIds: ["over", "ok", "mute"],
    readings: { over, ok: within, mute: [] },
    driverDays: { over: days, ok: days, mute: days },
    holidaysOf: () => new Map<string, string>(),
    tolerancePercent: 15,
    halfOf: halfKeyFor,
  };

  it("находка — только «выше нормы»; ответ дан и по машине в норме, по молчащей — нет", () => {
    const r = monthKmPass(base);
    expect(r.findings.map((f) => f.dedupeKey)).toEqual(["K:veh:over:2026-09"]);
    expect([...r.answered].sort()).toEqual(["2026-09|ok", "2026-09|over"]);
    expect(r.rows.get(MONTH)?.find((x) => x.vehicleId === "mute")).toEqual({ vehicleId: "mute", outcome: "silent", reason: "no_readings" });
  });

  it("опора пропала — только при «нет показаний» и «короткий отрезок»", () => {
    const short: KmReading[] = [{ day: "2026-09-10", odometer: 1 }, { day: "2026-09-15", odometer: 2 }];
    const r = monthKmPass({
      ...base,
      vehicleIds: ["mute", "short", "gaps", "idle"],
      readings: { mute: [], short, gaps: over, idle: over },
      driverDays: { mute: days, short: days, gaps: plan("2026-09-01", "2026-09-30", { extraKm: null }), idle: [] },
    });
    expect([...r.unsupported].sort()).toEqual(["2026-09|mute", "2026-09|short"]);
    expect(r.answered.size).toBe(0);
  });

  it("P этого прогона (любой половины месяца) заглушает машину", () => {
    const r = monthKmPass({ ...base, produced: [{ rule: "P", vehicleId: "over", periodFrom: "2026-09-16" }] });
    expect(r.findings).toEqual([]);
    expect([...r.answered]).toEqual(["2026-09|ok"]);
  });

  it("сохранённая P половины ВНЕ прогона заглушает; из половины прогона и ушедшая — нет", () => {
    const stored = (over: Partial<{ dedupe_key: string; period_from: string; resolved_gone: boolean }>) =>
      [{ dedupe_key: "P:veh:over:2026-09-H1", period_from: "2026-09-01", resolved_gone: false, ...over }];
    expect(monthKmPass({ ...base, stored: stored({}) }).findings).toEqual([]);
    // H2 в прогоне: её P прогон пересчитал сам и не выдал — сохранённой строке не верим.
    expect(monthKmPass({ ...base, stored: stored({ dedupe_key: "P:veh:over:2026-09-H2", period_from: "2026-09-16" }) }).findings).toHaveLength(1);
    expect(monthKmPass({ ...base, stored: stored({ resolved_gone: true }) }).findings).toHaveLength(1);
    // P другого месяца и находка другого правила — не в счёт.
    expect(monthKmPass({ ...base, stored: stored({ dedupe_key: "P:veh:over:2026-08-H2", period_from: "2026-08-16" }) }).findings).toHaveLength(1);
    expect(monthKmPass({ ...base, stored: stored({ dedupe_key: "N:veh:over:2026-09-H1" }) }).findings).toHaveLength(1);
  });

  it("месяцев нет — пусто", () => {
    const r = monthKmPass({ ...base, months: [] });
    expect(r.findings).toEqual([]);
    expect(r.answered.size).toBe(0);
  });
});
