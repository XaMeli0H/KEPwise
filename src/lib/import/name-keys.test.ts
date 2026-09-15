import { describe, expect, it } from "vitest";
import { findByName, nameRefKeys } from "./name-keys";

describe("nameRefKeys", () => {
  it("даёт имя как есть и в обратном порядке, без регистра, пробелов и запятых", () => {
    expect(nameRefKeys("Agnieszka Nowak")).toEqual(["AGNIESZKANOWAK", "NOWAKAGNIESZKA"]);
    expect(nameRefKeys("NOWAK,  Agnieszka")).toContain("AGNIESZKANOWAK");
  });

  it("три слова: фамилия впереди и фамилия сзади", () => {
    const keys = nameRefKeys("Ivan Petrovich Sidorov");
    expect(keys).toContain("SIDOROVIVANPETROVICH");
    expect(keys).toContain("PETROVICHSIDOROVIVAN");
  });

  it("пусто — ключей нет; одно слово — один ключ", () => {
    expect(nameRefKeys("")).toEqual([]);
    expect(nameRefKeys(null)).toEqual([]);
    expect(nameRefKeys("Cher")).toEqual(["CHER"]);
  });
});

describe("findByName", () => {
  const map = new Map([["AGNIESZKANOWAK", "id-1"], ["IMP01", "id-2"]]);
  it("находит по обратному порядку слов и по коду", () => {
    expect(findByName(map, "Nowak Agnieszka")).toBe("id-1");
    expect(findByName(map, "imp01")).toBe("id-2");
    expect(findByName(map, "Someone Else")).toBeUndefined();
  });
});
