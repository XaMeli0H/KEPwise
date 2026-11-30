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
  it("_ между буквами — след заменённой не-ASCII буквы, имя не берём", () => {
    expect(docWhat("vehicle", "other", "o/v/1732712345678-ab12cd34-Kauf_vertrag__2024.pdf")).toBe("Dokument");
  });
  it("_ как разделитель рядом с цифрами и краями — пробел", () => {
    expect(docWhat("vehicle", "other", "o/v/1732712345678-ab12cd34-Rechnung_2024.pdf")).toBe("Rechnung 2024");
  });
  it.each([
    ["Führungszeugnis", "1732712345678-ab12cd34-F_hrungszeugnis.pdf"],
    ["Ärztliche Bescheinigung", "1732712345678-ab12cd34-_rztliche_Bescheinigung.pdf"],
    ["Übergabe", "1732712345678-ab12cd34-_bergabeprotokoll.pdf"],
    ["Führungszeugnis NFD (u + комбинирующий знак → два «_»)", "1732712345678-ab12cd34-Fu__hrungszeugnis.pdf"],
  ])("умлаут в «other» (%s) — Dokument, не битое слово", (_n, file) => {
    expect(docWhat("employee", "other", `o/employee-docs/e/${file}`)).toBe("Dokument");
  });
  it("NFD-имя без замены — слово остаётся целым", () => {
    const nfd = "Fu\u0308hrungszeugnis".normalize("NFD");
    expect(docWhat("employee", "other", `o/e/1732712345678-ab12cd34-${nfd}.pdf`)).toBe(nfd);
  });
  it("чистое имя — как есть", () => {
    expect(docWhat("employee", "other", "o/e/1732712345678-ab12cd34-Aufenthaltstitel.pdf")).toBe("Aufenthaltstitel");
  });
  it("типы — по словарю", () => {
    expect(docWhat("vehicle", "tuv_hu", "x/1.pdf")).toBe("HU-TÜV");
    expect(docWhat("employee", "drivers_license", "x/1.pdf")).toBe("Führerschein");
  });
});

describe("docFileName — расширение", () => {
  const base = { what: "Dokument", subject: "Max", company: "C", issuedOn: "2019-05-12" };
  it("пути без расширения — без «..»", () => {
    expect(docFileName({ ...base, filePath: "o/e/1732712345678-ab12cd34-Scan" })).toBe("Dokument – Max – C – 12.05.2019");
  });
  it("«Scan 12.03» — «03» не расширение", () => {
    expect(docFileName({ ...base, filePath: "o/e/1732712345678-ab12cd34-Scan_12.03" })).toBe("Dokument – Max – C – 12.05.2019");
  });
  it("известное расширение сохраняется в нижнем регистре", () => {
    expect(docFileName({ ...base, filePath: "o/e/1.JPEG" })).toBe("Dokument – Max – C – 12.05.2019.jpeg");
    expect(docFileName({ ...base, filePath: "o/e/1.docx" })).toBe("Dokument – Max – C – 12.05.2019.docx");
  });
});
