// «Передачи карт за период» — строки отчёта из журналов (05.10, владелец: «вытащить все
// перемещения карт за прошлый месяц или за нужный период»). ЧИСТЫЙ модуль: тексты,
// даты и имена приходят готовыми функциями, чтобы сборку можно было проверить без базы.
//
// Одна таблица по порядку дат — передачи под подпись и переносы между локациями вместе:
// человек спрашивает «где была карта», а не «какая это таблица в базе». Замена карты —
// две строки одной операции, как в «Истории» карты, с пометкой «замена карты».
//
// Отменённые как ошибочные записи из отчёта НЕ выбрасываем: журнал — доказательство, и
// пропавшая строка хуже зачёркнутой. В Excel они помечены текстом, в PDF зачёркнуты; в
// сводку не входят.
//
// Имена сотрудников стоят всегда — галочки «Имена водителей» у этого отчёта нет: вопрос
// «у кого была карта» без имени не имеет ответа. Это протокол передач, а не оценка
// поведения (решение 47 касается находок аудита и расхода).
import type { Cell } from "@/lib/export/workbook";
import type { PdfCell } from "@/lib/export/pdf-table";

export type ReportHandover = {
  id: string;
  card_id: string;
  action: "issued" | "returned";
  employee_id: string | null;
  occurred_on: string;
  created_at: string;
  signature_path: string | null;
  company_signature_path: string | null;
  company_signer_name: string | null;
  note: string;
  recorded_by: string | null;
  source: "human" | "system";
  operation_id: string | null;
  voided_at: string | null;
  void_reason: string | null;
};

export type ReportMove = {
  id: string;
  card_id: string;
  /** День переноса в поясе компании — посчитан до сборки. */
  day: string;
  created_at: string;
  from_name: string;
  to_name: string;
  moved_by: string | null;
};

export type ReportCard = { provider: string; card_number: string; label: string };

export type HandoverReportLabels = {
  t: (key: string) => string;
  tf: (key: string, params: Record<string, string>) => string;
  /** ГГГГ-ММ-ДД → дата документа. */
  day: (iso: string) => string;
  card: (cardId: string) => ReportCard | undefined;
  employee: (employeeId: string | null) => string;
  /** Автор записи; `support` — запись сделала поддержка KEPwise. */
  author: (userId: string | null) => { name: string; support: boolean } | undefined;
};

export type HandoverReport = {
  headers: string[];
  /** Для Excel и CSV: отменённая запись помечена в колонке «Событие». */
  rows: Cell[][];
  /** Для PDF: те же строки, отменённые зачёркнуты. */
  pdfRows: PdfCell[][];
  /** «Выдано: N · Возвращено: M · Переносов: K · Карт: X» — без отменённых. */
  summary: string;
  anyVoided: boolean;
};

type Line = { day: string; at: string; cells: Cell[]; voided: boolean };

export function buildHandoverReport(
  handovers: ReportHandover[],
  moves: ReportMove[],
  l: HandoverReportLabels,
): HandoverReport {
  const headers = [
    "fcRptColDate",
    "fcRptColCard",
    "fcRptColLabel",
    "fcRptColEvent",
    "fcRptColEmployee",
    "fcRptColSignatures",
    "fcRptColRecordedBy",
    "fcRptColNote",
  ].map(l.t);

  const cardCells = (cardId: string): [string, string] => {
    const c = l.card(cardId);
    return c ? [`${c.provider} ${c.card_number}`.trim(), c.label] : ["—", ""];
  };
  const authorText = (userId: string | null, system = false) => {
    if (system) return l.t("cardHandoverBySystem");
    const a = l.author(userId);
    if (!a) return "—";
    return a.support ? l.t("authorKepwiseSupport") : a.name || "—";
  };

  const lines: Line[] = [];
  const counted = { issued: 0, returned: 0, moved: 0 };
  const cards = new Set<string>();

  for (const h of handovers) {
    const voided = h.voided_at !== null;
    let event = l.t(h.action === "issued" ? "fcEvIssued" : "fcEvReturned");
    if (h.operation_id) event += ` · ${l.t("fcRptReplace")}`;
    if (voided) event += ` · ${l.tf("fcEvVoided", { reason: h.void_reason ?? "" })}`;
    const signatures = [
      h.signature_path ? `✓ ${l.t("handoverRoleDriver")}` : "",
      h.company_signature_path ? `✓ ${h.company_signer_name || l.t("handoverRoleCompany")}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    lines.push({
      day: h.occurred_on,
      at: h.created_at,
      voided,
      cells: [
        l.day(h.occurred_on),
        ...cardCells(h.card_id),
        event,
        l.employee(h.employee_id),
        signatures,
        authorText(h.recorded_by, h.source === "system"),
        h.note,
      ],
    });
    if (!voided) {
      counted[h.action]++;
      cards.add(h.card_id);
    }
  }

  const place = (name: string) => name || l.t("depotHead");
  for (const m of moves) {
    lines.push({
      day: m.day,
      at: m.created_at,
      voided: false,
      cells: [
        l.day(m.day),
        ...cardCells(m.card_id),
        l.tf("fcEvMoved", { from: place(m.from_name), to: place(m.to_name) }),
        "",
        "",
        authorText(m.moved_by),
        "",
      ],
    });
    counted.moved++;
    cards.add(m.card_id);
  }

  // По дню, внутри дня — по моменту записи: выдача после возврата того же дня идёт второй.
  lines.sort((a, b) => (a.day === b.day ? a.at.localeCompare(b.at) : a.day.localeCompare(b.day)));

  return {
    headers,
    rows: lines.map((x) => x.cells),
    pdfRows: lines.map((x) => (x.voided ? x.cells.map((c) => ({ text: c == null ? "" : String(c), strike: true })) : x.cells)),
    summary: l.tf("fcRptSummary", {
      issued: String(counted.issued),
      returned: String(counted.returned),
      moved: String(counted.moved),
      cards: String(cards.size),
    }),
    anyVoided: lines.some((x) => x.voided),
  };
}
