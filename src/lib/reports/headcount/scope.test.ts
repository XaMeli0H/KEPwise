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

describe("headcountScope", () => {
  it("«Основная» фирмы с депо — только она: пометка на листе и подсказка про «Все локации»", () => {
    expect(headcountScope(s({}))).toEqual({ depotNote: true, hintKey: "allLocHeadcountHintOne" });
  });
  it("депо — так же, как «Основная»", () => {
    expect(headcountScope(s({ organization: { id: "S", parent_id: "H" } as never }))).toEqual({
      depotNote: true,
      hintKey: "allLocHeadcountHintOne",
    });
  });
  it("«Все локации» человеку не доступны — подсказка не зовёт туда", () => {
    expect(headcountScope(s({ scope: { all: false, eligible: false } }))).toEqual({ depotNote: true, hintKey: "rptHcNoteDepot" });
  });
  it("«Все локации» — все депо вместе, без пометки «только эта»", () => {
    const all = s({ scope: { all: true, eligible: true, orgIds: ["H", "S"], access: {} } });
    expect(headcountScope(all)).toEqual({ depotNote: false, hintKey: "allLocHeadcountHint" });
  });
  it("фирма из одной локации — вся фирма, как раньше", () => {
    expect(headcountScope(s({ depots: [depots[0]], scope: { all: false, eligible: false } }))).toEqual({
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
