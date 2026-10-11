// «Аудит за период» в Excel или CSV: лист находок и лист итогов по правилам (решение 54).
//
// Доступ — право fuel или «Отчёты»; читателя (сессия или сервисный ключ) и журнал выгрузки
// выбирает beginReportExport. Нет журнала — нет файла.
//
// Код правила в файл не попадает (решения 24, 35) — только название из словаря на языке
// документа. Имена водителей по умолчанию ВЫКЛЮЧЕНЫ (решение 47): находки и рейтинг —
// оценка поведения (BetrVG § 87 (1) 6, ст. 5 DSGVO), а файл наружу не отзывается.
import { getSessionContext } from "@/lib/auth/session";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { createPeople } from "@/lib/reports/people";
import { sendSheets, withEmptyNote } from "@/lib/export/send";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate, formatDateTime, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { parseFuelExportRequest } from "@/lib/fuel-audit/export-request";
import { loadAuditExport } from "@/lib/fuel-audit/audit-export-server";
import { findingSheet, ruleTotalsSheet } from "@/lib/fuel-audit/audit-export-rows";
import { sortFindings } from "@/lib/fuel-audit/findings-query";
import { fuelExportScope, inScope, scopeSubjects } from "@/lib/fuel-audit/export-scope-server";

/** Месяц находки и, если он закрыт, кто и когда закрыл (спек § 6 «Отчёты»). */
function monthColumns(data: Awaited<ReturnType<typeof loadAuditExport>>, findingId: string) {
  const month = data.monthByFinding.get(findingId) ?? null;
  const closed = month ? data.monthClosed.get(month) : undefined;
  return { month, monthClosedBy: closed?.by ?? null, monthClosedAt: closed?.at ?? null };
}

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });

  const tz = session.organization.timezone;
  const params = parseFuelExportRequest(
    new URL(request.url).searchParams,
    resolveLocale(session.profile?.locale),
    todayIn(tz),
  );
  const { period, locale, format, showNames } = params;

  const start = await beginReportExport(session, {
    module: "fuel",
    report: "fuel_audit_export",
    // «С именами или без» — часть доказательства того, что ушло наружу (HGB, ст. 5 DSGVO).
    details: { format, from: period.from, to: period.to, documentLocale: locale, names: showNames },
  });
  if (!start.ok) return start.response;

  // По одному праву «Отчёты» — только находки машин и карт своих локаций (см. выгрузку
  // заправок): общее топливо фирмы открывает право «Топливо», не «Отчёты». Граница уходит В
  // загрузку: по отобранным находкам читаются и заправки, и месяцы, а имя закрывшего месяц
  // такому читателю в файл не идёт (месяц и дата закрытия остаются).
  const subjects = start.reader === "service"
    ? await scopeSubjects(await fuelExportScope(session, start.reader))
    : null;
  const data = await loadAuditExport(
    start.db, start.orgId, period, tz,
    subjects ? { keep: (f) => inScope(subjects, f), closerNames: false } : {},
  );
  const people = createPeople(data.people, {
    showNames,
    driverWord: t(locale, "rptWordDriver"),
    deletedWord: t(locale, "rptWordDeleted"),
    unknownWord: "",
  });

  const labels = {
    t: (key: string) => t(locale, key),
    tf: (key: string, values: Record<string, string>) => tFormat(locale, key, values),
    fmt: {
      num: (value: number, digits = 0) => formatNumber(value, locale, digits),
      // Календарная дата: полдень UTC, иначе пояс сдвинул бы её на сутки.
      date: (iso: string) => (iso ? formatDate(`${iso.slice(0, 10)}T12:00:00Z`, tz, locale) : ""),
      dateTime: (iso: string) => (iso ? formatDateTime(iso, tz, locale) : ""),
      label: (key: string) => t(locale, key),
    },
  };

  const rows = sortFindings(data.findings).map((finding) => ({
    finding,
    vehicle: finding.vehicle_id ? (data.vehicles.get(finding.vehicle_id) ?? null) : null,
    card: finding.card_id ? (data.cards.get(finding.card_id) ?? null) : null,
    driver: people.name(data.driverByFinding.get(finding.id) ?? null),
    ...monthColumns(data, finding.id),
  }));

  return sendSheets({
    sheets: [
      {
        sheetName: t(locale, "fuelExportSheetFindings"),
        ...withEmptyNote(findingSheet(rows, labels), t(locale, "fuelExportEmpty")),
      },
      {
        sheetName: t(locale, "fuelExportSheetRules"),
        ...withEmptyNote(ruleTotalsSheet(data.findings, labels), t(locale, "fuelExportEmpty")),
      },
    ],
    format,
    // «Что» — на языке документа, фирма — с депо, период — датами (спек § 2).
    file: { what: t(locale, "fileNameFuelAudit"), company: fileCompanyLabel(session, "company"), period },
    locale,
  });
}
