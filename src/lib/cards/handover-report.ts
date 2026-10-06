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
import { handoverNoteKey } from "./history";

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

/**
 * Одно событие журнала карты для экрана и файла: передача под подпись или перенос между
 * локациями. Экран «Передачи карт» и выгрузка строятся из одного списка — расходиться им
 * нечему.
 */
export type HandoverEvent = {
  id: string;
  kind: "issued" | "returned" | "move";
  /** День события в календаре компании. */
  day: string;
  /** Момент записи — порядок внутри дня. */
  at: string;
  cardId: string;
  employeeId: string | null;
  /** Переносы: откуда и куда (пусто — основная локация без своего имени). */
  fromName: string;
  toName: string;
  /** Замена карты (124): две строки одной операции. */
  replace: boolean;
  /** Отменена как ошибочная (198): причина; null — запись действует. */
  voidReason: string | null;
  driverSigned: boolean;
  /** Подпись фирмы: имя подписавшего, "" — подписано без имени, null — подписи нет. */
  companySigner: string | null;
  note: string;
  recordedBy: string | null;
  /** Ночное освобождение по дате увольнения (161) — автора нет. */
  system: boolean;
};

/** События периода по порядку: по дню, внутри дня — по моменту записи. */
export function collectHandoverEvents(handovers: ReportHandover[], moves: ReportMove[]): HandoverEvent[] {
  const events: HandoverEvent[] = [
    ...handovers.map((h): HandoverEvent => ({
      id: h.id,
      kind: h.action,
      day: h.occurred_on,
      at: h.created_at,
      cardId: h.card_id,
      employeeId: h.employee_id,
      fromName: "",
      toName: "",
      replace: Boolean(h.operation_id),
      voidReason: h.voided_at !== null ? (h.void_reason ?? "") : null,
      driverSigned: Boolean(h.signature_path),
      companySigner: h.company_signature_path ? (h.company_signer_name ?? "") : null,
      note: h.note,
      recordedBy: h.recorded_by,
      system: h.source === "system",
    })),
    ...moves.map((m): HandoverEvent => ({
      id: m.id,
      kind: "move",
      day: m.day,
      at: m.created_at,
      cardId: m.card_id,
      employeeId: null,
      fromName: m.from_name,
      toName: m.to_name,
      replace: false,
      voidReason: null,
      driverSigned: false,
      companySigner: null,
      note: "",
      recordedBy: m.moved_by,
      system: false,
    })),
  ];
  // По дню, внутри дня — по моменту записи: выдача после возврата того же дня идёт второй.
  return events.sort((a, b) => (a.day === b.day ? a.at.localeCompare(b.at) : a.day.localeCompare(b.day)));
}

export type HandoverSummary = { issued: number; returned: number; moved: number; cards: number };

/** Итог периода — без отменённых записей. */
export function summarizeHandoverEvents(events: HandoverEvent[]): HandoverSummary {
  const out = { issued: 0, returned: 0, moved: 0, cards: 0 };
  const cards = new Set<string>();
  for (const e of events) {
    if (e.voidReason !== null) continue;
    if (e.kind === "move") out.moved++;
    else out[e.kind]++;
    cards.add(e.cardId);
  }
  return { ...out, cards: cards.size };
}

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
  const place = (name: string) => name || l.t("depotHead");

  const events = collectHandoverEvents(handovers, moves);
  const rows: Cell[][] = events.map((e) => {
    if (e.kind === "move") {
      return [
        l.day(e.day),
        ...cardCells(e.cardId),
        l.tf("fcEvMoved", { from: place(e.fromName), to: place(e.toName) }),
        "",
        "",
        authorText(e.recordedBy),
        "",
      ];
    }
    let event = l.t(e.kind === "issued" ? "fcEvIssued" : "fcEvReturned");
    if (e.replace) event += ` · ${l.t("fcRptReplace")}`;
    if (e.voidReason !== null) event += ` · ${l.tf("fcEvVoided", { reason: e.voidReason })}`;
    const signatures = [
      e.driverSigned ? `✓ ${l.t("handoverRoleDriver")}` : "",
      e.companySigner !== null ? `✓ ${e.companySigner || l.t("handoverRoleCompany")}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    // Пометка миграции 151 в базе по-русски — в отчёт идёт подписью на языке отчёта (как в ленте карты).
    const noteKey = handoverNoteKey(e.note);
    return [l.day(e.day), ...cardCells(e.cardId), event, l.employee(e.employeeId), signatures, authorText(e.recordedBy, e.system), noteKey ? l.t(noteKey) : e.note];
  });
  const sum = summarizeHandoverEvents(events);

  return {
    headers,
    rows,
    pdfRows: rows.map((cells, i) =>
      events[i].voidReason !== null ? cells.map((c) => ({ text: c == null ? "" : String(c), strike: true })) : cells,
    ),
    summary: l.tf("fcRptSummary", {
      issued: String(sum.issued),
      returned: String(sum.returned),
      moved: String(sum.moved),
      cards: String(sum.cards),
    }),
    anyVoided: events.some((e) => e.voidReason !== null),
  };
}
