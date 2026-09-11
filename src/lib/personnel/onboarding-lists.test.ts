import { describe, expect, it } from "vitest";
import { onboardingLists } from "./onboarding-lists";

const item = (key: string, roles: string[] = []) => ({ key, roles });
const ORDER = ["driver", "warehouse", "accountant", "office"] as const;

describe("onboardingLists — пункты приёма как отдельные чек-листы", () => {
  it("общий список есть всегда, даже пустой", () => {
    // В него добавляют первый пункт «для всех». Без заголовка добавлять некуда.
    expect(onboardingLists([], ORDER)).toEqual([{ role: null, items: [] }]);
  });

  it("пункт без должностей попадает в общий список", () => {
    const contract = item("contract");
    expect(onboardingLists([contract], ORDER)).toEqual([{ role: null, items: [contract] }]);
  });

  it("список должности появляется, только когда в нём есть пункты", () => {
    const scanner = item("scanner", ["driver"]);
    expect(onboardingLists([scanner], ORDER)).toEqual([
      { role: null, items: [] },
      { role: "driver", items: [scanner] },
    ]);
  });

  it("пункт двух должностей виден в обоих списках", () => {
    // Это один и тот же пункт, а не копия: правка в любом списке меняет его
    // целиком. Спрятать его в одном из списков было бы враньём — по второму
    // списку сверяют приём глазами.
    const clothing = item("clothing", ["warehouse", "driver"]);
    expect(onboardingLists([clothing], ORDER)).toEqual([
      { role: null, items: [] },
      { role: "driver", items: [clothing] },
      { role: "warehouse", items: [clothing] },
    ]);
  });

  it("порядок списков — справочный, а не по алфавиту названия", () => {
    const acc = item("tax", ["accountant"]);
    const drv = item("tour", ["driver"]);
    expect(onboardingLists([acc, drv], ORDER).map((l) => l.role)).toEqual([
      null,
      "driver",
      "accountant",
    ]);
  });

  it("порядок пунктов внутри списка сохраняется как на входе", () => {
    // Его задаёт sort_order компании, и в карточке сотрудника он такой же.
    const a = item("a", ["driver"]);
    const b = item("b", ["driver"]);
    expect(onboardingLists([a, b], ORDER)[1].items).toEqual([a, b]);
  });

  it("незнакомая должность всё равно получает список, в конце", () => {
    // Прятать такой пункт нельзя: он висит у людей в карточках и отмечается, а
    // в конфигураторе его не было бы видно вовсе — значит, и выключить нечем.
    const ghost = item("x", ["ghost"]);
    expect(onboardingLists([ghost, item("tour", ["driver"])], ORDER)).toEqual([
      { role: null, items: [] },
      { role: "driver", items: [item("tour", ["driver"])] },
      { role: "ghost", items: [ghost] },
    ]);
  });
});
