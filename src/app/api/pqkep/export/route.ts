// src/app/api/pqkep/export/route.ts — Excel-экспорт PQ-KEP по секциям анкеты (7 листов):
// Bereitschaft, Stammdaten, Personal, Fahrzeuge & Umsatz, Nachunternehmer, Nachweise,
// Fahrer. Данные — единый композер getPqReportData (тот же код, что и /pqkep и
// /pqkep/report), поэтому цифры во всех трёх поверхностях обязаны совпадать.
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { getPqReportData } from "@/lib/report/pqkep-report-data";
import { buildWorkbook, xlsxResponse, type Cell, type SheetSpec } from "@/lib/export/workbook";
import { resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { NACHWEIS_RULES, PQ_DOC_NAME_KEY } from "@/lib/pqkep/nachweise";
import type { NachweisCycle, NachweisStatus } from "@/lib/pqkep/nachweise";
import type { ReadinessTask } from "@/lib/pqkep/readiness";
import type { EmploymentType } from "@/types/database";

// Порядок строк матрицы Personal — как в анкете (см. src/app/(app)/pqkep/data/page.tsx
// CATEGORIES; "unknown" не строка анкеты, добавляется отдельно при unknownCount > 0).
const HEADCOUNT_CATEGORIES: { key: EmploymentType; labelKey: string }[] = [
  { key: "full_time", labelKey: "pqFullTime" },
  { key: "part_time", labelKey: "pqPartTime" },
  { key: "temporary", labelKey: "pqTemporary" },
  { key: "lent_out", labelKey: "pqLentOut" },
  { key: "mini_job", labelKey: "pqMiniJob" },
  { key: "borrowed", labelKey: "pqBorrowed" },
  { key: "managing_director", labelKey: "pqManagingDir" },
];

const CYCLE_KEY: Record<NachweisCycle, string> = {
  quarterly: "pqCycleQuarterly",
  yearly: "pqCycleYearly",
  on_change: "pqCycleOnChange",
  until_expiry: "pqCycleUntilExpiry",
};

const STATUS_KEY: Record<NachweisStatus, string> = {
  ok: "pqStOk",
  expiring: "pqStExpiring",
  expired: "pqStExpired",
  missing: "pqStMissing",
  not_required: "pqStNotRequired",
};

/** Центы → целые евро (не строка); null/undefined → пусто (buildWorkbook кладёт ""). */
function euro(cents: number | null | undefined): number | null {
  return cents == null ? null : Math.round(cents / 100);
}

function taskText(locale: Locale, task: ReadinessTask): string {
  return tFormat(locale, task.labelKey, {
    name: task.docType ? t(locale, PQ_DOC_NAME_KEY[task.docType]) : "",
    count: task.count ?? 0,
  });
}

export async function GET() {
  const session = await getSessionContext();
  if (
    !session?.organization ||
    (!isAdmin(session) && !hasModuleAccess(session, "compliance"))
  ) {
    return new Response("Forbidden", { status: 403 });
  }

  const loc = resolveLocale(session.profile?.locale);
  const data = await getPqReportData(session.organization.id, session.organization.name);
  const tt = (k: string) => t(loc, k);
  const [y0, y1, y2] = data.yearData.years;

  // ——— 1. Bereitschaft: percent, erfüllt/gesamt, Aufgaben-Liste (red zuerst) ———
  const readinessRows: Cell[][] = [
    [`${tt("pqReadiness")} (%)`, data.readiness.percent],
    [tt("pqChecksPassed"), data.readiness.passed],
    [tt("exportTotal"), data.readiness.total],
  ];
  if (data.readiness.tasks.length === 0) {
    readinessRows.push([tt("pqAllReady"), ""]);
  } else {
    for (const task of data.readiness.tasks) {
      readinessRows.push([taskText(loc, task), task.severity]);
    }
  }
  const readinessSheet: SheetSpec = {
    sheetName: tt("pqReadiness"),
    headers: [tt("exportMetric"), tt("exportValue")],
    rows: readinessRows,
  };

  // ——— 2. Stammdaten: пары ключ-значение профиля ———
  const p = data.profile;
  const statusKey =
    p?.pq_status === "listed" ? "pqStatusListed" : p?.pq_status === "in_progress" ? "pqStatusInProgress" : "pqStatusNone";
  const stammdatenRows: Cell[][] = [
    [tt("pqLegalForm"), p?.legal_form ?? ""],
    [tt("pqHrRegistered"), p ? tt(p.hr_registered ? "yes" : "no") : ""],
    [tt("pqHrNumber"), p?.hr_number ?? ""],
    [tt("pqHrCourt"), p?.hr_court ?? ""],
    [tt("pqStreet"), p?.street ?? ""],
    [tt("pqPostalCode"), p?.postal_code ?? ""],
    [tt("pqCity"), p?.city ?? ""],
    [tt("pqHomepage"), p?.homepage ?? ""],
    [tt("pqBranches"), p?.branches.length ? p.branches.map((b) => `${b.street}, ${b.postal_code} ${b.city}`).join(" · ") : ""],
    [tt("pqContactName"), p?.contact_name ?? ""],
    [tt("pqContactFunction"), p?.contact_function ?? ""],
    [tt("phone"), p?.contact_phone ?? ""],
    [tt("email"), p?.contact_email ?? ""],
    [tt("pqClients"), p?.clients.length ? p.clients.join(", ") : ""],
    [tt("pqStatusLabel"), p ? tt(statusKey) : ""],
    [tt("pqNumberLabel"), p?.pq_number ?? ""],
    [tt("pqListedSince"), p?.pq_listed_since ?? ""],
  ];
  const stammdatenSheet: SheetSpec = {
    sheetName: tt("pqProfileTitle"),
    headers: [tt("exportMetric"), tt("exportValue")],
    rows: stammdatenRows,
  };

  // ——— 3. Personal: 7 категорий (+ unknown) × 3 года × (gesamt, KEP) ———
  const yearCols = (year: number) => [`${year} ${tt("pqGesamtCol")}`, `${year} ${tt("pqKepCol")}`];
  const personnelRow = (key: EmploymentType, label: string): Cell[] => [
    label,
    ...data.yearData.years.flatMap((year) => {
      const c = data.yearData.headcounts[year]?.[key] ?? { total: 0, kep: 0 };
      return [c.total, c.kep];
    }),
  ];
  const personnelRows: Cell[][] = HEADCOUNT_CATEGORIES.map(({ key, labelKey }) => personnelRow(key, tt(labelKey)));
  if (data.yearData.unknownCount > 0) {
    personnelRows.push(personnelRow("unknown", tt("pqUnknown")));
  }
  const personnelSheet: SheetSpec = {
    sheetName: tt("pqHeadcountTitle"),
    headers: [tt("name"), ...yearCols(y0), ...yearCols(y1), ...yearCols(y2)],
    rows: personnelRows,
  };

  // ——— 4. Fahrzeuge & Umsatz: bis/ab 3,5t + Umsätze по годам (€, целые) ———
  const vehicleRows: Cell[][] = [
    [tt("fleet"), "≤3.5t (N1+M1)", data.summary.vehicles.underThreshold],
    [tt("fleet"), ">3.5t (N2+N3)", data.summary.vehicles.over],
  ];
  for (const year of data.yearData.years) {
    const r = data.yearData.revenues[year];
    vehicleRows.push([tt("pqRevenueTitle"), `${year} ${tt("pqRevenueTotal")}`, euro(r?.total_cents)]);
    vehicleRows.push([tt("pqRevenueTitle"), `${year} ${tt("pqRevenueKep")}`, euro(r?.kep_cents)]);
  }
  const vehiclesSheet: SheetSpec = {
    sheetName: `${tt("fleet")} & ${tt("pqRevenueTitle")}`,
    headers: [tt("exportSection"), tt("exportMetric"), tt("exportValue")],
    rows: vehicleRows,
  };

  // ——— 5. Nachunternehmer: имя, адрес, обороты N-1/N ———
  const subRows: Cell[][] =
    data.yearData.subcontractors.length > 0
      ? data.yearData.subcontractors.map((s) => [
          s.name,
          s.address,
          euro(s.revenues[y1]),
          euro(s.revenues[y2]),
        ])
      : [[tt("pqNoSubcontractors"), "", "", ""]];
  const subcontractorsSheet: SheetSpec = {
    sheetName: tt("pqSubcontractorsTitle"),
    headers: [tt("pqSubName"), tt("pqSubAddress"), tFormat(loc, "pqSubRevenueYear", { year: y1 }), tFormat(loc, "pqSubRevenueYear", { year: y2 })],
    rows: subRows,
  };

  // ——— 6. Nachweise: тип (+label), цикл, ausgestellt, gültig bis, Status ———
  const nachweiseRows: Cell[][] = data.nachweise.map((n) => [
    `${tt(PQ_DOC_NAME_KEY[n.docType])}${n.label ? ` (${n.label})` : ""}`,
    tt(CYCLE_KEY[NACHWEIS_RULES[n.docType].cycle]),
    n.issuedOn ?? "",
    n.validUntil ?? "",
    tt(STATUS_KEY[n.status]),
  ]);
  const nachweiseSheet: SheetSpec = {
    sheetName: tt("pqDocumentsTitle"),
    headers: [tt("name"), tt("pqCycleLabel"), tt("pqDocIssuedOn"), tt("pqDocValidUntilLabel"), tt("status")],
    rows: nachweiseRows,
  };

  // ——— 7. Fahrer: Ausweis total/ok/missing + пофамильно + покрытие § 2a-Hinweis ———
  const driversRows: Cell[][] = [
    [tt("exportTotal"), data.summary.drivers.total],
    [tt("pqAusweisOk"), data.summary.drivers.withAusweis],
    [tt("pqAusweisMissing"), data.summary.drivers.missing.length],
  ];
  for (const d of data.summary.drivers.missing) {
    driversRows.push([d.name.replace(/[\r\n]+/g, " "), d.reason]);
  }
  if (data.noticesCoverage) {
    driversRows.push([
      tt("pqNoticesSection"),
      tFormat(loc, "pqNoticesCount", { done: data.noticesCoverage.notified, total: data.noticesCoverage.drivers }),
    ]);
  }
  const driversSheet: SheetSpec = {
    sheetName: tt("pqDrivers"),
    headers: [tt("exportMetric"), tt("exportValue")],
    rows: driversRows,
  };

  const buffer = await buildWorkbook({
    sheets: [
      readinessSheet,
      stammdatenSheet,
      personnelSheet,
      vehiclesSheet,
      subcontractorsSheet,
      nachweiseSheet,
      driversSheet,
    ],
  });
  return xlsxResponse(buffer, `pqkep-report-${data.generatedAt}.xlsx`);
}
