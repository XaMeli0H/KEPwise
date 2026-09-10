import { describe, expect, it } from "vitest";
import { companyFileName, companySlug } from "./file-name";

describe("companySlug", () => {
  it("умляуты разворачивает, а не выбрасывает", () => {
    expect(companySlug("Müller & Söhne KG")).toBe("mueller-soehne-kg");
  });

  it("ß становится ss", () => {
    expect(companySlug("Straßen Transport")).toBe("strassen-transport");
  });

  it("нелатинское название даёт пустоту", () => {
    expect(companySlug("Логистика")).toBe("");
  });

  it("не оставляет дефис на конце после обрезки", () => {
    const long = "Internationale Speditions und Logistik Gesellschaft Nord West mbH";
    expect(companySlug(long).endsWith("-")).toBe(false);
  });
});

describe("companyFileName", () => {
  it("ставит фирму первой", () => {
    expect(companyFileName("Meier Logistik GmbH", "fuel-report")).toBe(
      "meier-logistik-gmbh-fuel-report.xlsx",
    );
  });

  it("пустые части не дают двойных дефисов", () => {
    expect(companyFileName("Meier", undefined, "de")).toBe("meier-de.xlsx");
  });

  it("без узнаваемого названия остаётся прежнее имя", () => {
    expect(companyFileName("", "fuel-report")).toBe("kepwise-fuel-report.xlsx");
  });
});
