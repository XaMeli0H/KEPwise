import { describe, expect, it } from "vitest";
import { MAX_KM_NORM, parseKmNorm } from "./norm-input";

describe("parseKmNorm — число нормы из поля", () => {
  it("пусто — пропуск, а не ноль", () => {
    for (const v of [null, undefined, "", "   "]) expect(parseKmNorm(v)).toBe("skip");
  });
  it("целые 1..2000, разряды пробелом и точкой", () => {
    expect(parseKmNorm(200)).toBe(200);
    expect(parseKmNorm("200")).toBe(200);
    expect(parseKmNorm("1 240")).toBe(1240);
    expect(parseKmNorm("1.240")).toBe(1240);
    expect(parseKmNorm(MAX_KM_NORM)).toBe(2000);
    expect(parseKmNorm("1")).toBe(1);
  });
  it("неразрывный и узкий неразрывный пробел разрядов тоже убираются", () => {
    // Код-пойнты записаны escape-ами: потерянный символ в регулярке уронит тест.
    expect(parseKmNorm("1 200")).toBe(1200);
    expect(parseKmNorm("1 200")).toBe(1200);
  });
  it("ноль, сверх потолка, дробь, минус и буквы — ошибка", () => {
    for (const v of [0, "0", 2001, "2001", 12.5, "12,5", "200,5", "abc", "-5", {}]) {
      expect(parseKmNorm(v)).toBeNull();
    }
  });
});
