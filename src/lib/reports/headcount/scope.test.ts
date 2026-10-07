// Подпись области «Численности» и пометка «только эта локация» — решение владельца 6
// (07.10): любая локация, включая «Основную», считает только себя; вся фирма — «Все локации».
import { describe, expect, it } from "vitest";
import type { SessionContext } from "@/types/database";
import { messages } from "@/lib/i18n/messages";
import { headcountScope } from "./scope";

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
  it("ключи подсказок есть в словаре", () => {
    for (const k of ["allLocHeadcountHintOne", "allLocHeadcountHint", "rptHcNoteDepot", "rptHeadcountHintCompany"]) {
      expect(messages.de).toHaveProperty(k);
    }
  });
});
