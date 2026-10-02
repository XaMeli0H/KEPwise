import { describe, expect, it } from "vitest";
import { personalfragebogenFileName } from "./file-name";

const base = { what: "Personalfragebogen", company: "Sigma Spedition GmbH", date: "2026-10-02" };

describe("personalfragebogenFileName", () => {
  it("Что – Фамилия Имя – Фирма – Дата", () => {
    expect(personalfragebogenFileName({ ...base, last: "Müller", first: "Anna" })).toBe(
      "Personalfragebogen – Müller Anna – Sigma Spedition GmbH – 02.10.2026.pdf",
    );
  });

  it("диакритика и кириллица остаются собой", () => {
    expect(personalfragebogenFileName({ ...base, last: "Ionescu-Popă", first: "Ștefan" })).toBe(
      "Personalfragebogen – Ionescu-Popă Ștefan – Sigma Spedition GmbH – 02.10.2026.pdf",
    );
    expect(personalfragebogenFileName({ ...base, last: "Иванов", first: "Иван" })).toBe(
      "Personalfragebogen – Иванов Иван – Sigma Spedition GmbH – 02.10.2026.pdf",
    );
  });

  it("слэши и кавычки не ломают имя", () => {
    expect(personalfragebogenFileName({ ...base, last: "A/B", first: '"x"' })).toBe(
      "Personalfragebogen – A-B x – Sigma Spedition GmbH – 02.10.2026.pdf",
    );
  });

  it("без имени — без дырки в имени", () => {
    expect(personalfragebogenFileName({ ...base, last: "", first: "" })).toBe(
      "Personalfragebogen – Sigma Spedition GmbH – 02.10.2026.pdf",
    );
    expect(personalfragebogenFileName({ ...base, last: "Beispiel", first: "" })).toBe(
      "Personalfragebogen – Beispiel – Sigma Spedition GmbH – 02.10.2026.pdf",
    );
  });
});
