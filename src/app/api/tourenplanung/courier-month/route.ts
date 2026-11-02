// GET /api/tourenplanung/courier-month?month=YYYY-MM[&format=pdf|xlsx] — месячный лист курьеров FLEX.
// Тот же расчёт, что у экрана «Лист → Месяц», только для файла наружу: больничный — «A»,
// заметки дней отсутствия не идут (спек 2026-10-11-flex-courier-day-plan, § 6.4).
// Доступ — право scheduling или «Отчёты»; читатель и журнал выгрузки — beginReportExport.
import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth/session";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { formatDateTime, todayIn } from "@/lib/i18n/datetime";
import { t, tFormat } from "@/lib/i18n/messages";
import { monthDates } from "@/lib/fleet-usage/calendar";
import { resolveFederalState } from "@/lib/scheduling/holidays";
import { contentDisposition, exportFileName, fileCompanyLabel } from "@/lib/export/file-name";
import { pdfResponse } from "@/lib/export/pdf-table";
import { buildCourierMonth } from "@/lib/tourenplanung/courier-month";
import { loadCourierPeriod } from "@/lib/tourenplanung/courier-load";
import { buildCourierMonthPdf } from "@/lib/tourenplanung/courier-month-pdf";
import { buildCourierMonthWorkbook, exportFileNotes, exportHidesNotes, monthTitleDe, reportMonthOf, whereDe, withoutNotes } from "@/lib/tourenplanung/courier-month-file";

export async function GET(req: Request) {
  const session = await getSessionContext();
  if (!session) return new NextResponse("Unauthorized", { status: 401 });
  if (!session.organization) return new NextResponse("Forbidden", { status: 403 });
  const org = session.organization;
  const today = todayIn(org.timezone);
  const params = new URL(req.url).searchParams;
  // Без месяца, с мусором или далеко в будущем — прошлый: отчёт сдают за закрытый месяц.
  const month = reportMonthOf(params.get("month"), today);
  const format = params.get("format") === "pdf" ? "pdf" : "xlsx";
  const start = await beginReportExport(session, {
    module: "scheduling",
    report: "courier_month_export",
    details: { format, month },
  });
  if (!start.ok) return start.response;
  // Два разных замка. Больничные и пометка о них в файле — только про платформенный аккаунт.
  // Заметки и вписанные руками названия мест — шире: ещё и тому, кого читает сервисный ключ
  // (право «Отчёты» без `scheduling`), потому что политика таблицы ему заметок не показала бы.
  const platform = session.isPlatformAdmin;
  const noNotes = exportHidesNotes({ platform, reader: start.reader });

  const dates = monthDates(month);
  const vacationWeek = session.company?.vacation_week ?? org.vacation_week ?? "mon_fri";

  // Читать только start.db: у человека с правом «Отчёты» без `scheduling` это сервисный
  // читатель, а его собственный клиент под RLS вернул бы ноль строк со статусом 200.
  // hideSick — второй замок для платформенного аккаунта (038, ст. 9 DSGVO).
  const period = await loadCourierPeriod(
    start.db,
    { id: start.orgId, timezone: org.timezone, parent_id: org.parent_id },
    dates,
    today,
    { week: vacationWeek, state: resolveFederalState(org, session.company), hideSick: platform },
  );
  const built = buildCourierMonth(period.days, {
    dates,
    workdays: period.workdays,
    today,
    trackingFrom: period.trackingFrom,
    external: true,
    where: whereDe,
  });
  // Платформенный аккаунт: больничные уже вырезаны, и день болезни для расчёта обычный — правило
  // «заметки отсутствия не идут» к нему не применимо. Заметок в его файле нет вовсе, а место,
  // вписанное руками, подписано «anderer Ort». То же получает человек только с «Отчётами».
  const sheet = noNotes ? withoutNotes(built, t("de", "cdPlaceHidden")) : built;
  // Урезанный файл говорит о себе сам: платформенному аккаунту — про больничные, человеку только
  // с «Отчётами» — что заметок нет и кто выгрузит полный. Подписи немецкие: файл уходит наружу.
  const noteText = {
    sick: t("de", "sickProviderBlocked"),
    noNotes: tFormat("de", "cmFileNoNotes", { module: t("de", "scheduling") }),
  };
  const notes = exportFileNotes({ platform, reader: start.reader }).map((kind) => noteText[kind]);

  const input = {
    title: `Kuriere FLEX · ${monthTitleDe(month)}`,
    company: session.company?.name ?? org.name,
    location: org.parent_id ? org.name : (org.location_name ?? ""),
    // «11.10.2026, 14:30» → «11.10.2026 14:30»; прошлые дни правятся без срока, по штампу видно, какой файл ушёл.
    stand: formatDateTime(new Date().toISOString(), org.timezone, "de").replace(", ", " "),
    sheet,
    notes,
  };
  const fileOf = (ext: string) =>
    exportFileName({ what: "Kuriere FLEX", company: fileCompanyLabel(session), label: month, ext });

  if (format === "pdf") return pdfResponse(await buildCourierMonthPdf(input), contentDisposition(fileOf("pdf"), { inline: params.get("view") === "1" }));

  const buf = await buildCourierMonthWorkbook(input);
  return new NextResponse(buf as ArrayBuffer, {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": contentDisposition(fileOf("xlsx")),
      "cache-control": "private, no-store",
    },
  });
}
