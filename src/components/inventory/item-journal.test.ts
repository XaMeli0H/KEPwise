// Журнал вещи: передача в связанную фирму (238) — строка «В фирму «Б»» / «Из фирмы «А»»,
// у количества — изменение остатка «−4 → 6 …», у прихода — место. Финальное ревью 08.10:
// до этого строки transferred_* стояли голым заголовком.
import { describe, expect, it } from "vitest";
import { t, tFormat } from "@/lib/i18n/messages";
import { qtyWithUnit } from "@/lib/inventory/labels";
import type { ItemEventView } from "@/lib/inventory/query";
import { itemEventLines } from "./item-journal";

function ev(over: Partial<ItemEventView>): ItemEventView {
  return {
    id: "e1", organization_id: "org-a", item_id: "i1", kind: "created",
    qty_delta: null, qty_after: null, from_place_id: null, from_place_name: null, to_place_id: null,
    to_place_name: null, from_org_id: null, from_org_name: null, to_org_id: null, to_org_name: null,
    count_id: null, reason: null, note: null, changes: null, occurred_on: "2026-10-07",
    created_by: null, created_at: "2026-10-07T10:00:00Z", authorName: null,
    ...over,
  };
}

const reams = (n: number) => qtyWithUnit(n, "ream", "ru", (k) => t("ru", k));

describe("itemEventLines — передача в связанную фирму", () => {
  it("количество: расход у отдавшей — остаток и фирма-получатель", () => {
    const lines = itemEventLines(ev({ kind: "transferred_out", qty_delta: -4, qty_after: 6, to_org_name: "Beta GmbH" }), "stock", "ream", "ru", false);
    expect(lines).toEqual([`−4 → ${reams(6)}`, tFormat("ru", "lnkInvToCompany", { name: "Beta GmbH" })]);
    expect(lines[1]).toBe("В фирму «Beta GmbH»");
  });

  it("количество: приход у получившей — остаток, фирма-отправитель и место", () => {
    const lines = itemEventLines(
      ev({ kind: "transferred_in", qty_delta: 4, qty_after: 4, from_org_name: "Alpha GmbH", to_place_name: "Lager" }),
      "stock", "ream", "ru", false,
    );
    expect(lines).toEqual([`+4 → ${reams(4)}`, "Из фирмы «Alpha GmbH»", tFormat("ru", "invEvAt", { place: "Lager" })]);
  });

  it("количество в слепом счёте: остаток не показываем, фирму — да", () => {
    const lines = itemEventLines(ev({ kind: "transferred_out", to_org_name: "Beta GmbH" }), "stock", "ream", "ru", true);
    expect(lines).toEqual([t("ru", "invQtyHiddenShort"), "В фирму «Beta GmbH»"]);
  });

  it("штучная: без количества; возврат называет обновлённые поля", () => {
    expect(itemEventLines(ev({ kind: "transferred_out", to_org_name: "Beta GmbH" }), "piece", "pcs", "ru", false))
      .toEqual(["В фирму «Beta GmbH»"]);
    const back = itemEventLines(
      ev({ kind: "transferred_in", from_org_name: "Beta GmbH", to_place_name: "Büro", changes: { name: { from: "A", to: "B" } } }),
      "piece", "pcs", "ru", false,
    );
    expect(back[0]).toBe("Из фирмы «Beta GmbH»");
    expect(back[2]).toBe(tFormat("ru", "invEvChanged", { fields: t("ru", "invName") }));
  });

  it("снимок названия пуст — прочерк, а не пустые кавычки", () => {
    expect(itemEventLines(ev({ kind: "transferred_out", to_org_name: "" }), "piece", "pcs", "ru", false)).toEqual(["В фирму «—»"]);
  });
});
