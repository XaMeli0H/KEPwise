// src/lib/report/pqkep-report-html.test.ts — smoke-тесты содержимого печатного
// отчёта PQ-KEP (полный рендер глазами проверяется визуальной сверкой в Task 3;
// здесь — что при сборке HTML ничего не потерялось). Фикстура — руками, без I/O.
import { describe, expect, it } from "vitest";
import { emptyYearHeadcounts } from "@/lib/pqkep/headcount";
import type { YearHeadcounts } from "@/lib/pqkep/headcount";
import type { PqReportData } from "./pqkep-report-data";
import { renderPqKepReportHtml } from "./pqkep-report-html";

function headcounts(values: Partial<Record<keyof YearHeadcounts, { total: number; kep: number }>>): YearHeadcounts {
  return { ...emptyYearHeadcounts(), ...values };
}

const revenueBase = { id: "r", organization_id: "org-1", created_at: "", updated_at: "" };

// Цифры фикстуры — как в утверждённом макете (Beispiel Kurierdienst GmbH, 82%).
const fixture: PqReportData = {
  generatedAt: "2026-07-20",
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
    branches: [],
    clients: ["GLS Germany", "DPD Deutschland"],
    contact_name: "Mustermann, Max",
    contact_function: "Geschäftsführer",
    contact_phone: "+49 175 000 00 00",
    contact_email: "info@beispiel-kurier.de",
    pq_status: "in_progress",
    pq_number: "",
    pq_listed_since: null,
    created_at: "",
    updated_at: "",
  },
  readiness: {
    percent: 82,
    passed: 11,
    total: 15,
    tasks: [
      { key: "doc-gzr", severity: "red", labelKey: "maTaskDocMissing", docType: "gzr", href: "/pqkep/documents" },
      { key: "ausweis", severity: "red", labelKey: "maTaskAusweis", count: 2, href: "/pqkep" },
      {
        key: "doc-krankenkasse",
        severity: "yellow",
        labelKey: "maTaskDocExpiring",
        docType: "krankenkasse",
        href: "/pqkep/documents",
      },
      { key: "ausweis-notices", severity: "yellow", labelKey: "maTaskNotices", count: 2, href: "/employees" },
    ],
  },
  nachweise: [
    { docType: "handelsregister", status: "ok", label: "", issuedOn: "2026-05-12", validUntil: "2027-05-12" },
    { docType: "gewerbeanmeldung", status: "ok", label: "", issuedOn: "2020-03-01", validUntil: null },
    { docType: "bnetza", status: "ok", label: "", issuedOn: "2021-01-15", validUntil: null },
    { docType: "ihk", status: "ok", label: "", issuedOn: "2026-02-03", validUntil: "2027-02-03" },
    { docType: "finanzamt", status: "ok", label: "", issuedOn: "2026-06-28", validUntil: "2027-06-28" },
    {
      docType: "krankenkasse",
      status: "expiring",
      label: "AOK NordWest",
      issuedOn: "2026-05-05",
      validUntil: "2026-08-05",
    },
    { docType: "bg_verkehr", status: "ok", label: "", issuedOn: "2026-01-01", validUntil: "2026-12-31" },
    { docType: "gzr", status: "missing", label: "", issuedOn: null, validUntil: null },
    { docType: "eigenerklaerungen", status: "ok", label: "", issuedOn: "2026-01-15", validUntil: "2027-01-15" },
    { docType: "gueterkraft_lizenz", status: "ok", label: "", issuedOn: "2024-04-01", validUntil: "2027-03-31" },
  ],
  driversMissing: [
    { name: "D. Melnik", reason: "expired" },
    { name: "S. Popescu", reason: "missing" },
  ],
  summary: {
    vehicles: { total: 20, underThreshold: 18, over: 2, byClass: { N1: 17, N2: 2, N3: 0, M1: 1, other: 0 } },
    employees: {
      total: 23,
      byType: {
        full_time: 14,
        part_time: 4,
        mini_job: 3,
        temporary: 1,
        lent_out: 0,
        borrowed: 0,
        managing_director: 1,
        unknown: 0,
      },
      list: [],
    },
    drivers: {
      total: 16,
      withAusweis: 14,
      missing: [
        { id: "e1", name: "D. Melnik", reason: "expired" },
        { id: "e2", name: "S. Popescu", reason: "missing" },
      ],
    },
  },
  yearData: {
    years: [2024, 2025, 2026],
    headcounts: {
      2024: headcounts({
        full_time: { total: 12, kep: 12 },
        part_time: { total: 3, kep: 3 },
        mini_job: { total: 2, kep: 2 },
        managing_director: { total: 1, kep: 1 },
      }),
      2025: headcounts({
        full_time: { total: 13, kep: 13 },
        part_time: { total: 4, kep: 4 },
        temporary: { total: 1, kep: 1 },
        mini_job: { total: 3, kep: 3 },
        managing_director: { total: 1, kep: 1 },
      }),
      2026: headcounts({
        full_time: { total: 14, kep: 14 },
        part_time: { total: 4, kep: 4 },
        temporary: { total: 1, kep: 1 },
        mini_job: { total: 3, kep: 3 },
        managing_director: { total: 1, kep: 1 },
      }),
    },
    computed: {
      2024: emptyYearHeadcounts(),
      2025: emptyYearHeadcounts(),
      2026: emptyYearHeadcounts(),
    },
    overrides: {
      2024: [
        { category: "full_time", total_count: 12, kep_count: 12 },
        { category: "part_time", total_count: 3, kep_count: 3 },
        { category: "mini_job", total_count: 2, kep_count: 2 },
        { category: "managing_director", total_count: 1, kep_count: 1 },
      ],
      2025: [],
      2026: [],
    },
    revenues: {
      2024: { ...revenueBase, year: 2024, total_cents: 89_000_000, kep_cents: 87_500_000, through_date: null },
      2025: { ...revenueBase, year: 2025, total_cents: 112_000_000, kep_cents: 109_800_000, through_date: null },
      2026: { ...revenueBase, year: 2026, total_cents: 59_000_000, kep_cents: 58_100_000, through_date: "2026-07-20" },
    },
    subcontractors: [
      {
        id: "s1",
        organization_id: "org-1",
        name: "Flink Kurier UG",
        address: "Hansastr. 8, 44137 Dortmund",
        archived_at: null,
        created_at: "",
        updated_at: "",
        revenues: { 2024: null, 2025: 8_600_000, 2026: 4_450_000 },
      },
    ],
    unknownCount: 0,
  },
  noticesCoverage: { notified: 12, drivers: 14 },
};

describe("renderPqKepReportHtml", () => {
  const html = renderPqKepReportHtml(fixture);

  it("рендерит все 5 страниц", () => {
    for (let page = 1; page <= 5; page++) {
      expect(html).toContain(`Seite ${page}/5`);
    }
  });

  it("обложка: имя организации и Stichtag", () => {
    expect(html).toContain("Beispiel Kurierdienst GmbH");
    expect(html).toContain("Stichtag 20.07.2026");
  });

  it("Ampel-таблица: все 10 немецких названий Nachweise", () => {
    const names = [
      "Handelsregisterauszug",
      "Gewerbeanmeldung",
      "Anbieterverzeichnis Bundesnetzagentur (§ 4 PostModG)",
      "IHK-Mitgliedsbescheinigung",
      "Bescheinigung in Steuersachen (Finanzamt)",
      "UB Krankenkasse",
      "Qualifizierte UB der BG Verkehr",
      "Auszug Gewerbezentralregister",
      "Eigenerklärungen (unterzeichnet)",
      "Güterkraftverkehrslizenz",
    ];
    for (const name of names) expect(html).toContain(name);
  });

  it("матрица: все 7 строк категорий анкеты, переопределение помечено manual", () => {
    const rows = [
      "Vollzeitkräfte",
      "Teilzeitkräfte",
      "vorübergehend Beschäftigte",
      "verliehene Beschäftigte",
      "nicht sozialversicherungspflichtige Beschäftigte (Minijobber)",
      "überlassene / entliehene Beschäftigte",
      "Geschäftsführer ausführend tätig",
    ];
    for (const row of rows) expect(html).toContain(row);
    // 2024 переопределён вручную (жёлтое), 2025/2026 — авторасчёт (синее).
    expect(html).toContain('<td class="n manual">12</td>');
    expect(html).toContain('<td class="n auto">13</td>');
  });

  it("Fahrzeuge: bis/ab 3,5 Tonnen с числами из фикстуры", () => {
    expect(html).toContain('bis 3,5 Tonnen</td><td class="n auto">18</td>');
    expect(html).toContain('ab 3,5 Tonnen</td><td class="n auto">2</td>');
  });

  it("суммы — в немецком формате с группировкой точками", () => {
    expect(html).toContain("1.120.000 €");
    expect(html).toContain("890.000 €");
    expect(html).toContain("86.000 €");
  });

  it("пустой профиль: страница рендерится, поля — прочерки, без исключений", () => {
    const emptyHtml = renderPqKepReportHtml({ ...fixture, profile: null });
    expect(emptyHtml).toContain("Datenblatt — Informationen zum Unternehmen");
    expect(emptyHtml).toContain("—");
    for (let page = 1; page <= 5; page++) {
      expect(emptyHtml).toContain(`Seite ${page}/5`);
    }
  });

  it("процент готовности из фикстуры присутствует", () => {
    expect(html).toContain("82%");
  });

  it("§ 2a: заметка о покрытии с числами из фикстуры, после Sofort handeln", () => {
    expect(html).toContain(
      "§ 2a SchwarzArbG (Ausweismitführungspflicht): schriftliche Mitarbeiter-Hinweise dokumentiert für 12 von 14 Fahrern.",
    );
  });

  it("§ 2a: задача «ohne § 2a-Hinweis» в Sofort handeln", () => {
    expect(html).toContain("ohne § 2a-Hinweis");
  });

  it("§ 2a: drivers === 0 — заметка полностью скрыта", () => {
    const html0 = renderPqKepReportHtml({ ...fixture, noticesCoverage: { notified: 0, drivers: 0 } });
    expect(html0).not.toContain("§ 2a SchwarzArbG");
  });

  it("§ 2a: поле отсутствует (undefined) — заметка тоже скрыта", () => {
    const htmlNoField = renderPqKepReportHtml({ ...fixture, noticesCoverage: undefined });
    expect(htmlNoField).not.toContain("§ 2a SchwarzArbG");
  });

  it("водители без Ausweis — пофамильно в «Sofort handeln»", () => {
    expect(html).toContain("D. Melnik");
    expect(html).toContain("S. Popescu");
    expect(html).toContain("KEP-Ausweis abgelaufen");
    expect(html).toContain("KEP-Ausweis fehlt");
  });
});
