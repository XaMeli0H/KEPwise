import { describe, expect, it } from "vitest";
import { buildCsv } from "./csv";

const num = (n: number) => String(n).replace(".", ",");

describe("buildCsv", () => {
  it("BOM, имя листа строкой, заголовки и строки через точку с запятой", () => {
    const csv = buildCsv({ sheetName: "Tankungen", headers: ["Datum", "Menge"], rows: [["20.08.2026", 63.1]] }, num);
    expect(csv).toBe("﻿Tankungen\r\nDatum;Menge\r\n20.08.2026;63,1\r\n");
  });

  it("числа идут в языке документа: запятая внутри числа не рвёт строку", () => {
    const csv = buildCsv({ sheetName: "S", headers: ["n"], rows: [[1234.5]] }, num);
    expect(csv).toContain("1234,5");
    // Разделитель — точка с запятой, иначе «1234,5» разъехалось бы на две ячейки.
    expect(csv.split("\r\n")[2]).toBe("1234,5");
  });

  it("разделитель, кавычка и перенос внутри значения — в кавычках", () => {
    const csv = buildCsv({ sheetName: "S", headers: ["a"], rows: [["x;y"], ['он сказал "да"'], ["строка\nдругая"]] }, num);
    expect(csv).toContain('"x;y"');
    expect(csv).toContain('"он сказал ""да"""');
    expect(csv).toContain('"строка\nдругая"');
  });

  it("текст, начинающийся с «=», не становится формулой Excel", () => {
    // Сюда попадают причина аннулирования и заметка разбора — их вводит человек.
    const csv = buildCsv({ sheetName: "S", headers: ["a"], rows: [["=1+1"], ["-Grund"]] }, num);
    expect(csv).toContain("'=1+1");
    expect(csv).toContain("'-Grund");
    // Отрицательное ЧИСЛО апострофа не получает: оно и не формула.
    expect(buildCsv({ sheetName: "S", headers: ["a"], rows: [[-10.6]] }, num)).toContain("-10,6");
  });

  it("пустая ячейка — пустая, а не «null»", () => {
    expect(buildCsv({ sheetName: "S", headers: ["a", "b"], rows: [[null, ""]] }, num)).toContain("\r\n;\r\n");
  });

  it("несколько листов — секциями через пустую строку, с именем каждого", () => {
    const csv = buildCsv(
      {
        sheets: [
          { sheetName: "Tankungen", headers: ["a"], rows: [["1"]] },
          { sheetName: "Summen", headers: ["b"], rows: [["2"]] },
        ],
      },
      num,
    );
    expect(csv).toBe("﻿Tankungen\r\na\r\n1\r\n\r\nSummen\r\nb\r\n2\r\n");
  });
});
