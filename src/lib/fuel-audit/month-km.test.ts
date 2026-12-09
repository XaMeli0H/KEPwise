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
  it("машина стояла на краю (акт возврата и акт выдачи с тем же пробегом) — отрезок с последнего равного показания (09.12)", () => {
    // KW BL 76: 29.10 вернули 127 731, ремонт, 04.11 выдали 127 731 — дни 29.10–03.11 без километров.
    const nov = [
      { day: "2026-10-29", odometer: 127_731 }, { day: "2026-11-04", odometer: 127_731 },
      { day: "2026-11-20", odometer: 130_000 }, { day: "2026-12-01", odometer: 132_000 }, { day: "2026-12-03", odometer: 132_000 },
    ];
    expect(monthReadings(nov, "2026-11")).toEqual({ first: { day: "2026-11-04", odometer: 127_731 }, last: { day: "2026-12-01", odometer: 132_000 } });
    // После обрезки меньше 14 дней — прежние края, без «short_span» на ровном месте.
    const tight = [{ day: "2026-09-01", odometer: 1000 }, { day: "2026-09-25", odometer: 1000 }, { day: "2026-09-30", odometer: 1500 }];
    expect(monthReadings(tight, MONTH)).toEqual({ first: { day: "2026-09-01", odometer: 1000 }, last: { day: "2026-09-30", odometer: 1500 } });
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

describe("monthKm — какими словами сказать о разнице (11.11)", () => {
  // Рабочие дни сентября 2026 (пн–пт) — 22; день плана — 120 км, допуск 15 %.
  const workdays = plan("2026-09-01", "2026-09-30").map((d) => d.day);
  const full = plan("2026-09-01", "2026-09-30");
  // План только на 1–10 сентября: 8 рабочих дней × 120 = 960 км, ещё 14 рабочих дней без плана.
  const part = plan("2026-09-01", "2026-09-10");
  const rowOf = (toKm: number, days: DriverDay[], extra: { workdays?: string[] | null; holidays?: Map<string, string>; dashDays?: string[] } = {}) =>
    monthKm({
      vehicleId: "v1", month: MONTH, driverDays: days, holidays: extra.holidays ?? new Map(), tolerancePercent: 15,
      readings: [{ day: "2026-09-01", odometer: 10_000, source: "handover" }, { day: "2026-09-30", odometer: 10_000 + toKm, source: "manual" }],
      workdays: extra.workdays === null ? undefined : (extra.workdays ?? workdays),
      ...(extra.dashDays ? { dashDays: extra.dashDays } : {}),
    });
  const kind = (toKm: number, days: DriverDay[], extra: { workdays?: string[] | null; holidays?: Map<string, string>; dashDays?: string[] } = {}) => {
    const row = monthKm({
      vehicleId: "v1", month: MONTH, driverDays: days, holidays: extra.holidays ?? new Map(), tolerancePercent: 15,
      readings: [{ day: "2026-09-01", odometer: 10_000, source: "handover" }, { day: "2026-09-30", odometer: 10_000 + toKm, source: "manual" }],
      workdays: extra.workdays === null ? undefined : (extra.workdays ?? workdays),
      ...(extra.dashDays ? { dashDays: extra.dashDays } : {}),
    });
    if (row.outcome === "silent") throw new Error(`silent: ${row.reason}`);
    return row;
  };

  it("план на все рабочие дни, факт выше — перепробег", () => {
    expect(kind(3100, full)).toMatchObject({ outcome: "over", kind: "over", workdays: 22 });
  });
  it("план на 8 дней из 22, разница объясняется днями без плана — «план неполный», а не обвинение", () => {
    // Щедрый план: 120 × 22 = 2640, с допуском 3036 — 2400 км в него укладываются.
    expect(kind(2400, part)).toMatchObject({ outcome: "over", kind: "plan_gaps", workdays: 22 });
  });
  it("план неполный, но факт выше и щедрого плана — перепробег остаётся перепробегом", () => {
    expect(kind(3500, part).kind).toBe("over");
  });
  it("факт вдвое выше плана — вопрос к показаниям; граница — ровно ×2 от щедрого плана", () => {
    expect(kind(5280, full).kind).toBe("readings");
    expect(kind(5279, full).kind).toBe("over");
    // Неполный план сомнение в показаниях не отменяет: 6000 ≥ 2 × 2640.
    expect(kind(6000, part).kind).toBe("readings");
  });
  it("праздник рабочим днём без плана не считается", () => {
    const row = kind(3000, full, { holidays: new Map([["2026-09-10", "x"]]) });
    // 21 день плана и 21 рабочий день: непокрытых нет, 3000 > 2520 × 1,15 — перепробег.
    expect(row).toMatchObject({ kind: "over", workdays: 21 });
  });
  it("календарь не подан — дней без плана «нет»: «план неполный» не выдаётся никогда", () => {
    // 1500 км при плане 960: с календарём это были бы дни без плана, без него — перепробег.
    expect(kind(1500, part, { workdays: null })).toMatchObject({ outcome: "over", kind: "over", workdays: null });
    expect(kind(1500, part).kind).toBe("plan_gaps");
  });
  it("дней плана больше, чем рабочих дней календаря (тур на доске другой локации) — рабочих дней не меньше дней плана", () => {
    // Календарь машины короче плана на два дня: непокрытых дней нет, счёт «из них с планом» не превышает целого.
    const row = kind(3100, full, { workdays: workdays.slice(2) });
    expect(row).toMatchObject({ kind: "over", workdays: 22 });
  });
  it("машина в ремонте — дни без плана названы отдельно, счёт рабочих дней и вид находки прежние (№641)", () => {
    const args = {
      vehicleId: "v1", month: MONTH, driverDays: part, holidays: new Map<string, string>(), tolerancePercent: 15, workdays,
      readings: [{ day: "2026-09-01", odometer: 10_000, source: "handover" }, { day: "2026-09-30", odometer: 12_400, source: "manual" }],
    };
    const before = monthKm(args);
    // 11.09 — пятница, 14.09 — понедельник; 05.09 — суббота (не рабочий) и 02.09 — день плана: в ремонт не попадают.
    const row = monthKm({ ...args, offRoadDays: ["2026-09-02", "2026-09-05", "2026-09-11", "2026-09-14"] });
    if (row.outcome === "silent" || before.outcome === "silent") throw new Error("silent");
    expect(row.repairDays).toEqual(["2026-09-11", "2026-09-14"]);
    expect(row.gapDays).not.toContain("2026-09-11");
    expect(row.gapDays).toHaveLength(before.gapDays.length - 2);
    expect(row).toMatchObject({ kind: before.kind, outcome: before.outcome, workdays: before.workdays });
    expect(before.repairDays).toEqual([]);
    expect(monthKmFinding(row, MONTH, 15).details).toMatchObject({ repairDays: "2026-09-11,2026-09-14" });
  });
  it("выходные отрезка — по неделе локации и праздникам; день с планом выходным не бывает (10.12)", () => {
    // Сентябрь 2026: 1.09 — вторник; субботы 5, 12, 19, 26; воскресенья 6, 13, 20, 27.
    const sundays = ["2026-09-06", "2026-09-13", "2026-09-20", "2026-09-27"];
    const saturdays = ["2026-09-05", "2026-09-12", "2026-09-19", "2026-09-26"];
    const plain = kind(3100, full);
    expect(plain.offDays).toEqual([...saturdays, ...sundays].sort());
    // Рабочая суббота у локации: выходные — только воскресенья.
    expect(kind(3100, full, { workdays: [...workdays, ...saturdays].sort() }).offDays).toEqual(sundays);
    // Праздник — тоже выходной.
    expect(kind(3000, full, { holidays: new Map([["2026-09-10", "x"]]) }).offDays).toContain("2026-09-10");
    // Вышел в субботу по плану — это рабочий день, не выходной.
    const sat = [...full, { day: "2026-09-12", employeeId: "e1", tourKmNorm: 100, extraKm: 20 }];
    expect(kind(3100, sat).offDays).not.toContain("2026-09-12");
    expect(monthKmFinding(plain, MONTH, 15).details).toMatchObject({ offDays: [...saturdays, ...sundays].sort().join(",") });
  });
  it("водитель в отпуске или на больничном без замены — день как выходной, не «план неполный» (№649)", () => {
    const args = {
      vehicleId: "v1", month: MONTH, driverDays: part, holidays: new Map<string, string>(), tolerancePercent: 15, workdays,
      readings: [{ day: "2026-09-01", odometer: 10_000, source: "handover" }, { day: "2026-09-30", odometer: 12_400, source: "manual" }],
    };
    const before = monthKm(args);
    if (before.outcome === "silent") throw new Error("silent");
    // Все рабочие дни без плана — отпуск водителя; 02.09 — день плана, отпуском не станет.
    const row = monthKm({ ...args, absentDays: [...before.gapDays, "2026-09-02"] });
    if (row.outcome === "silent") throw new Error("silent");
    expect(row.gapDays).toEqual([]);
    expect(row.offDays).toEqual(expect.arrayContaining(before.gapDays));
    expect(row.offDays).not.toContain("2026-09-02");
    // Рабочих дней столько, сколько дней плана; 2400 км при плане 960 — уже не «план неполный».
    expect(row.workdays).toBe(row.expected.days);
    expect(before.kind).toBe("plan_gaps");
    expect(row.kind).not.toBe("plan_gaps");
  });
  // Дни «—» курьера (нормы FLEX у локации нет): рабочие дни 11–30 сентября (№462, №464).
  const dash = workdays.filter((d) => d > "2026-09-10");
  it("нормы нет, есть дни «—»: перепробега и «план неполный» нет", () => {
    expect(rowOf(2400, part, { dashDays: dash })).toEqual({ vehicleId: "v1", outcome: "silent", reason: "no_flex_norm" });
    expect(rowOf(3500, part, { dashDays: dash })).toEqual({ vehicleId: "v1", outcome: "silent", reason: "no_flex_norm" });
  });
  it("нормы нет, факт вдвое выше щедрого плана — проверь показания (№465)", () => {
    expect(kind(6000, part, { dashDays: dash })).toMatchObject({ outcome: "over", kind: "readings" });
  });
  it("дни «—» вне отрезка показаний не влияют", () => {
    expect(kind(3100, full, { dashDays: ["2026-10-05"] })).toMatchObject({ outcome: "over", kind: "over" });
  });
  it("дни «—» в праздник не считаются", () => {
    expect(kind(3100, full, { holidays: new Map(), dashDays: [] }).kind).toBe("over");
    expect(kind(2400, part, { holidays: new Map(dash.map((d) => [d, "x"])), dashDays: dash }).kind).not.toBe("plan_gaps");
  });
  it("дни «—» при неподанном календаре — как раньше, только перепробег", () => {
    expect(kind(1500, part, { workdays: null, dashDays: dash })).toMatchObject({ outcome: "over", kind: "over" });
  });
  it("отпуск без подмены (дней «—» нет) — «план неполный», как сейчас (№464)", () => {
    expect(kind(2400, part, { dashDays: [] }).kind).toBe("plan_gaps");
  });
  it("в норме вид не важен: находки нет", () => {
    expect(kind(900, part).outcome).toBe("within");
  });
  it("находка несёт источники показаний, рабочие дни и вид; ключ и важность у всех видов одни", () => {
    const gaps = monthKmFinding(kind(2400, part), MONTH, 15);
    expect(gaps).toMatchObject({ rule: "K", severity: "soft", dedupeKey: "K:veh:v1:2026-09" });
    expect(gaps.details).toMatchObject({ reason: "plan_gaps", fromSource: "handover", toSource: "manual", workdays: 22, days: 8, km: 2400, expectedKm: 960 });
    const readings = monthKmFinding(kind(6000, full), MONTH, 15);
    expect(readings).toMatchObject({ severity: "soft", dedupeKey: "K:veh:v1:2026-09" });
    expect(readings.details.reason).toBe("readings");
    // У обычного перепробега `reason` нет вовсе: название правила читается по умолчанию.
    expect("reason" in monthKmFinding(kind(3100, full), MONTH, 15).details).toBe(false);
  });
  it("без календаря и источников в находке нет лишних полей", () => {
    const row = run([{ day: "2026-09-01", odometer: 10_000 }, { day: "2026-09-30", odometer: 13_300 }], full);
    if (row.outcome === "silent") throw new Error("silent");
    const d = monthKmFinding(row, MONTH, 15).details;
    expect("workdays" in d || "fromSource" in d || "toSource" in d || "reason" in d).toBe(false);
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

  it("календарь локации доходит до расчёта: машина с планом на часть дней — «план неполный»", () => {
    const r = monthKmPass({
      ...base,
      vehicleIds: ["part"],
      readings: { part: [{ day: "2026-09-01", odometer: 10_000 }, { day: "2026-09-30", odometer: 12_400 }] },
      driverDays: { part: plan("2026-09-01", "2026-09-10") },
      workdaysOf: () => days.map((d) => d.day),
    });
    expect(r.findings.map((f) => f.details.reason)).toEqual(["plan_gaps"]);
    expect([...r.answered]).toEqual(["2026-09|part"]);
  });

  it("нормы FLEX нет, дни «—»: находки нет, прежняя находка месяца гаснет (unsupported)", () => {
    const r = monthKmPass({
      ...base,
      vehicleIds: ["part"],
      readings: { part: [{ day: "2026-09-01", odometer: 10_000 }, { day: "2026-09-30", odometer: 12_400 }] },
      driverDays: { part: plan("2026-09-01", "2026-09-10") },
      workdaysOf: () => days.map((d) => d.day),
      dashDaysOf: () => days.map((d) => d.day).filter((d) => d > "2026-09-10"),
    });
    expect(r.findings).toEqual([]);
    expect([...r.unsupported]).toEqual(["2026-09|part"]);
    expect([...r.answered]).toEqual([]);
  });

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

describe("monthKmFinding — дни по норме без тура (286)", () => {
  it("находка несёт число дней по норме и саму норму", () => {
    // Сентябрь 2026: 11 рабочих дней 1–15 (тур 100 + 20) и 11 дней 16–30 по норме 200.
    // План 11 × 120 + 11 × 200 = 3520; допуск 15 % — 4048; факт 4500 — выше.
    const days = [...plan("2026-09-01", "2026-09-15"), ...plan("2026-09-16", "2026-09-30", { employeeId: "e9", tourKmNorm: 200, extraKm: 0, flex: true })];
    const row = run([{ day: "2026-09-01", odometer: 10_000 }, { day: "2026-09-30", odometer: 14_500 }], days);
    if (row.outcome === "silent") throw new Error(`silent: ${row.reason}`);
    expect(row.outcome).toBe("over");
    const d = monthKmFinding(row, MONTH, 15).details;
    expect(d.expectedKm).toBe(3520);
    expect(d.days).toBe(22);
    expect(d.flexDays).toBe(11);
    expect(d.flexNorm).toBe(200);
    expect(d.byDriver).toBe("e9:11:2200;e1:11:1320");
  });

  it("без дней по норме полей нет вовсе", () => {
    const row = run([{ day: "2026-09-01", odometer: 10_000 }, { day: "2026-09-30", odometer: 13_500 }], plan("2026-09-01", "2026-09-30"));
    if (row.outcome === "silent") throw new Error(`silent: ${row.reason}`);
    const d = monthKmFinding(row, MONTH, 15).details;
    expect("flexDays" in d).toBe(false);
    expect("flexNorm" in d).toBe(false);
  });
});
