import { describe, expect, it } from "vitest";
import { joinTourNumbers, splitTourNumbers } from "./tour-list";

/**
 * У водителя туров бывает несколько, а колонка «Тур» в файле одна (M3, 27.09):
 * выгрузка раньше отдавала один тур, и возврат файла терял остальные.
 */
describe("туры одной ячейкой", () => {
  it("делит через запятую, точку с запятой и перенос строки", () => {
    expect(splitTourNumbers("6402, 6403;6404\n6405")).toEqual(["6402", "6403", "6404", "6405"]);
  });

  it("один тур — как раньше", () => {
    expect(splitTourNumbers(" 6402 ")).toEqual(["6402"]);
  });

  it("пусто — пустой список, а не тур с пустым номером", () => {
    expect(splitTourNumbers(undefined)).toEqual([]);
    expect(splitTourNumbers(" , ;")).toEqual([]);
  });

  it("повтор номера (с разницей в регистре и пробелах) — один тур", () => {
    expect(splitTourNumbers("T 12, t12, 6402")).toEqual(["T 12", "6402"]);
  });

  it("выгрузка → разбор возвращает те же туры", () => {
    const cell = joinTourNumbers(["6403", "6402", "10"]);
    expect(cell).toBe("10, 6402, 6403");
    expect(splitTourNumbers(cell)).toEqual(["10", "6402", "6403"]);
  });

  it("без туров ячейка пустая", () => {
    expect(joinTourNumbers([])).toBeUndefined();
  });
});
