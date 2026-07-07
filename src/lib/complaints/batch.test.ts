import { describe, expect, it } from "vitest";
import { validateCard, duplicateParcels, type BatchCardData } from "./batch";

const ok: BatchCardData = {
  parcelNumber: "123456789",
  occurredOn: "2026-07-07",
  type: "loss",
  description: "Empfänger reklamiert",
  value: 25,
  driverId: null,
  comment: "",
};

describe("validateCard", () => {
  it("принимает корректную карточку", () => {
    expect(validateCard(ok)).toEqual([]);
  });
  it("ловит пустое описание, кривую дату и отрицательную сумму", () => {
    expect(validateCard({ ...ok, description: "  " })).toContain("description");
    expect(validateCard({ ...ok, occurredOn: "07.07.2026" })).toContain("occurredOn");
    expect(validateCard({ ...ok, value: -1 })).toContain("value");
  });
  it("ловит тип вне enum", () => {
    expect(validateCard({ ...ok, type: "unknown" as never })).toContain("type");
  });
});

describe("duplicateParcels", () => {
  it("помечает совпадения внутри пачки и с базой, пустые номера не считает", () => {
    const cards = [
      { id: "a", parcelNumber: "111" },
      { id: "b", parcelNumber: "111" },
      { id: "c", parcelNumber: "222" },
      { id: "d", parcelNumber: "" },
      { id: "e", parcelNumber: "" },
    ];
    const dup = duplicateParcels(cards, new Set(["222"]));
    expect(dup).toEqual(new Set(["a", "b", "c"]));
  });
});
