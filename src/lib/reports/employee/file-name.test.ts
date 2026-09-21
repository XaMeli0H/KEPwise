import { describe, expect, it } from "vitest";
import { employeeDossierFileName } from "./file-name";

describe("employeeDossierFileName", () => {
  it("имя человека из subject, табельный номер отбрасывается", () => {
    expect(employeeDossierFileName({ subject: "George Radu · № K-12" }, "pdf", "2026-09-20")).toBe("Personalakte_George-Radu_2026-09-20.pdf");
  });
  it("умлауты по-немецки, кавычки и слэши в имя не попадают", () => {
    expect(employeeDossierFileName({ subject: 'Jörg "Bär" O/Neill' }, "xlsx", "2026-09-20")).toBe("Personalakte_Joerg-Baer-O-Neill_2026-09-20.xlsx");
  });
  it("имя целиком вне ASCII даёт запасное employee, а не пустоту", () => {
    expect(employeeDossierFileName({ subject: "Пётр Иванов" }, "pdf", "2026-09-20")).toBe("Personalakte_employee_2026-09-20.pdf");
  });
});
