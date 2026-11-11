// Сторож ожидаемого пробега (§ 5.7 спека, решение 43).
//
// Ожидание — знаменатель обвинения: правило K срабатывает, когда факт ВЫШЕ
// ожидания. Значит завышенное ожидание прячет настоящий перепробег (никто не
// узнает), а заниженное рождает упрёк на пустом месте. Поэтому тест смотрит в
// обе стороны: что день без данных не считается вовсе и что праздник не
// добавляет к ожиданию круг, которого не было.
import { describe, expect, it } from "vitest";
import { expectedKm, type DriverDay } from "./expected-km";

const day = (over: Partial<DriverDay> & { day: string }): DriverDay => ({
  employeeId: "emp-1",
  tourKmNorm: 120,
  extraKm: 10,
  ...over,
});

/** Рабочие дни 2026-10-01..: чт, пт, пн, вт, ср (выходные в план не попадают). */
const WEEK = ["2026-10-01", "2026-10-02", "2026-10-05", "2026-10-06", "2026-10-07"];

describe("expectedKm", () => {
  it("день считается как норма тура плюс километры водителя вне тура", () => {
    const out = expectedKm([day({ day: "2026-10-01" })]);
    expect(out).not.toBeNull();
    expect(out?.km).toBe(130);
    expect(out?.days).toBe(1);
    expect(out?.skipped).toBe(0);
  });

  it("раскладка по водителям складывается в общий километраж", () => {
    const out = expectedKm([
      ...WEEK.slice(0, 3).map((d) => day({ day: d })),
      ...WEEK.slice(3).map((d) => day({ day: d, employeeId: "emp-2", extraKm: 30 })),
    ]);
    expect(out?.km).toBe(3 * 130 + 2 * 150);
    expect(out?.days).toBe(5);
    expect(out?.byDriver.reduce((s, b) => s + b.km, 0)).toBe(out?.km);
    expect(out?.byDriver.reduce((s, b) => s + b.days, 0)).toBe(5);
    // Порядок — по километрам вниз: первым тот, с кем и разговаривать.
    expect(out?.byDriver.map((b) => b.employeeId)).toEqual(["emp-1", "emp-2"]);
  });

  it("день без нормы тура не считается и уходит в skipped", () => {
    const out = expectedKm([
      day({ day: "2026-10-01" }),
      day({ day: "2026-10-02", tourKmNorm: null }),
      day({ day: "2026-10-05" }),
    ]);
    expect(out?.km).toBe(260);
    expect(out?.days).toBe(2);
    expect(out?.skipped).toBe(1);
  });

  it("день без extra_km водителя не считается: ноль и «не заполнено» — разные вещи (решение 49)", () => {
    const out = expectedKm([
      day({ day: "2026-10-01" }),
      day({ day: "2026-10-02", extraKm: null }),
      day({ day: "2026-10-05" }),
    ]);
    expect(out?.days).toBe(2);
    expect(out?.skipped).toBe(1);
  });

  it("extra_km = 0 — законное значение, день считается (решение 49)", () => {
    const out = expectedKm([day({ day: "2026-10-01", extraKm: 0 })]);
    expect(out?.km).toBe(120);
    expect(out?.skipped).toBe(0);
  });

  it("праздник внутри периода уменьшает ожидание, а не увеличивает", () => {
    // 3 октября — День немецкого единства. В эти дни развозки нет, а planDays
    // праздников не знает: без вычета ожидание выросло бы на целый круг — и
    // настоящий перепробег спрятался бы под ним.
    const days = [day({ day: "2026-10-01" }), day({ day: "2026-10-02" }), day({ day: "2026-10-05" })];
    const holidays = new Map([["2026-10-02", "germanUnity"]]);
    const plain = expectedKm(days);
    const withHoliday = expectedKm(days, holidays);
    expect(plain?.km).toBe(390);
    expect(withHoliday?.km).toBe(260);
    expect(withHoliday?.days).toBe(2);
    expect(withHoliday?.holidays).toBe(1);
    expect(withHoliday?.skipped).toBe(0);
  });

  it("пустая карта праздников — земля не задана, ни один день не вычитается", () => {
    const out = expectedKm(WEEK.map((d) => day({ day: d })), new Map());
    expect(out?.days).toBe(5);
    expect(out?.holidays).toBe(0);
  });

  it("день, который никто не вёл, в ожидание не добавляет и считается пропущенным", () => {
    const out = expectedKm([
      day({ day: "2026-10-01" }),
      day({ day: "2026-10-02", employeeId: null, tourKmNorm: null, extraKm: null }),
      day({ day: "2026-10-05" }),
    ]);
    expect(out?.km).toBe(260);
    expect(out?.skipped).toBe(1);
  });

  it("два тура одного водителя в день — нормы складываются, extra_km считается один раз", () => {
    const out = expectedKm([
      day({ day: "2026-10-01", tourKmNorm: 120 }),
      day({ day: "2026-10-01", tourKmNorm: 80 }),
    ]);
    expect(out?.km).toBe(210);
    expect(out?.days).toBe(1);
  });

  it("если день без нормы в паре с днём с нормой у того же водителя — день не считается целиком", () => {
    const out = expectedKm([
      day({ day: "2026-10-01", tourKmNorm: 120 }),
      day({ day: "2026-10-01", tourKmNorm: null }),
      day({ day: "2026-10-02" }),
      day({ day: "2026-10-05" }),
    ]);
    expect(out?.days).toBe(2);
    expect(out?.skipped).toBe(1);
  });

  it("считанных дней нет — null, а не ожидание в ноль километров", () => {
    // Ожидание «0 км» сделало бы находкой ЛЮБОЙ пробег: факт всегда больше нуля.
    expect(expectedKm([])).toBeNull();
    expect(expectedKm([day({ day: "2026-10-01", tourKmNorm: null })])).toBeNull();
  });

  it("дней без данных больше, чем с данными, — null: считать не из чего", () => {
    const out = expectedKm([
      day({ day: "2026-10-01" }),
      day({ day: "2026-10-02", tourKmNorm: null }),
      day({ day: "2026-10-05", tourKmNorm: null }),
    ]);
    expect(out).toBeNull();
  });

  it("поровну с данными и без — ожидание считается: молчим только при большинстве", () => {
    const out = expectedKm([
      day({ day: "2026-10-01" }),
      day({ day: "2026-10-02", extraKm: null }),
    ]);
    expect(out?.days).toBe(1);
    expect(out?.skipped).toBe(1);
  });

  it("дни по норме без тура: план равен норме, считаются отдельно", () => {
    const flex = (d: string): DriverDay => ({ day: d, employeeId: "emp-9", tourKmNorm: 200, extraKm: 0, flex: true });
    const out = expectedKm([...WEEK.slice(0, 3).map((d) => day({ day: d })), flex(WEEK[3]), flex(WEEK[4])]);
    expect(out?.km).toBe(3 * 130 + 2 * 200);
    expect(out?.days).toBe(5);
    expect(out?.flexDays).toBe(2);
    expect(out?.flexNorm).toBe(200);
    expect(out?.byDriver.map((b) => [b.employeeId, b.days, b.km])).toEqual([["emp-9", 2, 400], ["emp-1", 3, 390]]);
  });

  it("без дней по норме — flexDays 0 и flexNorm null", () => {
    const out = expectedKm([day({ day: WEEK[0] })]);
    expect(out?.flexDays).toBe(0);
    expect(out?.flexNorm).toBeNull();
  });

  it("день по норме в праздник не считается", () => {
    const out = expectedKm(
      [day({ day: "2026-10-01" }), { day: "2026-10-02", employeeId: "emp-9", tourKmNorm: 200, extraKm: 0, flex: true }],
      new Map([["2026-10-02", "Feiertag"]]),
    );
    expect(out?.km).toBe(130);
    expect(out?.flexDays).toBe(0);
    expect(out?.flexNorm).toBeNull();
    expect(out?.holidays).toBe(1);
  });
});
