import { describe, expect, it } from "vitest";
import { chunkKey, chunkRows, placeholderHeight } from "./chunks";

describe("chunkRows", () => {
  it("режет по размеру, последний кусок — остаток", () => {
    const rows = Array.from({ length: 45 }, (_, i) => i);
    const chunks = chunkRows(rows, 20);
    expect(chunks.map((c) => c.length)).toEqual([20, 20, 5]);
    expect(chunks.flat()).toEqual(rows);
  });

  it("пустой список — ни одного куска; ровно кратный — без пустого хвоста", () => {
    expect(chunkRows([], 20)).toEqual([]);
    expect(chunkRows(Array.from({ length: 40 }, (_, i) => i), 20)).toHaveLength(2);
  });

  it("меньше одного куска — один кусок", () => {
    expect(chunkRows(["a", "b"], 20)).toEqual([["a", "b"]]);
  });

  it("размер меньше 1 — ошибка, а не бесконечный цикл", () => {
    expect(() => chunkRows([1], 0)).toThrow();
  });
});

describe("placeholderHeight", () => {
  it("есть замер — берём его", () => {
    expect(placeholderHeight(931.5, 20, 44)).toBe(931.5);
  });

  it("замера нет — оценка по строкам", () => {
    expect(placeholderHeight(undefined, 20, 44)).toBe(880);
    expect(placeholderHeight(undefined, 3, 44)).toBe(132);
  });

  it("нулевой замер (таблица скрыта на телефоне) — не замер", () => {
    expect(placeholderHeight(0, 20, 44)).toBe(880);
    expect(placeholderHeight(Number.NaN, 20, 44)).toBe(880);
  });
});

describe("chunkKey", () => {
  it("первый сотрудник и длина", () => {
    expect(chunkKey("e1", 20)).toBe("e1:20");
    expect(chunkKey(undefined, 0)).toBe(":0");
  });
});
