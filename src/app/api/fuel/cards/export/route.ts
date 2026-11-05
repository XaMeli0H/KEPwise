// «Передачи карт за период» в Excel, CSV или PDF: кто и когда получил и сдал топливную
// карту, переносы карт между локациями (05.10, владелец). Строки собирает чистый
// `buildHandoverReport`, журналы читает общий с экраном «Передачи карт» загрузчик
// (handover-report-server.ts); здесь — гард и формат.
//
// Доступ — право «Топливо» (хватает просмотра) или «Отчёты»; читателя (сессия или
// сервисный ключ) и журнал выгрузки выбирает beginReportExport. Нет журнала — нет файла.
// Период — как у остальных выгрузок топлива (`periodFromSearch`), язык документа —
// отдельно от языка интерфейса. Галочки имён у этого отчёта нет: см. handover-report.ts.
import { getSessionContext } from "@/lib/auth/session";
import { beginReportExport } from "@/lib/reports/export-db-server";
import { sendSheets, withEmptyNote } from "@/lib/export/send";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate, todayIn } from "@/lib/i18n/datetime";
import { parseFuelExportRequest } from "@/lib/fuel-audit/export-request";
import { buildHandoverReport } from "@/lib/cards/handover-report";
import { handoverOrgIds, loadCardHandoverData } from "@/lib/cards/handover-report-server";
import { cardsCompanyWide } from "@/lib/cards/scope-server";

export async function GET(request: Request) {
  const session = await getSessionContext();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!session.organization) return new Response("Forbidden", { status: 403 });

  const tz = session.organization.timezone;
  const { period, locale, format } = parseFuelExportRequest(
    new URL(request.url).searchParams,
    resolveLocale(session.profile?.locale),
    todayIn(tz),
  );

  const start = await beginReportExport(session, {
    module: "fuel",
    report: "fuel_cards_export",
    details: { format, from: period.from, to: period.to, documentLocale: locale },
    // Вся фирма (05.11): файл несёт журналы всех депо вида — и журнал выгрузки пишется в
    // каждое из них, иначе админ депо не нашёл бы выгрузку с подписями своих водителей.
    allScope: true,
  });
  if (!start.ok) return start.response;

  const { db, orgId, reader } = start;
  // Те же локации, что у экрана «Передачи карт» (05.11), — и ровно те, куда записан журнал
  // выгрузки: в общем виде список даёт beginReportExport (exportOrgIds), вне его — одна активная.
  const orgIds = cardsCompanyWide(session) ? start.orgIds : handoverOrgIds(session, orgId);
  const data = await loadCardHandoverData({ session, db, reader, orgId, orgIds, period, tz });
  if (!data) return new Response(t(locale, "saveFailed"), { status: 500 });
  const { cards, employees, authors, movesPartial } = data;

  const report = buildHandoverReport(data.handovers, data.moves, {
    t: (key) => t(locale, key),
    tf: (key, params) => tFormat(locale, key, params),
    // Календарная дата — полдень UTC, иначе пояс сдвинет её на сутки.
    day: (iso) => formatDate(`${iso}T12:00:00Z`, "UTC", locale),
    card: (id) => cards.get(id),
    employee: (id) => (id ? (employees.get(id) ?? "—") : ""),
    author: (id) => (id ? authors.get(id) : undefined),
  });

  const sheetName = t(locale, "fcRptSheet");
  const notes = [
    report.summary,
    ...(report.anyVoided ? [t(locale, "fcRptVoidedNote")] : []),
    ...(movesPartial ? [t(locale, "fcRptMovesPartial")] : []),
  ];
  const tail = (text: string) => [text, ...Array.from({ length: report.headers.length - 1 }, () => null)];
  const sheet = withEmptyNote({ sheetName, headers: report.headers, rows: report.rows }, t(locale, "fcRptEmpty"));

  return sendSheets({
    // Сводка — под таблицей через пустую строку: в Excel её не спутать с записью журнала.
    sheets: [{ ...sheet, rows: [...sheet.rows, tail(""), ...notes.map(tail)] }],
    pdfSheets: [
      {
        sheetName,
        headers: report.headers,
        rows: report.pdfRows.length ? report.pdfRows : [tail(t(locale, "fcRptEmpty"))],
        note: notes.join("\n"),
      },
    ],
    format,
    // передачи карт — по локации (карты живут в депо): подпись по активной, даже в «Все локации».
    file: { what: t(locale, "fileNameFuelCards"), company: fileCompanyLabel(session), period },
    locale,
  });
}
