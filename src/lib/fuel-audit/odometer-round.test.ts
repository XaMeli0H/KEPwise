import { describe, expect, it } from "vitest";
import {
  aliveInMonth,
  canVoidSource,
  defaultRoundMonth,
  monthBounds,
  parseReading,
  readingChip,
  resolveRoundMonth,
  shiftMonth,
  type ChipLimits,
} from "./odometer-round";

/** Пороги по умолчанию (audit-settings): коридор 5–35, длинный интервал от 7 суток и 200 км. */
const LIMITS: ChipLimits = { plausibleMin: 5, plausibleMax: 35, pMinDays: 7, pMinKm: 200 };

describe("месяц обхода по умолчанию", () => {
  it("до 5-го числа включительно — предыдущий месяц", () => {
    expect(defaultRoundMonth("2026-09-01")).toBe("2026-08");
    expect(defaultRoundMonth("2026-09-05")).toBe("2026-08");
  });

  it("с 6-го — текущий", () => {
    expect(defaultRoundMonth("2026-09-06")).toBe("2026-09");
    expect(defaultRoundMonth("2026-09-30")).toBe("2026-09");
  });

  it("в начале января отдаёт декабрь прошлого года", () => {
    expect(defaultRoundMonth("2026-01-03")).toBe("2025-12");
  });
});

describe("месяц из адреса", () => {
  it("принимает свой формат", () => {
    expect(resolveRoundMonth("2026-07", "2026-09-20")).toBe("2026-07");
  });

  it("мусор и чужой формат заменяет умолчанием", () => {
    expect(resolveRoundMonth("2026-13", "2026-09-20")).toBe("2026-09");
    expect(resolveRoundMonth("вчера", "2026-09-20")).toBe("2026-09");
    expect(resolveRoundMonth(undefined, "2026-09-02")).toBe("2026-08");
  });

  it("будущий месяц не открывается: действие его всё равно отвергнет", () => {
    expect(resolveRoundMonth("2026-10", "2026-09-20")).toBe("2026-09");
    expect(resolveRoundMonth("2027-01", "2026-09-20")).toBe("2026-09");
  });

  it("текущий месяц будущим не считается", () => {
    expect(resolveRoundMonth("2026-09", "2026-09-20")).toBe("2026-09");
  });
});

describe("соседний месяц и границы", () => {
  it("переносит год в обе стороны", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });

  it("последний день считает по календарю, включая февраль високосного года", () => {
    expect(monthBounds("2026-02")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(monthBounds("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthBounds("2026-09")).toEqual({ from: "2026-09-01", to: "2026-09-30" });
  });
});

describe("архивная машина в обходе (решение 39)", () => {
  it("живая машина видна в любом месяце", () => {
    expect(aliveInMonth({ isArchived: false, archivedOn: null }, "2026-01")).toBe(true);
  });

  it("видна в месяце, когда ещё работала", () => {
    expect(aliveInMonth({ isArchived: true, archivedOn: "2026-09-20" }, "2026-09")).toBe(true);
    expect(aliveInMonth({ isArchived: true, archivedOn: "2026-09-01" }, "2026-09")).toBe(true);
  });

  it("не видна в месяцах после вывода из парка", () => {
    expect(aliveInMonth({ isArchived: true, archivedOn: "2026-08-31" }, "2026-09")).toBe(false);
  });

  it("без даты вывода показывается: спрятать — значит молча отнять километры", () => {
    expect(aliveInMonth({ isArchived: true, archivedOn: null }, "2026-09")).toBe(true);
  });
});

describe("разбор показания", () => {
  it("пустое поле — пропуск, а не ноль", () => {
    expect(parseReading("")).toBe("empty");
    expect(parseReading("   ")).toBe("empty");
  });

  it("разряды пробелами и точками понимает", () => {
    expect(parseReading("123 456")).toBe(123456);
    expect(parseReading("123.456")).toBe(123456);
    expect(parseReading("123 456")).toBe(123456);
  });

  it("не число — отказ", () => {
    expect(parseReading("12a")).toBeNull();
    expect(parseReading("-5")).toBeNull();
    expect(parseReading("12,5")).toBeNull();
  });
});

describe("чип у поля ввода", () => {
  const base = { odometer: 100_000, recordedAt: "2026-08-31T21:59:00Z", days: 30 };

  it("пустое поле — «пусто», без причины", () => {
    expect(readingChip("", base, 500, LIMITS)).toEqual({ status: "empty" });
  });

  it("мусор в поле — «проверь» тем же кодом, каким откажет действие", () => {
    expect(readingChip("12a", base, null, LIMITS)).toEqual({
      status: "check",
      reasonKey: "odoBadReading",
    });
  });

  it("ноль — «проверь»: пустое поле, а не показание", () => {
    // Тот же отказ даёт и действие (169: таблица живой нулевой точки не принимает),
    // поэтому человек узнаёт о нём до нажатия «Сохранить обход».
    expect(readingChip("0", base, null, LIMITS)).toEqual({
      status: "check",
      reasonKey: "odoZeroReading",
    });
    expect(readingChip("0", null, null, LIMITS).reasonKey).toBe("odoZeroReading");
  });

  it("первое показание машины принимается без сравнения", () => {
    expect(readingChip("100000", null, null, LIMITS)).toEqual({ status: "ok" });
  });

  it("показание не растёт — «проверь»", () => {
    expect(readingChip("99000", base, null, LIMITS).reasonKey).toBe("odoCheckNotGrowing");
    expect(readingChip("100000", base, null, LIMITS).reasonKey).toBe("odoCheckNotGrowing");
  });

  it("расход внутри коридора — «ок», и километры видно", () => {
    // 3000 км, 240 л = 8 л/100 км.
    const chip = readingChip("103000", base, 240, LIMITS);
    expect(chip.status).toBe("ok");
    expect(chip.km).toBe(3000);
    expect(chip.consumption).toBeCloseTo(8, 5);
  });

  it("расход вне коридора на длинном интервале — «проверь» с числом", () => {
    // 1000 км, 600 л = 60 л/100 км — столько фургон не ест, это мусор в данных.
    const chip = readingChip("101000", base, 600, LIMITS);
    expect(chip.status).toBe("check");
    expect(chip.reasonKey).toBe("odoCheckConsumption");
    expect(chip.consumption).toBeCloseTo(60, 5);
  });

  it("короткий интервал не судим: телематика сделала бы из него шум", () => {
    // 50 км за 2 суток и 30 л — формально 60 л/100 км, но интервал ниже порогов P.
    const short = { odometer: 100_000, recordedAt: "2026-09-28T21:59:00Z", days: 2 };
    expect(readingChip("100050", short, 30, LIMITS).status).toBe("ok");
  });

  it("без заправок расход не считается — одних километров достаточно для «ок»", () => {
    const chip = readingChip("103000", base, null, LIMITS);
    expect(chip.status).toBe("ok");
    expect(chip.consumption).toBeUndefined();
  });
});

describe("что можно аннулировать (решение 31)", () => {
  it("своё — можно", () => {
    expect(canVoidSource("monthly_round")).toBe(true);
    expect(canVoidSource("manual")).toBe(true);
  });

  it("акт передачи и телематику — нельзя", () => {
    expect(canVoidSource("handover")).toBe(false);
    expect(canVoidSource("telematics")).toBe(false);
  });
});
