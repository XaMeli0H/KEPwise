// src/lib/fuel-audit/month-reopen.ts — что открывает закрытый месяц аудита (спек § 3.7, решение 11).
// Чистая часть: без клиентов Supabase и Date.now(). Запись события — в month-reopen-server.ts.
//
// Причина выводится из того, ЧТО БЛОКИРУЕТ месяц, а не из того, кто позвал пересчёт: вызовов
// пересчёта около тридцати, и протаскивать причину через каждый ненадёжно. Подсказку несут
// только импорт и откат счёта и выписки и ручная правка итога — и она годится лишь месяцу, с
// которым пересекается период документа: импорт пересчитывает и соседние половины, чужой счёт
// им причиной не ставится.
//
// Новые мягкие находки месяц не открывают: `monthSummary` уводит их в `lateSoft`, мимо
// «осталось N». Смена порогов не открывает, потому что такой пересчёт закрытые месяцы
// пропускает (`skipClosed` → `closedMonthsOf`), а рядовой проход — замороженные (`frozenMonths`).
import {
  activeMarks, blockingHalves, monthHalves, monthRange, normalizeStatus,
  type MonthInput, type MonthKey, type MonthStatusKind, type MonthSummary,
} from "./month";
import type { FuelAuditMonthEvent } from "@/types/database";

export type ReopenCode = "new_invoice" | "new_statement" | "file_rolled_back" | "invoice_total_changed"
  | "new_hard_findings" | "odometer_missing" | "leftovers";

/** Что сделал человек с документом: период и номер — для причины в журнале месяца. */
export type ReopenHint = {
  code: "new_invoice" | "new_statement" | "file_rolled_back" | "invoice_total_changed";
  docFrom: string;
  docTo: string;
  docNo?: string;
};

/** Месяц глазами проверки — та часть `MonthView` (month-server.ts), что нужна решению. */
export type ReopenView = { month: MonthKey; status: MonthStatusKind; summary: MonthSummary; input: MonthInput };

const HALF_RE = /^(\d{4})-(0[1-9]|1[0-2])-H[12]$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Период документа пересекает месяц. Испорченная дата — «не пересекает», а не выдуманный период. */
function touchesMonth(hint: ReopenHint, month: MonthKey): boolean {
  if (!ISO_DATE_RE.test(hint.docFrom) || !ISO_DATE_RE.test(hint.docTo)) return false;
  const [from, to] = hint.docFrom <= hint.docTo ? [hint.docFrom, hint.docTo] : [hint.docTo, hint.docFrom];
  const [first, second] = monthHalves(month);
  return from <= second.to && to >= first.from;
}

/**
 * Причина системного «открыт снова» — или `null`, если писать нечего: месяц не закрыт, хвостов
 * нет либо событие `reopened` после последнего `closed` уже есть (второе подряд не пишем —
 * то же правило держит `fuel_month_reopen` под блокировкой). Иначе причина есть ВСЕГДА:
 * счёт → находки (привязка и жёсткие) → пробег → общий `leftovers`. `file_rolled_back` —
 * только из подсказки документа.
 */
export function reopenReason(
  view: ReopenView,
  hint: ReopenHint | null,
): { code: ReopenCode; details: Record<string, string | number> } | null {
  // «Закрыт с хвостами» статус называет «открыт снова» (§ 3.4, строка 3) — и с событием, и без.
  if (view.status !== "reopened") return null;
  if (activeMarks(view.input.events).lastCloseOrReopen?.kind !== "closed") return null;
  const s = view.summary;
  if (s.step1 > 0) {
    if (hint && touchesMonth(hint, view.month)) {
      const docNo = hint.docNo?.trim();
      return { code: hint.code, details: docNo ? { doc_no: docNo } : {} };
    }
    // Подсказки нет (рядовой проход, правка итога в соседнем месяце). Счёт есть, но не
    // сходится — изменился итог либо заправки под ним. А вот «счёта нет» без подсказки
    // откатом НЕ называем: настоящий откат и стёртый итог всегда несут свою подсказку, и
    // сюда без неё приходит почти только включение «Сверять счета Hoyer» после закрытия —
    // там никто ничего не откатывал. Такой месяц идёт дальше: причина точнее (находки,
    // пробег), иначе общий код.
    if (blockingHalves(view.input).some((h) => h.hasInvoice)) return { code: "invoice_total_changed", details: {} };
  }
  // Системная причина «новые находки» — только привязка (шаг 2) и ЖЁСТКИЕ открытые находки.
  // Мягкая в «осталось N» закрытого месяца попадает одним путём: решение по ней вернул
  // человек, и месяц открывает его собственное событие `verdict_returned` (setFindingStatus).
  // Назвать её «критичной» значило бы ложную причину в журнале на 10 лет.
  const hard = s.step2 + openHardFindings(view.input);
  if (hard > 0) return { code: "new_hard_findings", details: { count: hard } };
  if (s.step3 > 0) return { code: "odometer_missing", details: {} };
  // Последний запасной выход — ПРАВИЛО ЗАКРЫТО НАГЛУХО: статус «открыт снова» при последнем
  // `closed` в журнале без события не остаётся никогда. Сюда доходят мягкие хвосты (запись
  // человека `verdict_returned` не прошла) и половина без счёта, о которой нет подсказки.
  // Без события журнал говорил бы «закрыт» бессрочно, и напоминание, заморозка, `skipClosed`
  // и ворота действий считали бы месяц закрытым при экране «открыт снова». Код общий,
  // текст — «появились новые данные».
  return { code: "leftovers", details: { count: s.left } };
}

/** Открытые жёсткие находки шага 4 (без привязки A9 — она в шаге 2). */
function openHardFindings(input: MonthInput): number {
  return input.findings.filter((f) =>
    !f.resolved_gone && f.rule !== "A9" && f.severity === "hard" && normalizeStatus(f.status) === "open").length;
}

/** Вызов `fuel_month_reopen` для месяца: `p_month` — первое число (250). */
export type ReopenCall = { month: MonthKey; p_month: string; p_code: ReopenCode; p_details: Record<string, string | number> };

/** Каким из прочитанных месяцев писать «открыт снова» и с какой причиной — в порядке прихода. */
export function reopenCalls(views: readonly ReopenView[], hint: ReopenHint | null): ReopenCall[] {
  const out: ReopenCall[] = [];
  for (const view of views) {
    const reason = reopenReason(view, hint);
    if (reason) out.push({ month: view.month, p_month: `${view.month}-01`, p_code: reason.code, p_details: reason.details });
  }
  return out;
}

/** Месяцы половин («2026-09-H1» → «2026-09») без повторов, по возрастанию. */
export function monthsOfHalves(halves: readonly string[]): MonthKey[] {
  const out = new Set<MonthKey>();
  for (const h of halves) if (HALF_RE.test(h)) out.add(h.slice(0, 7));
  return [...out].sort();
}

/**
 * Половины рядового или документного прохода без замороженных месяцев. Подсказка о документе
 * размораживает только месяцы, которые пересекает период документа: импорт считает и соседние
 * половины, но сентябрьский счёт не причина переписывать замороженный август по новым порогам.
 */
export function halvesForPass(halves: readonly string[], frozen: ReadonlySet<MonthKey>, hint: ReopenHint | null): string[] {
  return halves.filter((h) => {
    const month = h.slice(0, 7);
    return !frozen.has(month) || (hint !== null && MONTH_RE.test(month) && touchesMonth(hint, month));
  });
}

/**
 * Проход по запрошенным половинам: что СЧИТАТЬ (`compute` — без исключённых месяцев, см.
 * `halvesForPass`) и что ПРОВЕРИТЬ на «открыть снова» (`check`). Проверка шире счёта: находки
 * замороженного месяца проход не трогает, но пропавшее показание пробега или изменившийся счёт
 * — хвост и у него, и молчать о нём журнал не должен. Проверка находок не пересчитывает: она
 * читает месяц и пишет правдивую причину. При `skipClosed` (смена порогов, полный пересчёт)
 * проверки нет вовсе: такой проход закрытое не открывает (решение 11).
 */
export function passHalves(
  requested: readonly string[],
  excluded: ReadonlySet<MonthKey>,
  hint: ReopenHint | null,
  skipClosed: boolean,
): { compute: string[]; check: string[] } {
  return { compute: halvesForPass(requested, excluded, skipClosed ? null : hint), check: skipClosed ? [] : [...requested] };
}

/**
 * Обе половины каждого месяца от начала аудита до текущего включительно — проход «все
 * незакрытые месяцы». Начало позже текущего месяца или испорченный ключ — пустой список.
 */
export function halvesOfMonths(start: MonthKey, current: MonthKey): string[] {
  if (!MONTH_RE.test(start) || !MONTH_RE.test(current) || start > current) return [];
  return monthRange(start, current).reverse().flatMap((m) => [`${m}-H1`, `${m}-H2`]);
}

/**
 * Месяцы, закрытые СЕЙЧАС: у месяца решает последнее из `closed` / `reopened` — то же правило,
 * что в `activeMarks` и в `fuel_month_reopen`. Остальные события журнала не мешают.
 */
export function closedMonthsOf(events: readonly JournalEvent[]): Set<MonthKey> {
  return new Set(lastCloseOrReopen(events).filter(([, e]) => e.kind === "closed").map(([month]) => month));
}

/** Строка журнала глазами проверки: месяц, вид события и время. */
export type JournalEvent = Pick<FuelAuditMonthEvent, "month" | "kind" | "created_at"> & {
  /** `details.collected` из журнала: `true` у события «итог собран», оно не закрытие месяца. */
  collected?: boolean | null;
};

/** Последнее из `closed` / `reopened` у каждого месяца. */
function lastCloseOrReopen(events: readonly JournalEvent[]): [MonthKey, JournalEvent][] {
  const last = new Map<MonthKey, JournalEvent>();
  // По времени; при равном времени — порядок прихода (сортировка устойчивая).
  for (const e of [...events].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))) {
    if (e.collected === true) continue;
    if (e.kind === "closed" || e.kind === "reopened") last.set(e.month.slice(0, 7), e);
  }
  return [...last];
}

/**
 * Замороженные месяцы (решение 11): закрыты сейчас, и пороги аудита менялись ПОСЛЕ закрытия
 * (`fuel_audit_settings.thresholds_changed_at` — только пороги правил, не любое сохранение формы).
 * Их находки проверены по прежним порогам, и рядовой пересчёт переписал бы их по новым —
 * смена порогов открыла бы месяц окольным путём. Месяц, закрытый уже после смены порогов,
 * проверен по ним и не заморожен. Пороги не меняли (строки настроек нет или отметка пуста) — пусто.
 */
export function frozenMonths(events: readonly JournalEvent[], thresholdsChangedAt: string | null): Set<MonthKey> {
  const changedAt = thresholdsChangedAt ? Date.parse(thresholdsChangedAt) : NaN;
  if (!Number.isFinite(changedAt)) return new Set();
  return new Set(lastCloseOrReopen(events)
    .filter(([, e]) => e.kind === "closed" && Date.parse(e.created_at) < changedAt)
    .map(([month]) => month));
}
