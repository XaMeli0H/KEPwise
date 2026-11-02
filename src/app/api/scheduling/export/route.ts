import { getSessionContext } from "@/lib/auth/session";
import { readAll } from "@/lib/supabase/paged";
import { sendSheets, withEmptyNote } from "@/lib/export/send";
import { overlapsPdfYear, parseExportFormat, pdfYearEnd, pdfYearStart } from "@/lib/export/format";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { formatDate, todayIn } from "@/lib/i18n/datetime";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { groupExportRowsByEmployee, schedulingExportRows, type LeaveRow, type SickRow } from "@/lib/scheduling/export-rows";
import { depotLabel } from "@/lib/auth/active-org";
import { holidaysByOrg } from "@/lib/scheduling/holidays";
import { workdaysInclusive } from "@/lib/scheduling/vacation";
import type { PdfSheet } from "@/lib/export/pdf-table";

// Доступ — право scheduling или «Отчёты»: читатель и журнал выгрузки выбирает
// beginReportExport (спек досье § 4, § 9). Больничные по праву «Отчёты» входят
// (решение 12), провайдеру — никогда (038): правило в schedulingExportRows.
//
// «Все локации» (07.10): отпуска и больничные всех депо из `start.orgIds` (по праву
// «Планирование» или «Отчёты» — из сессии, не из запроса), первой колонкой — ТЕКУЩАЯ
// локация сотрудника: у переехавшего строки отсутствий переписаны на новое депо.
//
// 02.11 (просьба коллеги): строки идут по сотруднику, а не вперемешку по датам; колонка
// «Дни» — рабочие дни периода тем же правилом, что остаток отпуска (неделя фирмы,
// праздники земли локации сотрудника). PDF — блок на человека с итогом по видам.
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const format = parseExportFormat(params.get("format"));
  // «Открыть» (02.11): тот же PDF, та же запись в журнале, но во вкладке, не файлом.
  const inline = format === "pdf" && params.get("view") === "1";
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
  // День выгрузки — в поясе фирмы: ночью по Берлину UTC-дата была бы вчерашней.
  const today = todayIn(session.organization.timezone);
  const withLoc = orgIds.length > 1;
  const head = t(locale, "depotHead");
  const locName = new Map(session.depots.map((d) => [d.id, depotLabel(d, head)]));

  // Дни — как в остатке отпуска: неделя фирмы и праздники земли локации сотрудника
  // (`holidaysByOrg`: своя земля депо, иначе компании). Годы — по самим периодам, чтобы
  // Excel «за всё время» считал прошлые годы теми же праздниками.
  // Открытый больничный (`ends_on` null — ещё болеет) считается по сегодняшний день.
  const allRows = [...(leaves ?? []), ...(sick ?? [])] as { starts_on: string; ends_on: string | null }[];
  const yearNow = Number(today.slice(0, 4));
  const years = allRows.flatMap((r) => [Number(r.starts_on.slice(0, 4)), Number((r.ends_on ?? today).slice(0, 4))]).filter(Number.isFinite);
  const holidays = holidaysByOrg(
    orgIds,
    session.depots,
    session.company,
    years.length ? Math.min(...years) : yearNow,
    years.length ? Math.max(...years) : yearNow,
  );
  const orgOf = new Map((employees ?? []).map((e) => [e.id as string, e.organization_id as string]));
  const week = session.company?.vacation_week ?? "mon_fri";
  const days = (employeeId: string, from: string, to: string | null) =>
    workdaysInclusive(from, to ?? today, week, holidays.get(orgOf.get(employeeId) ?? "") ?? new Map());

  const rows = schedulingExportRows({
    leaves: (leaves ?? []) as LeaveRow[],
    sick: (sick ?? []) as SickRow[],
    names: new Map((employees ?? []).map((e) => [e.id as string, e.full_name as string])),
    isProvider: session.isPlatformAdmin,
    tr: (k) => t(locale, k),
    days,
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
    t(locale, "exportDaysColumn"),
    t(locale, "status"),
  ];

  // PDF — отсутствия, пересекающие текущий год с 1 января по 31 декабря: план
  // отпусков на год вперёд бухгалтеру нужен, и подпись периода говорит ровно это
  // (/qa 02.10). Строка-пометка без дат («больничные провайдеру не видны») —
  // остаётся. Excel и CSV — за всё время.
  const since = format === "pdf" ? pdfYearStart(today) : null;
  const from = withLoc ? 3 : 2;
  const sheetRows = since ? rows.filter((r) => overlapsPdfYear(r[from] as string, r[from + 1] as string, today)) : rows;
  const sheet = withEmptyNote({ sheetName: t(locale, "scheduling"), headers, rows: sheetRows }, t(locale, "exportEmpty"));

  // PDF — блок на сотрудника: имя (и локация) в заголовке, итог дней по видам, таблица
  // без имени. Пометка провайдера — над таблицей, не строкой. Пусто — обычный лист с пометкой.
  let pdfSheets: PdfSheet[] | undefined;
  const day = (iso: string | null) => (iso ? formatDate(`${iso}T12:00:00Z`, "UTC", locale) : "");
  if (format === "pdf" && sheetRows.length > 0) {
    const providerNote = t(locale, "sickProviderBlocked");
    const groups = groupExportRowsByEmployee(sheetRows, { withLoc, skipFirstCell: providerNote });
    const daysNote = t(locale, "absenceExportDaysNote");
    const daysShort = t(locale, "daysShort");
    pdfSheets = [
      {
        sheetName: sheet.sheetName,
        headers: headers.slice(withLoc ? 2 : 1),
        rows: [],
        note: session.isPlatformAdmin ? `${providerNote} ${daysNote}` : daysNote,
        groups: groups.map((g) => ({
          title: g.title,
          // «Отпуск: 20 дн. · Больничный: 4 дн.» — без единицы число читалось как номер (02.11).
          summary: g.summary.map(([kind, n]) => `${kind}: ${n} ${daysShort}`).join(" · "),
          // Даты в PDF — как на бумаге («28.10.2026»); в Excel остаются ISO для фильтра и сортировки.
          rows: g.rows.map((r) => r.map((c, i) => (i === 1 || i === 2 ? day(c as string | null) : c))),
        })),
      },
    ];
  }
  return sendSheets({
    sheets: [sheet],
    pdfSheets,
    inline,
    format,
    file: {
      what: t(locale, "rptAbsencesExport"),
      company: fileCompanyLabel(session, orgIds),
      ...(since ? { period: { from: since, to: pdfYearEnd(today) } } : { date: today }),
    },
    locale,
  });
}
