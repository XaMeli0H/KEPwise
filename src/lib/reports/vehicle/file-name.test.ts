import { describe, expect, it } from "vitest";
import { dossierFileName } from "./file-name";

const names = { what: "Fahrzeugakte", company: "Sigma Spedition GmbH" };

describe("dossierFileName", () => {
  it("Что – номер машины – Фирма – Дата", () => {
    expect(dossierFileName({ subject: "Mercedes-Benz Sprinter · B-KEP 1016 · № 16" }, "pdf", "2026-09-15", names)).toBe(
      "Fahrzeugakte – B-KEP 1016 – Sigma Spedition GmbH – 15.09.2026.pdf",
    );
  });
  it("Excel — .xlsx", () => {
    expect(dossierFileName({ subject: "B-KEP 1016" }, "xlsx", "2026-09-15", names).endsWith(".xlsx")).toBe(true);
  });
  it("без номера — марка и модель, а не пустое место", () => {
    expect(dossierFileName({ subject: "Ford Transit" }, "pdf", "2026-09-15", names)).toBe(
      "Fahrzeugakte – Ford Transit – Sigma Spedition GmbH – 15.09.2026.pdf",
    );
  });
  it("умлауты остаются, слэши и кавычки не попадают в имя", () => {
    expect(dossierFileName({ subject: "M-ÄÖ 123" }, "pdf", "2026-09-15", names)).toBe(
      "Fahrzeugakte – M-ÄÖ 123 – Sigma Spedition GmbH – 15.09.2026.pdf",
    );
    expect(dossierFileName({ subject: 'B/"K" 12' }, "pdf", "2026-09-15", names)).toBe(
      "Fahrzeugakte – B-K 12 – Sigma Spedition GmbH – 15.09.2026.pdf",
    );
  });
  it("«что» на языке документа", () => {
    expect(dossierFileName({ subject: "B-KEP 1016" }, "pdf", "2026-09-15", { what: "Досье машины", company: "Логистика" })).toBe(
      "Досье машины – B-KEP 1016 – Логистика – 15.09.2026.pdf",
    );
  });
});
