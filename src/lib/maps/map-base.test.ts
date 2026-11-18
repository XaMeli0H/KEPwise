// Подложка карты KEPgeo «карта / спутник»: привычка человека на устройстве.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMapBases, readMapBase, writeMapBase } from "./map-base";

beforeEach(() => {
  localStorage.clear();
  clearMapBases();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("map-base", () => {
  it("по умолчанию — обычная карта", () => {
    expect(readMapBase("u1")).toBe("map");
  });

  it("выбор помнится по человеку: сосед по общему компьютеру чужой спутник не получает", () => {
    writeMapBase("u1", "satellite");
    expect(readMapBase("u1")).toBe("satellite");
    expect(readMapBase("u2")).toBe("map");
  });

  it("возврат к карте убирает ключ — на устройстве не остаётся следа", () => {
    writeMapBase("u1", "satellite");
    expect(localStorage.length).toBe(1);
    writeMapBase("u1", "map");
    expect(localStorage.length).toBe(0);
    expect(readMapBase("u1")).toBe("map");
  });

  it("мусор в хранилище читается как обычная карта", () => {
    // Память модуля пуста после beforeEach — значение читается из хранилища.
    localStorage.setItem("kw-kepgeo-base:u1", "moon");
    expect(readMapBase("u1")).toBe("map");
  });

  it("выход из аккаунта стирает выбор всех людей и не трогает чужие ключи", () => {
    writeMapBase("u1", "satellite");
    writeMapBase("u2", "satellite");
    localStorage.setItem("kw-other", "1");
    clearMapBases();
    expect(readMapBase("u1")).toBe("map");
    expect(readMapBase("u2")).toBe("map");
    expect(localStorage.getItem("kw-other")).toBe("1");
  });

  it("хранилище закрыто — выбор держится в памяти до перезагрузки, ничего не падает", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(() => writeMapBase("u1", "satellite")).not.toThrow();
    expect(readMapBase("u1")).toBe("satellite");
    expect(readMapBase("u3")).toBe("map");
  });
});
