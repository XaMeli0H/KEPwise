import { describe, expect, it } from "vitest";
import { spreadGross } from "./gross-column";

const IDS = ["a", "b", "c"];

describe("spreadGross — вставка столбца брутто", () => {
  it("суммы ложатся вниз по строкам, начиная с ячейки вставки", () => {
    expect(spreadGross("2.502,00\n1.800,00", IDS, 1)).toEqual({
      rows: [
        { employeeId: "b", cents: 250200 },
        { employeeId: "c", cents: 180000 },
      ],
      bad: [],
      overflow: 0,
    });
  });

  it("пустая строка — пропустить сотрудника, порядок Excel сохраняется", () => {
    expect(spreadGross("100\n\n300", IDS, 0)).toEqual({
      rows: [
        { employeeId: "a", cents: 10000 },
        { employeeId: "c", cents: 30000 },
      ],
      bad: [],
      overflow: 0,
    });
  });

  it("строк больше, чем сотрудников ниже — лишние не пишутся", () => {
    const r = spreadGross("1\n2\n3", ["a", "b"], 0);
    expect(r.overflow).toBe(1);
    expect(r.rows).toEqual([
      { employeeId: "a", cents: 100 },
      { employeeId: "b", cents: 200 },
    ]);
  });

  it("кривая сумма — в bad, номер строки текста", () => {
    expect(spreadGross("abc", IDS, 0)).toEqual({ rows: [], bad: [0], overflow: 0 });
    expect(spreadGross("100\nxyz\n300", IDS, 0).bad).toEqual([1]);
  });

  it("перевод строки Excel (\\r\\n) и хвостовой перевод строки не дают лишних строк", () => {
    expect(spreadGross("100\r\n200\r\n", IDS, 0)).toEqual({
      rows: [
        { employeeId: "a", cents: 10000 },
        { employeeId: "b", cents: 20000 },
      ],
      bad: [],
      overflow: 0,
    });
  });

  it("пустые строки за концом таблицы лишними не считаются", () => {
    expect(spreadGross("1\n\n\n5", ["a"], 0).overflow).toBe(1);
  });
});
