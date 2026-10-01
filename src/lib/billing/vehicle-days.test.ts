import { describe, it, expect } from "vitest";
import { billMeasure, countedForDay, excludedDays, measuredDay, monthOf, daysInMonth, peakLiveVehicles, prevMonth } from "@/lib/billing/vehicle-days";
import type { VehicleDay, VehicleInterval } from "@/lib/billing/vehicle-days";

const day = (d: string, counted: number): VehicleDay => ({
  day: d,
  live_count: counted,
  recent_archived_count: 0,
  counted,
});

describe("countedForDay", () => {
  it("складывает живые и только что уехавшие в архив", () => {
    expect(countedForDay(38, 2)).toBe(40);
  });

  it("не уходит в минус на мусорных входных", () => {
    expect(countedForDay(-5, -3)).toBe(0);
  });
});

describe("billMeasure", () => {
  it("берёт максимум по дням: спрятать машины на три дня перед счётом бесполезно", () => {
    const days = [
      day("2026-09-01", 60),
      day("2026-09-02", 60),
      day("2026-09-27", 30), // спрятали
      day("2026-09-28", 30),
      day("2026-09-29", 30),
    ];
    const m = billMeasure(days, "2026-09", "2026-10-01");
    expect(m.counted).toBe(60);
    expect(m.peakDay).toBe("2026-09-01");
  });

  it("строка описывает вчерашний день: сегодняшняя дата в месяц ещё не вошла", () => {
    const m = billMeasure([day("2026-09-01", 10), day("2026-09-05", 12), day("2026-09-10", 99)], "2026-09", "2026-09-10");
    expect(m.measuredDays).toBe(2);
    // За вчера (09.09) строки ещё нет — ночной замер впереди, не пропуск.
    expect(m.elapsedDays).toBe(8);
    expect(m.counted).toBe(12);
  });

  it("ночью до замера «измерено 14 из 14», а не «14 из 15»", () => {
    const days = Array.from({ length: 14 }, (_, i) => day(`2026-09-${String(i + 1).padStart(2, "0")}`, 10));
    const m = billMeasure(days, "2026-09", "2026-09-16");
    expect([m.measuredDays, m.elapsedDays]).toEqual([14, 14]);
    const after = billMeasure([...days, day("2026-09-15", 10)], "2026-09", "2026-09-16");
    expect([after.measuredDays, after.elapsedDays]).toEqual([15, 15]);
  });

  it("фирма с 25-го: дни до её появления — не пропуск", () => {
    const days = [day("2026-10-25", 3), day("2026-10-26", 3), day("2026-10-27", 3)];
    const m = billMeasure(days, "2026-10", "2026-10-28", { since: "2026-10-25" });
    expect([m.measuredDays, m.elapsedDays]).toEqual([3, 3]);
  });

  it("дата появления фирмы позже месяца не обнуляет «прошло дней»", () => {
    const days = [day("2026-09-10", 30), day("2026-09-11", 30)];
    const m = billMeasure(days, "2026-09", "2026-10-02", { since: "2026-10-01" });
    expect([m.measuredDays, m.elapsedDays]).toEqual([2, 30]);
  });

  it("месяц окончания годового договора: в счёт только дни после оплаченных", () => {
    const days = [day("2026-09-03", 80), day("2026-09-07", 80), day("2026-09-08", 45), day("2026-09-20", 46)];
    const m = billMeasure(days, "2026-09", "2026-10-01", { paidThrough: "2026-09-07" });
    expect(m).toMatchObject({ counted: 46, billableDays: 2, peakDay: "2026-09-20" });
  });

  it("1-го числа текущий месяц ещё не измерен", () => {
    const m = billMeasure([day("2026-09-30", 40)], "2026-10", "2026-10-01");
    expect(m).toMatchObject({ counted: 0, measuredDays: 0, elapsedDays: 0, billableDays: 0, peakDay: null });
  });

  it("ничего не измерено — ноль и пустой день, а не выдуманное число", () => {
    const m = billMeasure([], "2026-09", "2026-09-10");
    expect(m.counted).toBe(0);
    expect(m.measuredDays).toBe(0);
    expect(m.peakDay).toBeNull();
  });

  it("не берёт дни чужого месяца", () => {
    const days = [day("2026-08-31", 99), day("2026-09-02", 12)];
    const m = billMeasure(days, "2026-09", "2026-09-10");
    expect(m.counted).toBe(12);
    expect(m.measuredDays).toBe(1);
  });

  it("для прошедшего месяца прошедшими считаются все его дни", () => {
    const m = billMeasure([day("2026-08-05", 7)], "2026-08", "2026-09-10");
    expect(m.elapsedDays).toBe(31);
  });

  it("день с нулём тоже измерен: у компании может не быть машин", () => {
    const m = billMeasure([day("2026-09-01", 0)], "2026-09", "2026-09-02");
    expect(m.counted).toBe(0);
    expect(m.billableDays).toBe(1);
    expect(m.peakDay).toBe("2026-09-01");
  });

  it("дни пробного периода и «только чтения» в счёт не идут", () => {
    const days = [{ ...day("2026-09-01", 80), billable: false }, day("2026-09-20", 45)];
    const m = billMeasure(days, "2026-09", "2026-10-01");
    expect(m).toMatchObject({ counted: 45, measuredDays: 2, billableDays: 1, peakDay: "2026-09-20" });
  });

  it("исключённый платформой день (ошибочный импорт) пик не задаёт", () => {
    const days = [day("2026-09-10", 120), day("2026-09-11", 60)];
    const m = billMeasure(days, "2026-09", "2026-10-01", new Map([["2026-09-10", "дубль импорта"]]));
    expect(m).toMatchObject({ counted: 60, billableDays: 1, excludedDays: 1 });
  });
});

describe("measuredDay / prevMonth", () => {
  it("замер подписывается вчерашней датой, и через границу месяца и года", () => {
    expect(measuredDay("2026-10-01")).toBe("2026-09-30");
    expect(measuredDay("2027-01-01")).toBe("2026-12-31");
    expect(measuredDay("2028-03-01")).toBe("2028-02-29");
  });
  it("прошлый месяц", () => {
    expect(prevMonth("2026-10")).toBe("2026-09");
    expect(prevMonth("2027-01")).toBe("2026-12");
  });
});

describe("excludedDays", () => {
  const ev = (d: string, action: "exclude" | "include", at: string) => ({ day: d, action, reason: action === "exclude" ? "дубль" : "", created_at: at });
  it("последнее событие дня решает", () => {
    const m = excludedDays([
      ev("2026-09-10", "exclude", "2026-09-12T10:00:00Z"),
      ev("2026-09-10", "include", "2026-09-12T11:00:00Z"),
      ev("2026-09-11", "include", "2026-09-12T09:00:00Z"),
      ev("2026-09-11", "exclude", "2026-09-12T12:00:00Z"),
    ]);
    expect([...m.keys()]).toEqual(["2026-09-11"]);
    expect(m.get("2026-09-11")).toBe("дубль");
  });
});

describe("monthOf / daysInMonth", () => {
  it("месяц из даты", () => {
    expect(monthOf("2026-09-14")).toBe("2026-09");
  });

  it("длина месяца, включая февраль високосного года", () => {
    expect(daysInMonth("2026-09")).toBe(30);
    expect(daysInMonth("2026-02")).toBe(28);
    expect(daysInMonth("2028-02")).toBe(29);
  });
});

describe("peakLiveVehicles — пик одновременно живых за сутки (QA 14.09, E7)", () => {
  // Замер 15.09 в 03:00 UTC, окно — предыдущие сутки.
  const END = new Date("2026-09-15T03:00:00.000Z");
  const START = new Date("2026-09-14T03:00:00.000Z");
  const OLD = "2026-01-01T00:00:00.000Z";
  const live = (created = OLD): VehicleInterval => ({ created_at: created, archived_at: null, is_archived: false });
  const archived = (at: string, created = OLD): VehicleInterval => ({ created_at: created, archived_at: at, is_archived: true });
  const fleet = (n: number) => Array.from({ length: n }, () => live());

  it("просто парк — пик равен живым", () => {
    expect(peakLiveVehicles(fleet(3), START, END)).toEqual({ live: 3, peak: 3 });
  });

  it("замена: утром сдали старую, вечером завели новую → N, а не N+1", () => {
    const v = [...fleet(2), archived("2026-09-14T08:00:00.000Z"), live("2026-09-14T18:00:00.000Z")];
    expect(peakLiveVehicles(v, START, END)).toEqual({ live: 3, peak: 3 });
  });

  it("сначала завели новую, потом сдали старую → N+1: они стояли в парке вместе", () => {
    const v = [...fleet(2), live("2026-09-14T08:00:00.000Z"), archived("2026-09-14T18:00:00.000Z")];
    expect(peakLiveVehicles(v, START, END)).toEqual({ live: 3, peak: 4 });
  });

  it("сдали и завели в одну секунду → N (интервал полуоткрытый)", () => {
    const at = "2026-09-14T12:00:00.000Z";
    expect(peakLiveVehicles([...fleet(2), archived(at), live(at)], START, END).peak).toBe(3);
  });

  it("обход часа прогона: архив в 02:50 перед замером в 03:00 — машина в счёте", () => {
    const v = [...fleet(2), archived("2026-09-15T02:50:00.000Z")];
    expect(peakLiveVehicles(v, START, END)).toEqual({ live: 2, peak: 3 });
  });

  it("возврат из архива стирает archived_at — вернувшаяся машина просто живая и в счёте", () => {
    // restoreVehicle: is_archived=false, archived_at=null.
    const restored: VehicleInterval = { created_at: OLD, archived_at: null, is_archived: false };
    expect(peakLiveVehicles([...fleet(2), restored], START, END)).toEqual({ live: 3, peak: 3 });
  });

  it("дубль: заведена и заархивирована внутри окна — не в счёте", () => {
    const v = [...fleet(3), archived("2026-09-14T10:05:00.000Z", "2026-09-14T10:00:00.000Z")];
    expect(peakLiveVehicles(v, START, END)).toEqual({ live: 3, peak: 3 });
  });

  it("ушла в архив до окна или без даты — не в парке", () => {
    const noDate: VehicleInterval = { created_at: OLD, archived_at: null, is_archived: true };
    const v = [...fleet(3), archived("2026-09-13T20:00:00.000Z"), noDate];
    expect(peakLiveVehicles(v, START, END).peak).toBe(3);
  });

  it("несколько замен в течение дня: пик — наибольшее перекрытие, а не сумма", () => {
    const v = [
      live(),
      archived("2026-09-14T09:00:00.000Z"), // A до 09:00
      archived("2026-09-14T20:00:00.000Z"), // B до 20:00
      live("2026-09-14T10:00:00.000Z"), // C с 10:00 (A уже нет)
      live("2026-09-14T21:00:00.000Z"), // D с 21:00 (B уже нет)
    ];
    // 03:00–09:00: live+A+B = 3; 10:00–20:00: live+B+C = 3; после 21:00: live+C+D = 3.
    expect(peakLiveVehicles(v, START, END)).toEqual({ live: 3, peak: 3 });
  });

  it("разложение для строки 142: counted = live + (peak − live)", () => {
    const { live: l, peak } = peakLiveVehicles([...fleet(2), live("2026-09-14T08:00:00.000Z"), archived("2026-09-14T18:00:00.000Z")], START, END);
    expect(countedForDay(l, peak - l)).toBe(peak);
  });
});
