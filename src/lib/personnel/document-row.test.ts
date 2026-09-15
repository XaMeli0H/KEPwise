import { describe, expect, it } from "vitest";
import { dismissalScanInput, employeeDocumentRow } from "./document-row";

describe("employeeDocumentRow", () => {
  it("пропущенные поля — явный null, организация и сотрудник проставлены", () => {
    expect(employeeDocumentRow("org", "emp", { doc_type: "drivers_license", number: "B123" })).toEqual({
      organization_id: "org",
      employee_id: "emp",
      doc_type: "drivers_license",
      provider: null,
      number: "B123",
      issued_on: null,
      expires_on: null,
      file_path: null,
      retention_until: null,
    });
  });
});

describe("dismissalScanInput", () => {
  it("скан увольнения — «Прочее» с немецким термином основания и датой увольнения", () => {
    expect(dismissalScanInput("employer", "2026-09-30", "o/employee-docs/e/1-scan.pdf")).toEqual({
      doc_type: "other",
      number: "Kündigung durch AG (Arbeitgeber)",
      issued_on: "2026-09-30",
      file_path: "o/employee-docs/e/1-scan.pdf",
    });
    expect(dismissalScanInput("mutual_agreement", "2026-09-30", "p").number).toBe("Aufhebungsvereinbarung");
  });

  it("без основания номер пустой, а не ключ словаря", () => {
    expect(dismissalScanInput(undefined, "2026-09-30", "p").number).toBeNull();
    expect(dismissalScanInput("fired" as never, "2026-09-30", "p").number).toBeNull();
  });
});
