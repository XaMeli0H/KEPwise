import { describe, expect, it } from "vitest";
import { ACT_ODOMETER_JUMP_WARN_KM, actCorrectionRefusal, actOdometerWarning } from "./odometer-rules";

describe("actOdometerWarning — предупреждение у поля пробега в акте", () => {
  it("лишняя цифра (KW BL 421, 05.10): 1 111 395 при 111 155 — скачок", () => {
    expect(actOdometerWarning(1_111_395, 111_155)).toBe("jump");
  });
  it("обычная неделя езды — без вопроса, граница включительно", () => {
    expect(actOdometerWarning(111_155 + 800, 111_155)).toBeNull();
    expect(actOdometerWarning(111_155 + ACT_ODOMETER_JUMP_WARN_KM, 111_155)).toBeNull();
    expect(actOdometerWarning(111_155 + ACT_ODOMETER_JUMP_WARN_KM + 1, 111_155)).toBe("jump");
  });
  it("тот же пробег — без вопроса; меньше — «ниже текущего»", () => {
    expect(actOdometerWarning(111_155, 111_155)).toBeNull();
    expect(actOdometerWarning(111_154, 111_155)).toBe("below");
  });
  it("машина без пробега (новая, импорт без числа) — сравнивать не с чем, молчим", () => {
    expect(actOdometerWarning(250_000, 0)).toBeNull();
    expect(actOdometerWarning(250_000, null)).toBeNull();
  });
  it("пустое поле или ноль — это другая ошибка (odoZeroReading), не предупреждение", () => {
    expect(actOdometerWarning(0, 100_000)).toBeNull();
    expect(actOdometerWarning(Number.NaN, 100_000)).toBeNull();
  });
});

describe("actCorrectionRefusal — верное число при исправлении пробега акта", () => {
  it("ниже числа в акте — ради этого исправление и есть", () => {
    expect(actCorrectionRefusal(111_395, 1_111_395)).toBeNull();
  });
  it("то же число, что в акте, — исправлять нечего", () => {
    expect(actCorrectionRefusal(1_111_395, 1_111_395)).toBe("odoActSameValue");
  });
  it("мусор и потолок — как у любого показания", () => {
    expect(actCorrectionRefusal(0, 1_111_395)).toBe("odoBadReading");
    expect(actCorrectionRefusal(123_456_789, 1_111_395)).toBe("odoBadReading");
  });
});
