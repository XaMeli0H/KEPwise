import { describe, expect, it } from "vitest";
import { MICRO, fmtDe, microToDbNumber, mulMicro, parseDe, toCents } from "./money";

describe("parseDe", () => {
  it("немецкая запись: запятая — дробь, точка — разряды", () => {
    expect(parseDe("48,05")).toBe(48_050_000n);
    expect(parseDe("1,9134")).toBe(1_913_400n);
    expect(parseDe("11.119,84")).toBe(11_119_840_000n);
    expect(parseDe("1.102,6")).toBe(1_102_600_000n);
    expect(parseDe("5.800,76")).toBe(5_800_760_000n);
  });

  it("целое без дроби и с разрядами", () => {
    expect(parseDe("19")).toBe(19_000_000n);
    expect(parseDe("1.234")).toBe(1_234_000_000n);
  });

  it("мусор — null, а не ноль: ноль в деньгах читается как «бесплатно»", () => {
    expect(parseDe("")).toBeNull();
    expect(parseDe("Liter")).toBeNull();
    expect(parseDe("1,2,3")).toBeNull();
    expect(parseDe("48.05.2026")).toBeNull();
  });
});

describe("toCents", () => {
  it("округляет к ближайшему центу, половину — вверх", () => {
    expect(toCents(112_494_976n)).toBe(112_490_000n);
    expect(toCents(112_495_000n)).toBe(112_500_000n);
    expect(toCents(91_938_870n)).toBe(91_940_000n);
  });

  it("отрицательные суммы: половина от нуля, симметрично (Storno, Gutschrift)", () => {
    // Отрицательные: корректирующие счета, вычеты; одноцентовая проверка плаусибильности
    // должна признать |сумма| целиком, а rounding половины — одинаково для обоих знаков.
    expect(toCents(-6_000n)).toBe(-10_000n);
    expect(toCents(-112_494_976n)).toBe(-112_490_000n);
    expect(toCents(-112_495_000n)).toBe(-112_500_000n);
  });
});

describe("mulMicro", () => {
  it("произведение двух величин остаётся в том же масштабе", () => {
    // 48,05 л × 1,9134 = 91,938870
    expect(mulMicro(48_050_000n, 1_913_400n)).toBe(91_938_870n);
  });

  it("цепочка литры × цена × 1,19 даёт брутто счёта", () => {
    const net = mulMicro(48_050_000n, 1_913_400n);
    expect(toCents(mulMicro(net, MICRO + 190_000n))).toBe(109_410_000n);
  });
});

describe("fmtDe", () => {
  it("печатает по-немецки, с запятой", () => {
    expect(fmtDe(11_119_840_000n)).toBe("11119,84");
    expect(fmtDe(1_913_400n, 4)).toBe("1,9134");
  });

  it("отрицательные: корректирующие счета (Storno)", () => {
    expect(fmtDe(-5_000_000n)).toBe("-5,00");
    expect(fmtDe(-1_913_400n, 4)).toBe("-1,9134");
  });
});

describe("microToDbNumber", () => {
  it("строкой, чтобы numeric в Postgres не прошёл через double", () => {
    expect(microToDbNumber(112_500_000n, 2)).toBe("112.50");
    expect(microToDbNumber(1_913_400n, 4)).toBe("1.9134");
  });

  it("отрицательные: корректирующие счета без смещения знака", () => {
    expect(microToDbNumber(-112_500_000n, 2)).toBe("-112.50");
    expect(microToDbNumber(-50_000n, 2)).toBe("-0.05");
  });
});
