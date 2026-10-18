import { describe, expect, it } from "vitest";
import { classifyDocumentText, parcelFromFileName, parcelFromText } from "./classify-document";

describe("classifyDocumentText", () => {
  it.each([
    [["Haftungsanerkenntnis"], "uhb"],
    [["Task Report", "x"], "task_report"],
    [["Paketdaten", "Pakethistorie"], "paketdaten"],
    [["Rechtlich verpflichtende Erklärung"], "rve"],
    [["Rechnung", "Summe 10,00"], "invoice"],
    [["Invoice", "Total 10.00"], "invoice"],
    [["Hallo"], "other"],
  ] as const)("%j -> %s", (lines, kind) => {
    expect(classifyDocumentText([...lines])).toBe(kind);
  });

  it("приоритет: UHB с Rechnungs-Nr. и Summe остаётся uhb", () => {
    expect(classifyDocumentText(["Haftungsanerkenntnis", "• Rechnungs-Nr.: vom", "Summe"])).toBe("uhb");
  });

  it("Paketdaten без Pakethistorie — other", () => {
    expect(classifyDocumentText(["Paketdaten"])).toBe("other");
  });
});

describe("parcelFromText", () => {
  it("Paketnummer", () => expect(parcelFromText(["• Paketnummer: 11111111111"])).toBe("11111111111"));
  it("Referenz-Nr.", () => expect(parcelFromText(["Referenz-Nr.: 222222222222"])).toBe("222222222222"));
  it("GLS Paketnummer", () => expect(parcelFromText(["GLS Paketnummer 33333333333"])).toBe("33333333333"));
  it("нет — undefined", () => expect(parcelFromText(["Paketnummer: 12"])).toBeUndefined());
});

describe("parcelFromFileName", () => {
  it("номер в начале", () => expect(parcelFromFileName("33333333333 RVE.pdf")).toBe("33333333333"));
  it("номер в конце", () => expect(parcelFromFileName("UHB 44444444444.pdf")).toBe("44444444444"));
  it("нет номера", () => expect(parcelFromFileName("scan.pdf")).toBeUndefined());
});
