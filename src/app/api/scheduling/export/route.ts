import { getSessionContext } from "@/lib/auth/session";
import { readAll } from "@/lib/supabase/paged";
import { sendSheets, withEmptyNote } from "@/lib/export/send";
import { overlapsPdfYear, parseExportFormat, pdfYearEnd, pdfYearStart } from "@/lib/export/format";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { todayIn } from "@/lib/i18n/datetime";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { schedulingExportRows, type LeaveRow, type SickRow } from "@/lib/scheduling/export-rows";
import { depotLabel } from "@/lib/auth/active-org";

// Доступ — право scheduling или «Отчёты»: читатель и журнал выгрузки выбирает
// beginReportExport (спек досье § 4, § 9). Больничные по праву «Отчёты» входят
// (решение 12), провайдеру — никогда (038): правило в schedulingExportRows.
//
// «Все локации» (07.10): отпуска и больничные всех депо из `start.orgIds` (по праву
// «Планирование» или «Отчёты» — из сессии, не из запроса), первой колонкой — ТЕКУЩАЯ
// локация сотрудника: у переехавшего строки отсутствий переписаны на новое депо.
export async function GET(req: Request) {
  const format = parseExportFormat(new URL(req.url).searchParams.get("format"));
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });
  const start = await beginReportExport(session, {
    module: "scheduling",
    report: "scheduling_export",
    details: { format },
    allScope: true,
  });
  if (!start.ok) return start.response;

  const locale = resolveLocale(session.profile?.locale);
  const { db, orgIds } = start;

  // Отпуска и больничные — растущие таблицы: читаем страницами, иначе PostgREST
  // молча отдаст первую тысячу, и файл для расчёта зарплаты уйдёт неполным,
  // выглядя целым (прогон 11.09: потеряны отпуска 290 сотрудников из 322).
  // Сотрудники — тоже страницами: у сервисного ключа нет потолка RLS, а фирма на
  // тысячу с лишним человек иначе получила бы «—» вместо имён.
  const [{ data: employees }, { data: leaves }, { data: sick }] = await Promise.all([
    readAll((from, to) =>
      db
        .from("employees")
        .select("id, full_name, organization_id")
        .in("organization_id", orgIds)
        .order("id")
        .range(from, to),
    ),
    readAll((from, to) =>
      db
        .from("leaves")
        .select("employee_id, leave_type, starts_on, ends_on, status")
        .in("organization_id", orgIds)
        .order("starts_on")
        .order("id")
        .range(from, to),
    ),
    readAll((from, to) =>
      db
        .from("sick_leaves")
        .select("employee_id, starts_on, ends_on")
        .in("organization_id", orgIds)
        .order("starts_on")
        .order("id")
        .range(from, to),
    ),
  ]);

  // Колонка локации — только когда в файле больше одной: в обычном режиме лист прежний.
  const withLoc = orgIds.length > 1;
  const head = t(locale, "depotHead");
  const locName = new Map(session.depots.map((d) => [d.id, depotLabel(d, head)]));
  const rows = schedulingExportRows({
    leaves: (leaves ?? []) as LeaveRow[],
    sick: (sick ?? []) as SickRow[],
    names: new Map((employees ?? []).map((e) => [e.id as string, e.full_name as string])),
    isProvider: session.isPlatformAdmin,
    tr: (k) => t(locale, k),
    location: withLoc
      ? new Map((employees ?? []).map((e) => [e.id as string, locName.get(e.organization_id as string) ?? ""]))
      : undefined,
  });

  const headers = [
    ...(withLoc ? [t(locale, "allLocAbsenceColumn")] : []),
    t(locale, "name"),
    t(locale, "leaveType"),
    t(locale, "leaveFrom"),
    t(locale, "leaveUntil"),
    t(locale, "status"),
  ];

  // PDF — отсутствия, пересекающие текущий год с 1 января по 31 декабря: план
  // отпусков на год вперёд бухгалтеру нужен, и подпись периода говорит ровно это
  // (/qa 02.10). Строка-пометка без дат («больничные провайдеру не видны») —
  // остаётся. Excel и CSV — за всё время.
  const today = todayIn(session.organization.timezone);
  const since = format === "pdf" ? pdfYearStart(today) : null;
  const from = withLoc ? 3 : 2;
  const sheetRows = since ? rows.filter((r) => overlapsPdfYear(r[from] as string, r[from + 1] as string, today)) : rows;
  return sendSheets({
    sheets: [withEmptyNote({ sheetName: t(locale, "scheduling"), headers, rows: sheetRows }, t(locale, "exportEmpty"))],
    format,
    file: {
      what: t(locale, "rptAbsencesExport"),
      company: fileCompanyLabel(session, orgIds),
      // День выгрузки — в поясе фирмы: ночью по Берлину UTC-дата была бы вчерашней.
      ...(since ? { period: { from: since, to: pdfYearEnd(today) } } : { date: today }),
    },
    locale,
  });
}
