// «Заправки за период» в Excel или CSV: лист заправок, лист итогов по продуктам и
// отдельный лист аннулированного (спек § 4.5, решение 55).
//
// Доступ — право fuel или «Отчёты»; читателя (сессия или сервисный ключ) и журнал
// выгрузки выбирает beginReportExport. Нет журнала — нет файла.
//
// Без параметров — текущий период счёта: ссылка со страницы «Заправки» отдаёт то, что
// сейчас на экране. Общий экран выгрузок (/reports/fuel) передаёт период, язык документа,
// формат и галочку имён (решения 54, 47): по умолчанию в файле «Водитель 1…N».
import { exportInline } from "@/lib/export/format";
import { getSessionContext } from "@/lib/auth/session";
import { beginReportExport, type ReportDb } from "@/lib/reports/export-db-server";
import { createPeople } from "@/lib/reports/people";
import { sendSheets, withEmptyNote } from "@/lib/export/send";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { readAll } from "@/lib/supabase/paged";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatDateTime, todayIn } from "@/lib/i18n/datetime";
import { parseFuelExportRequest } from "@/lib/fuel-audit/export-request";
import { getTransactionsWith } from "@/lib/fuel-audit/query";
import { summarize } from "@/lib/fuel-audit/totals";
import { productTotalsSheet, transactionSheet, voidedTotalsSheet } from "@/lib/fuel-audit/export-rows";
import type { PersonRow } from "@/lib/reports/people";
import { companyLabels } from "@/lib/fuel-audit/company-labels";
import { fuelExportScope, inScope, scopeSubjects } from "@/lib/fuel-audit/export-scope-server";

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });

  const tz = session.organization.timezone;
  // «Сегодня» — в поясе фирмы: под утро по Берлину UTC-дата уехала бы на прошлый период счёта.
  const params = new URL(request.url).searchParams;
  const { period, locale, format, showNames } = parseFuelExportRequest(
    params,
    resolveLocale(session.profile?.locale),
    todayIn(tz),
  );

  const start = await beginReportExport(session, {
    module: "fuel",
    report: "fuel_transactions_export",
    details: { format, from: period.from, to: period.to, documentLocale: locale, names: showNames },
  });
  if (!start.ok) return start.response;

  const all = await getTransactionsWith(start.db, start.orgId, period);
  // Топливо общее на фирму (230), но открывает его право «Топливо». Кто выгружает по
  // одному праву «Отчёты», получает заправки только машин и карт своих локаций — как
  // любую выгрузку модуля по этому праву.
  const rows = start.reader === "service"
    ? await (async () => {
        const subjects = await scopeSubjects(await fuelExportScope(session, start.reader));
        return all.filter((r) => inScope(subjects, r));
      })()
    : all;

  // Сотрудники нужны только ради обезличивания: удалённый по ст. 17 DSGVO обезличен
  // всегда, остальные — «Водитель N», пока галочка снята.
  const employeeIds = [...new Set(rows.map((r) => r.employee_id).filter((id): id is string => Boolean(id)))];
  const people = createPeople(
    employeeIds.length ? await loadPeople(start.db, start.orgId, employeeIds) : [],
    {
      showNames,
      driverWord: t(locale, "rptWordDriver"),
      deletedWord: t(locale, "rptWordDeleted"),
      unknownWord: "",
    },
  );

  const labels = {
    t: (key: string) => t(locale, key),
    formatDateTime: (iso: string) => formatDateTime(iso, tz, locale),
    person: (employeeId: string | null) => people.name(employeeId),
  };

  return sendSheets({
    sheets: [
      {
        sheetName: t(locale, "fuelExportSheetTransactions"),
        ...withEmptyNote(transactionSheet(rows, labels), t(locale, "fuelExportEmpty")),
      },
      { sheetName: t(locale, "fuelExportSheetTotals"), ...productTotalsSheet(summarize(rows), labels) },
      // Аннулированные стоят вне всех сумм, а в счёте провайдера они есть — без этого
      // листа разницу «по строкам − по счёту» из файла нечем объяснить (решение 55).
      { sheetName: t(locale, "fuelExportSheetVoided"), ...voidedTotalsSheet(rows, labels) },
    ],
    format,
    inline: exportInline(params, format),
    // «Что» — на языке документа, фирма — с депо, период — датами (спек § 2).
    file: { what: t(locale, "fileNameFuelTransactions"), company: fileCompanyLabel(session, "company"), period },
    locale,
  });
}

/**
 * Имена и признак удаления по ст. 17 DSGVO — по идентификаторам строк периода. Заправки
 * общие на фирму (230): водитель депо в этой локации не читается — его дочитывает функция
 * компании `fuel_company_labels` (только сотрудники, на которых ссылаются заправки фирмы).
 * Без этого его строка в файле стояла бы без водителя, как будто его нет.
 */
async function loadPeople(db: ReportDb, orgId: string, ids: string[]): Promise<PersonRow[]> {
  const { data, error } = await readAll<PersonRow>((from, to) =>
    db
      .from("employees")
      .select("id, full_name, archive_reason")
      .eq("organization_id", orgId)
      .in("id", ids)
      .order("id")
      .range(from, to),
  );
  if (error) throw new Error(`fuel-transactions export people: ${error.message}`);
  const known = new Set(data.map((p) => p.id));
  const rest = await companyLabels(db, orgId, { employees: ids.filter((id) => !known.has(id)) });
  return [...data, ...[...rest.employees.values()].map((e) => ({ id: e.id, full_name: e.full_name, archive_reason: e.archive_reason }))];
}
