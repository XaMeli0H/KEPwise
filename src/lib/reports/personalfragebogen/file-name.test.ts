import { describe, expect, it } from "vitest";
import { personalfragebogenFileName } from "./file-name";

describe("personalfragebogenFileName", () => {
  it("Nachname_Vorname", () => {
    expect(personalfragebogenFileName("Beispiel", "Erika")).toBe("Personalfragebogen_Beispiel_Erika.pdf");
  });

  it("умлауты по-немецки, диакритика без знаков (румынские и польские имена)", () => {
    expect(personalfragebogenFileName("Müßig", "Jörg")).toBe("Personalfragebogen_Muessig_Joerg.pdf");
    expect(personalfragebogenFileName("Ionescu-Popă", "Ștefan")).toBe("Personalfragebogen_Ionescu-Popa_Stefan.pdf");
    expect(personalfragebogenFileName("Wałęsa", "Yıldız")).toBe("Personalfragebogen_Walesa_Yildiz.pdf");
  });

  it("двойные имена и мусор — через дефис, без пробелов и слэшей", () => {
    expect(personalfragebogenFileName("van der Berg", "Anna Lena")).toBe("Personalfragebogen_van-der-Berg_Anna-Lena.pdf");
    expect(personalfragebogenFileName("A/../B", '"x"')).toBe("Personalfragebogen_A-B_x.pdf");
  });

  it("имя целиком вне ASCII или пустое — без дырки в имени", () => {
    expect(personalfragebogenFileName("Иванов", "Иван")).toBe("Personalfragebogen.pdf");
    expect(personalfragebogenFileName("", "")).toBe("Personalfragebogen.pdf");
    expect(personalfragebogenFileName("Beispiel", "")).toBe("Personalfragebogen_Beispiel.pdf");
  });
});
