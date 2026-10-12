// Подпись области «Численности» и пометка «только эта локация» — решение владельца 6
// (07.10): любая локация, включая «Основную», считает только себя; вся фирма — «Все локации».
import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { messages } from "@/lib/i18n/messages";
import { headcountEmptyKey, headcountLocations, headcountScope } from "./scope";

const depots = [
  { id: "H", name: "", isHead: true, federal_state: null },
  { id: "S", name: "Süd", isHead: false, federal_state: null },
];
const s = (extra: Partial<SessionContext>) =>
  ({ organization: { id: "H", parent_id: null }, depots, scope: { all: false, eligible: true }, ...extra }) as unknown as SessionContext;

// Второй аргумент — факт ФИРМЫ «локаций больше одной» (firmHasManyLocations), а не
// число членств человека: session.depots — только его депо (ревью Task 9, раунд 1).
describe("headcountScope", () => {
  it("«Основная» фирмы с депо — только она: пометка на листе и подсказка про «Все локации»", () => {
    expect(headcountScope(s({}), true)).toEqual({ depotNote: true, hintKey: "allLocHeadcountHintOne" });
  });
  it("депо, где человек — единственное членство: пометка «только эта локация», не «вся фирма»", () => {
    const child = s({ organization: { id: "S", parent_id: "H" } as never, depots: [depots[1]], scope: { all: false, eligible: false } });
    expect(headcountScope(child, true)).toEqual({ depotNote: true, hintKey: "rptHcNoteDepot" });
  });
  it("член только головной в фирме с депо: данные — только головной, пометка есть", () => {
    const headOnly = s({ depots: [depots[0]], scope: { all: false, eligible: false } });
    expect(headcountScope(headOnly, true)).toEqual({ depotNote: true, hintKey: "rptHcNoteDepot" });
  });
  it("депо — так же, как «Основная»", () => {
    expect(headcountScope(s({ organization: { id: "S", parent_id: "H" } as never }), true)).toEqual({
      depotNote: true,
      hintKey: "allLocHeadcountHintOne",
    });
  });
  it("депо человека с головной: всю фирму считает головная — подсказка зовёт туда, а не в отдельный пункт", () => {
    const inDepot = s({ organization: { id: "S", parent_id: "H" } as never, scope: { all: false, eligible: true, pick: false } });
    expect(headcountScope(inDepot, true)).toEqual({ depotNote: true, hintKey: "rptHcNoteDepotHead" });
  });
  it("«Все локации» человеку не доступны — подсказка не зовёт туда", () => {
    expect(headcountScope(s({ scope: { all: false, eligible: false } }), true)).toEqual({ depotNote: true, hintKey: "rptHcNoteDepot" });
  });
  it("«Все локации» — все депо вместе, без пометки «только эта»", () => {
    const all = s({ scope: { all: true, eligible: true, orgIds: ["H", "S"], access: {} } });
    expect(headcountScope(all, true)).toEqual({ depotNote: false, hintKey: "allLocHeadcountHint" });
  });
  it("фирма из одной локации — вся фирма, как раньше", () => {
    expect(headcountScope(s({ depots: [depots[0]], scope: { all: false, eligible: false } }), false)).toEqual({
      depotNote: false,
      hintKey: "rptHeadcountHintCompany",
    });
  });
  // R3 (/qa 08.10): «Все локации» — локации человека, не вся фирма; подсказка не
  // обещает «всю фирму» ни на одном языке.
  it("подсказка одной локации зовёт в «Все локации» как «все твои локации», не «вся фирма»", () => {
    expect(messages.ru.allLocHeadcountHintOne).toBe("Только эта локация — все твои локации вместе: вверху «Мои локации»");
    expect(messages.ru.allLocHeadcountHintOne).not.toMatch(/фирм/);
    expect(messages.de.allLocHeadcountHintOne).not.toMatch(/Firma/);
    expect(messages.en.allLocHeadcountHintOne).not.toMatch(/company/);
  });
  it("ключи подсказок есть в словаре", () => {
    for (const k of ["allLocHeadcountHintOne", "allLocHeadcountHint", "rptHcNoteDepot", "rptHcNoteDepotHead", "rptHeadcountHintCompany"]) {
      expect(messages.de).toHaveProperty(k);
    }
  });
});

// E4 (/qa 08.10): в локации нет ни одного сотрудника — не «внеси даты в карточке»:
// вносить некуда.
describe("headcountEmptyKey", () => {
  it("есть первая дата — экран выбора, не пустой", () => {
    expect(headcountEmptyKey("2024-01-01", true)).toBeNull();
  });
  it("сотрудники есть, дат нет — «внеси даты»", () => {
    expect(headcountEmptyKey(null, true)).toBe("rptHeadcountEmpty");
  });
  it("сотрудников нет вовсе — «в этой локации пока нет сотрудников»", () => {
    expect(headcountEmptyKey(null, false)).toBe("rptHeadcountNoEmployees");
  });
  it("ключи есть в словаре", () => {
    for (const k of ["rptHeadcountEmpty", "rptHeadcountNoEmployees", "allLocSheetLocations"]) expect(messages.de).toHaveProperty(k);
  });
});

// R3 (/qa 08.10): лист «Все локации» называет включённые локации — человек в 2 из 3
// депо не должен принять файл за всю фирму.
describe("headcountLocations", () => {
  const all = s({ scope: { all: true, eligible: true, orgIds: ["H", "S"], access: {} } });
  it("«Все локации» — подписи депо файла в порядке списка, «Основная» — словом", () => {
    expect(headcountLocations(all, ["H", "S"], "Основная")).toEqual(["Основная", "Süd"]);
    expect(headcountLocations(all, ["S"], "Основная")).toEqual(["Süd"]);
  });
  it("одна локация — списка нет (там своя пометка «только эта локация»)", () => {
    expect(headcountLocations(s({}), ["H"], "Основная")).toBeUndefined();
  });
});
