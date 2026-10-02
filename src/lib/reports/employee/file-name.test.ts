import { describe, expect, it } from "vitest";
import { employeeDossierFileName } from "./file-name";

const names = { what: "Mitarbeiterakte", company: "Sigma Spedition GmbH" };

describe("employeeDossierFileName", () => {
  it("имя человека из subject, табельный номер отбрасывается", () => {
    expect(employeeDossierFileName({ subject: "George Radu · № K-12" }, "pdf", "2026-09-20", names)).toBe(
      "Mitarbeiterakte – George Radu – Sigma Spedition GmbH – 20.09.2026.pdf",
    );
  });
  it("умлауты остаются, кавычки и слэши в имя не попадают", () => {
    expect(employeeDossierFileName({ subject: 'Jörg "Bär" O/Neill' }, "xlsx", "2026-09-20", names)).toBe(
      "Mitarbeiterakte – Jörg Bär O-Neill – Sigma Spedition GmbH – 20.09.2026.xlsx",
    );
  });
  it("кириллическое имя остаётся именем, а не «employee»", () => {
    expect(employeeDossierFileName({ subject: "Пётр Иванов" }, "pdf", "2026-09-20", names)).toBe(
      "Mitarbeiterakte – Пётр Иванов – Sigma Spedition GmbH – 20.09.2026.pdf",
    );
  });
});
