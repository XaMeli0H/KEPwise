import { describe, expect, it } from "vitest";
import { docFileName, docWhat } from "./doc-file-name";

const PATH = "o/employee-docs/e/1732712345678-ab12cd34-F_hrerschein.PDF";

describe("docFileName", () => {
  it("Что – Предмет – Фирма – Дата, расширение в нижнем регистре", () => {
    expect(
      docFileName({ what: "Führerschein", subject: "Max Mustermann", company: "Sigma Spedition GmbH", filePath: PATH, issuedOn: "2019-05-12" }),
    ).toBe("Führerschein – Max Mustermann – Sigma Spedition GmbH – 12.05.2019.pdf");
  });
  it("даты выдачи нет — части даты нет", () => {
    expect(
      docFileName({ what: "Führerschein", subject: "Max Mustermann", company: "Sigma Spedition GmbH", filePath: PATH, issuedOn: null }),
    ).toBe("Führerschein – Max Mustermann – Sigma Spedition GmbH.pdf");
  });
  it("слэш в предмете — дефис", () => {
    expect(docFileName({ what: "HU-TÜV", subject: "K-AB/123", company: "C", filePath: "a/b.jpg", issuedOn: null })).toBe(
      "HU-TÜV – K-AB-123 – C.jpg",
    );
  });
});

describe("docWhat", () => {
  it("other — читаемая часть имени объекта", () => {
    expect(docWhat("employee", "other", "o/employee-docs/e/1732712345678-ab12cd34-Aufenthaltstitel.pdf")).toBe("Aufenthaltstitel");
  });
  it("other без читаемого имени — Dokument", () => {
    expect(docWhat("employee", "other", "o/employee-docs/e/1732712345678-ab12cd34-_____.pdf")).toBe("Dokument");
  });
  it("_ становится пробелом", () => {
    expect(docWhat("vehicle", "other", "o/v/1732712345678-ab12cd34-Kauf_vertrag__2024.pdf")).toBe("Kauf vertrag 2024");
  });
  it("типы — по словарю", () => {
    expect(docWhat("vehicle", "tuv_hu", "x/1.pdf")).toBe("HU-TÜV");
    expect(docWhat("employee", "drivers_license", "x/1.pdf")).toBe("Führerschein");
  });
});
