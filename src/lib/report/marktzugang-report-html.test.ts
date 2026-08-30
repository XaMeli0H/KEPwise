// src/lib/report/marktzugang-report-html.test.ts — smoke-тесты печатной шпаргалки
// § 6 PostG. Заменяет pqkep-report-html.test.ts: одна печатная страница вместо пяти,
// структура секций строго по § 6 (см. marktzugang-report-html.ts), фикстура — руками,
// без I/O.
import { describe, expect, it } from "vitest";
import type { MarktzugangReportData } from "./marktzugang-report-data";
import { renderMarktzugangReportHtml } from "./marktzugang-report-html";

const sample: MarktzugangReportData = {
  generatedAt: "2026-08-30",
  orgName: "Beispiel Kurierdienst GmbH",
  profile: {
    id: "p1",
    organization_id: "org-1",
    legal_form: "GmbH",
    hr_registered: true,
    hr_number: "HRB 12345",
    hr_court: "Amtsgericht Dortmund",
    street: "Musterstraße 12",
    postal_code: "44135",
    city: "Dortmund",
    homepage: "www.beispiel-kurier.de",
    branches: [{ street: "Hansastr. 8", postal_code: "44137", city: "Dortmund" }],
    clients: ["GLS Germany", "DPD Deutschland"],
    contact_name: "Mustermann, Max",
    contact_function: "Geschäftsführer",
    contact_phone: "+49 175 000 00 00",
    contact_email: "info@beispiel-kurier.de",
    bnetza_status: "provisional",
    bnetza_applied_on: "2026-06-01",
    bnetza_stammnummer: "BNetzA-2026-00042",
    bnetza_registered_on: null,
    bnetza_provisional_until: "2027-03-31",
    bnetza_note: "",
    created_at: "",
    updated_at: "",
  },
  vehicles: {
    total: 20,
    underThreshold: 18,
    over: 2,
    byClass: { N1: 17, N2: 2, N3: 0, M1: 1, other: 0 },
  },
  headcount: {
    counts: {
      full_time: 14,
      part_time: 4,
      mini_job: 3,
      temporary: 1,
      lent_out: 0,
      borrowed: 0,
      managing_director: 1,
      unknown: 0,
    },
    unknownCount: 0,
    total: 23,
  },
  documents: [
    { docType: "bnetza", label: "", issuedOn: null, validUntil: null, status: "missing" },
    { docType: "gewerbeanmeldung", label: "", issuedOn: "2020-03-01", validUntil: null, status: "ok" },
    { docType: "schuldnerverzeichnis", label: "", issuedOn: null, validUntil: null, status: "not_required" },
    { docType: "finanzamt", label: "", issuedOn: "2026-06-28", validUntil: "2027-06-28", status: "ok" },
    { docType: "gemeindesteueramt", label: "", issuedOn: null, validUntil: null, status: "not_required" },
    {
      docType: "erklaerung_strafverfahren",
      label: "",
      issuedOn: "2026-01-15",
      validUntil: null,
      status: "ok",
    },
    { docType: "fuehrungszeugnis", label: "", issuedOn: null, validUntil: null, status: "not_required" },
    {
      docType: "gueterkraft_lizenz",
      label: "",
      issuedOn: "2024-04-01",
      validUntil: "2027-03-31",
      status: "ok",
    },
    {
      docType: "zuverlaessigkeitsnachweis",
      label: "",
      issuedOn: "2026-01-10",
      validUntil: "2027-01-10",
      status: "ok",
    },
  ],
  exemptionRoute: "zuverlaessigkeit",
};

describe("renderMarktzugangReportHtml", () => {
  const html = renderMarktzugangReportHtml(sample, "de");

  it("содержит все пять секций § 6", () => {
    expect(html).toContain("§ 6 Abs. 1");
    expect(html).toContain("§ 6 Abs. 2 S. 2");
    expect(html).toContain("§ 6 Abs. 3");
    expect(html).toContain("§ 6 Abs. 4");
    expect(html).toContain("Stammnummer");
  });

  it("подписан как шпаргалка, а не как подаваемый документ", () => {
    expect(html).toContain("kein einzureichendes Dokument");
  });

  it("экранирует пользовательский ввод", () => {
    const dirty = renderMarktzugangReportHtml(
      { ...sample, profile: { ...sample.profile!, city: "<script>alert(1)</script>" } },
      "de",
    );
    expect(dirty).not.toContain("<script>alert(1)</script>");
    expect(dirty).toContain("&lt;script&gt;");
  });

  it("реквизиты фирмы и адрес из профиля", () => {
    expect(html).toContain("Beispiel Kurierdienst GmbH");
    expect(html).toContain("GmbH");
    expect(html).toContain("Musterstraße 12");
    expect(html).toContain("44135");
    expect(html).toContain("Dortmund");
    expect(html).toContain("GLS Germany");
    expect(html).toContain("DPD Deutschland");
  });

  it("Betriebsmittel: классы M1/N1/N2/N3 и итог ≤3,5т / >3,5т", () => {
    expect(html).toContain("N1");
    expect(html).toContain("N2");
    expect(html).toContain("N3");
    expect(html).toContain("M1");
    expect(html).toContain("18");
    expect(html).toContain("2");
  });

  it("Beschäftigte: число занятых по категориям на дату отчёта", () => {
    expect(html).toContain("14");
    expect(html).toContain("23");
    expect(html).toContain("30.08.2026");
  });

  it("чеклист документов: название, статус, даты", () => {
    expect(html).toContain("28.06.2027");
    expect(html).toContain("01.03.2020");
  });

  it("маршрут освобождения § 6 Abs. 4 присутствует", () => {
    expect(html).toContain("Zuverlässigkeitsnachweis");
  });

  it("маршрут освобождения активен — оговорка о неподтверждённом признании BNetzA присутствует, как на экране", () => {
    expect(html).toContain("Anerkennung durch die Bundesnetzagentur vorab klären");
  });

  it("маршрута нет — оговорки о признании BNetzA не печатается", () => {
    const none = renderMarktzugangReportHtml({ ...sample, exemptionRoute: "none" }, "de");
    expect(none).not.toContain("Anerkennung durch die Bundesnetzagentur vorab klären");
  });

  it("регистрация: Stammnummer и даты из профиля", () => {
    expect(html).toContain("BNetzA-2026-00042");
    expect(html).toContain("01.06.2026");
    expect(html).toContain("31.03.2027");
  });

  it("пустой профиль: рендерится без исключений, поля — прочерки", () => {
    const emptyHtml = renderMarktzugangReportHtml({ ...sample, profile: null }, "de");
    expect(emptyHtml).toContain("Beispiel Kurierdienst GmbH");
    expect(emptyHtml).toContain("—");
  });

  it("рендерит на другой локали без ошибок и сохраняет секции § 6", () => {
    const ru = renderMarktzugangReportHtml(sample, "ru");
    expect(ru).toContain("§ 6 Abs. 1");
    expect(ru).toContain("§ 6 Abs. 4");
    expect(ru).toContain("Stammnummer");
  });
});
