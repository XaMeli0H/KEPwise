// GET /api/tourenplanung/export?week=YYYY-MM-DD[&format=pdf] — лист недели в Excel или PDF.
// Тот же расчёт, что у экрана «Лист». Доступ — право scheduling или «Отчёты»
// (читатель и журнал выгрузки — beginReportExport, спек досье § 4, § 9).
import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth/session";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { todayIn } from "@/lib/i18n/datetime";
import { t, tFormat } from "@/lib/i18n/messages";
import { buildSheet, flexPoolLabel, stammLabel, workdayCourierDays } from "@/lib/tourenplanung/sheet";
import { loadCourierPeriod } from "@/lib/tourenplanung/courier-load";
import { resolveFederalState } from "@/lib/scheduling/holidays";
import { isoWeekNumber, resolveWeek, weekDays, weekFileLabel } from "@/lib/tourenplanung/week";
import { contentDisposition, exportFileName, fileCompanyLabel } from "@/lib/export/file-name";
import { dayIndexLabel, dayNum } from "@/lib/tourenplanung/format";
import { buildSheetsPdf, pdfResponse, type PdfCell } from "@/lib/export/pdf-table";
import { pdfPoolRows } from "@/lib/tourenplanung/sheet-pdf";

const REASON_DE: Record<string, string> = { vacation: "Urlaub", unpaid: "unbezahlt", parental: "Elternzeit", other: "abwesend", sick: "krank" };

export async function GET(req: Request) {
  const session = await getSessionContext();
  if (!session) return new NextResponse("Unauthorized", { status: 401 });
  if (!session.organization) return new NextResponse("Forbidden", { status: 403 });
  const org = session.organization;
  const today = todayIn(org.timezone);
  const vacationWeek = session.company?.vacation_week ?? org.vacation_week ?? "mon_fri";
  const params = new URL(req.url).searchParams;
  const week = resolveWeek(params.get("week") ?? undefined, today, vacationWeek);
  const format = params.get("format") === "pdf" ? "pdf" : "xlsx";
  const days = weekDays(week, vacationWeek);
  const start = await beginReportExport(session, {
    module: "scheduling",
    report: "tourenplanung_export",
    details: { format, week },
  });
  if (!start.ok) return start.response;
  // Больничные провайдеру не отдаются никогда (038, ст. 9 DSGVO). Сейчас его читатель —
  // обычный клиент и RLS их не вернёт; hideSick — второй замок на случай смены читателя.
  // Дни курьеров нужны пулу «Flex»: без них лист писал бы «frei» тому, кто эти дни в другом депо.
  const period = await loadCourierPeriod(
    start.db,
    { id: start.orgId, timezone: org.timezone, parent_id: org.parent_id },
    days,
    today,
    { week: vacationWeek, state: resolveFederalState(org, session.company), hideSick: session.isPlatformAdmin },
  );
  // Только рабочие дни фирмы, как на экране: праздник не «offen» (см. workdayCourierDays).
  const sheet = buildSheet(period.board, workdayCourierDays(period.days, period.workdays));
  const dl = (idx: number[]) => dayIndexLabel(idx, days, "de");
  const kw = isoWeekNumber(week);

  const fileOf = (ext: string) =>
    exportFileName({ what: t("de", "tpTitle"), company: fileCompanyLabel(session), label: weekFileLabel(week), ext });

  if (format === "pdf") {
    // Тот же лист, что в Excel: красная ячейка — Stammfahrer отсутствует, зачёркнут —
    // ушёл на всю неделю. Пулы — отдельной таблицей, а не седьмой колонкой: на
    // бумаге склейка «строка тура + чужой пул» читалась бы как одно целое.
    const rows: PdfCell[][] = sheet.rows.map((r) => {
      const stamm = stammLabel(r, dl);
      const absent = r.absent_days.length > 0 || r.gone_days.length > 0;
      return [
        `${r.tour_number}${r.zone ? ` (${r.zone})` : ""}`,
        r.vehicle_label ?? "",
        absent ? { text: stamm.text, tone: "alert", strike: stamm.struck } : stamm.text,
        r.ersatz.map((e) => `${e.name} ${dl(e.days)}${e.struck ? " ✗" : ""}`).join("; "),
        r.start_ab != null ? dl([r.start_ab]) : "",
        r.interns.join(", "),
      ];
    });
    const pools: PdfCell[][] = pdfPoolRows(sheet.pools, dl);
    // Туров нет — строка-объяснение, а не таблица из одних заголовков (/qa 02.10).
    if (!rows.length) rows.push([t("de", "tpNoToursOps"), "", "", "", "", ""]);
    const note = session.isPlatformAdmin ? t("de", "sickProviderBlocked") : undefined;
    const buffer = await buildSheetsPdf({
      // С годом: лист «KW 1» на стыке лет иначе неотличим от прошлогоднего (/qa 02.10).
      title: `Tourenplanung ${weekFileLabel(week)}`,
      company: fileCompanyLabel(session),
      when: `${dayNum(days[0], "de")}–${dayNum(days[days.length - 1], "de")}`,
      sheets: [
        { sheetName: `KW ${kw}`, headers: ["Tournummer", "Auto", "Stammfahrer", "Ersatzfahrer", "Start ab", "Praktikant"], rows, note },
        { sheetName: "Abwesend · Flex · Praktikanten", headers: ["", "Name"], rows: pools, note },
      ],
      pageLabel: (n, total) => tFormat("de", "rptPageOf", { n, total }),
    });
    return pdfResponse(buffer, contentDisposition(fileOf("pdf"), { inline: params.get("view") === "1" }));
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = "KEPwise";
  const ws = wb.addWorksheet(`KW ${kw}`);
  ws.addRow([`Tourenplanung ${weekFileLabel(week)} · ${dayNum(days[0], "de")}–${dayNum(days[days.length - 1], "de")} · ${session.company?.name ?? org.name}`]);
  ws.getRow(1).font = { bold: true, size: 12 };
  // Платформенный аккаунт: больничных в выгрузке нет (RLS, ст. 9 DSGVO) — файл говорит об этом сам.
  if (session.isPlatformAdmin) ws.addRow([t("de", "sickProviderBlocked")]).font = { italic: true, size: 9 };
  const header = ws.addRow(["Tournummer", "Auto", "Stammfahrer", "Ersatzfahrer", "Start ab", "Praktikant", "Abwesend"]);
  header.font = { bold: true };
  // Туров нет — объясняем словами, как экран (/qa 02.10).
  if (!sheet.rows.length) ws.addRow([t("de", "tpNoToursOps")]).font = { italic: true };
  const pools = [
    "Urlaub / Krank",
    ...sheet.pools.absent.map((a) => `${a.name} (${REASON_DE[a.reason]} ${dl(a.days)})`),
    "",
    "Flex",
    ...sheet.pools.flex.map((f) => `${f.name} (${flexPoolLabel(f, dl)})`),
    "",
    "Praktikanten",
    ...sheet.pools.interns.map((i) => `${i.name}${i.with ? ` (mit ${i.with}` : " (ohne Fahrer"}${i.days.length ? ` ${dl(i.days)}` : ""})`),
  ];
  const n = Math.max(sheet.rows.length, pools.length);
  for (let i = 0; i < n; i++) {
    const r = sheet.rows[i];
    const row = ws.addRow(
      r
        ? [
            `${r.tour_number}${r.zone ? ` (${r.zone})` : ""}`,
            r.vehicle_label ?? "",
            stammLabel(r, dl).text,
            r.ersatz.map((e) => `${e.name} ${dl(e.days)}${e.struck ? " ✗" : ""}`).join("; "),
            r.start_ab != null ? dl([r.start_ab]) : "",
            r.interns.join(", "),
            pools[i] ?? "",
          ]
        : ["", "", "", "", "", "", pools[i] ?? ""],
    );
    if (r && (r.absent_days.length || r.gone_days.length)) {
      row.getCell(3).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE53935" } };
      // Ушедший на всю неделю — зачёркнут: водителем этой недели он не напечатан.
      row.getCell(3).font = { color: { argb: "FFFFFFFF" }, strike: stammLabel(r, dl).struck };
    }
    if (pools[i] && ["Urlaub / Krank", "Flex", "Praktikanten"].includes(pools[i])) row.getCell(7).font = { bold: true };
  }
  ws.columns = [{ width: 16 }, { width: 8 }, { width: 26 }, { width: 30 }, { width: 10 }, { width: 22 }, { width: 34 }];
  ws.eachRow((row, i) => {
    if (i === 1) return;
    row.eachCell((cell) => {
      cell.border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    });
  });
  const buf = await wb.xlsx.writeBuffer();
  return new NextResponse(buf as ArrayBuffer, {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      // Лист немецкий — и «что» немецкое; вместо даты — неделя: «KW 40 2026» (спек § 2).
      "content-disposition": contentDisposition(fileOf("xlsx")),
      "cache-control": "private, no-store",
    },
  });
}
