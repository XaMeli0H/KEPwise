// GET /api/tourenplanung/export?week=YYYY-MM-DD — лист недели в Excel.
// Тот же расчёт, что у экрана «Лист». Доступ — право scheduling или «Отчёты»
// (читатель и журнал выгрузки — beginReportExport, спек досье § 4, § 9).
import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth/session";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { todayIn } from "@/lib/i18n/datetime";
import { t } from "@/lib/i18n/messages";
import { buildBoard } from "@/lib/tourenplanung/board";
import { buildSheet, stammLabel } from "@/lib/tourenplanung/sheet";
import { loadWeek } from "@/lib/tourenplanung/load";
import { isoWeekNumber, resolveWeek, weekDays } from "@/lib/tourenplanung/week";
import { dayIndexLabel, dayNum } from "@/lib/tourenplanung/format";

const REASON_DE: Record<string, string> = { vacation: "Urlaub", unpaid: "unbezahlt", other: "abwesend", sick: "krank" };

export async function GET(req: Request) {
  const session = await getSessionContext();
  if (!session) return new NextResponse("Unauthorized", { status: 401 });
  if (!session.organization) return new NextResponse("Forbidden", { status: 403 });
  const org = session.organization;
  const today = todayIn(org.timezone);
  const vacationWeek = session.company?.vacation_week ?? org.vacation_week ?? "mon_fri";
  const week = resolveWeek(new URL(req.url).searchParams.get("week") ?? undefined, today, vacationWeek);
  const days = weekDays(week, vacationWeek);
  const start = await beginReportExport(session, {
    module: "scheduling",
    report: "tourenplanung_export",
    details: { format: "xlsx", week },
  });
  if (!start.ok) return start.response;
  const { input } = await loadWeek(start.db, start.orgId, days, today, org.timezone);
  // Больничные провайдеру не отдаются никогда (038, ст. 9 DSGVO). Сейчас его читатель —
  // обычный клиент и RLS их не вернёт; фильтр — второй замок на случай смены читателя.
  if (session.isPlatformAdmin) input.absences = input.absences.filter((a) => a.reason !== "sick");
  const sheet = buildSheet(buildBoard(input));
  const dl = (idx: number[]) => dayIndexLabel(idx, days, "de");
  const kw = isoWeekNumber(week);

  const wb = new ExcelJS.Workbook();
  wb.creator = "KEPwise";
  const ws = wb.addWorksheet(`KW ${kw}`);
  ws.addRow([`Tourenplanung KW ${kw} · ${dayNum(days[0], "de")}–${dayNum(days[days.length - 1], "de")} · ${session.company?.name ?? org.name}`]);
  ws.getRow(1).font = { bold: true, size: 12 };
  // Платформенный аккаунт: больничных в выгрузке нет (RLS, ст. 9 DSGVO) — файл говорит об этом сам.
  if (session.isPlatformAdmin) ws.addRow([t("de", "sickProviderBlocked")]).font = { italic: true, size: 9 };
  const header = ws.addRow(["Tournummer", "Auto", "Stammfahrer", "Ersatzfahrer", "Start ab", "Praktikant", "Abwesend"]);
  header.font = { bold: true };
  const pools = [
    "Urlaub / Krank",
    ...sheet.pools.absent.map((a) => `${a.name} (${REASON_DE[a.reason]} ${dl(a.days)})`),
    "",
    "Flex",
    ...sheet.pools.flex.map((f) => `${f.name}${f.free_days.length ? ` (frei ${dl(f.free_days)})` : ""}`),
    "",
    "Praktikanten",
    ...sheet.pools.interns.map((i) => `${i.name}${i.with ? ` (mit ${i.with})` : " (ohne Fahrer)"}`),
  ];
  const n = Math.max(sheet.rows.length, pools.length);
  for (let i = 0; i < n; i++) {
    const r = sheet.rows[i];
    const row = ws.addRow(
      r
        ? [
            `${r.tour_number}${r.zone ? ` (${r.zone})` : ""}`,
            r.fleet_number ? `#${r.fleet_number}` : "",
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
      "content-disposition": `attachment; filename="Tourenplanung-KW${kw}.xlsx"`,
      "cache-control": "private, no-store",
    },
  });
}
