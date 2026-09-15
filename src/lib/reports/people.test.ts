import { describe, expect, it } from "vitest";
import { createPeople, DSGVO_DELETED_REASON } from "./people";

const rows = [
  { id: "a", full_name: "Anna Nowak", archive_reason: null },
  { id: "b", full_name: "Petru Ionescu", archive_reason: null },
  { id: "x", full_name: "Gelöschte Person", archive_reason: DSGVO_DELETED_REASON },
];
const words = { driverWord: "Водитель", deletedWord: "сотрудник удалён", unknownWord: "—" };

describe("имена в досье", () => {
  it("с галочкой — имена как есть", () => {
    const p = createPeople(rows, { showNames: true, ...words });
    expect(p.name("a")).toBe("Anna Nowak");
  });
  it("без галочки — «Водитель N» по порядку первого появления, стабильно", () => {
    const p = createPeople(rows, { showNames: false, ...words });
    expect(p.name("b")).toBe("Водитель 1");
    expect(p.name("a")).toBe("Водитель 2");
    expect(p.name("b")).toBe("Водитель 1");
  });
  it("удалённый по ст. 17 — обезличен всегда, по признаку, а не по тексту имени", () => {
    expect(createPeople(rows, { showNames: true, ...words }).name("x")).toBe("сотрудник удалён");
    expect(createPeople(rows, { showNames: false, ...words }).isDeleted("x")).toBe(true);
  });
  it("неизвестный id и пусто — прочерк", () => {
    const p = createPeople(rows, { showNames: true, ...words });
    expect(p.name("nope")).toBe("—");
    expect(p.name(null)).toBe("—");
  });
});
