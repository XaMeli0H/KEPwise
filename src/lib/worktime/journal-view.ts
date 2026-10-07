// src/lib/worktime/journal-view.ts — журнал сотрудника за месяц словами (§ 6.5 спека):
// что было → что стало, кто, когда, причина. Чистый модуль: перевод приходит
// функцией `tr`, поэтому одинаково годится клиенту (useI18n) и тестам.
//
// Пакет (шаблон, перенос, отмена) — одна группа: двадцать дней шаблона — одна строка
// с раскрытием, а не двадцать строк подряд.
import { formatCents, formatIsoDate, shortDay } from "./finding-text";
import { formatMinutes } from "./parse";
import type { JournalEntry } from "./view";

export type Tr = (key: string, params?: Record<string, string | number>) => string;

/** События по дням — их отменяет worktime_undo_batch (месяц, ставки, учёт — своими действиями). */
export const UNDOABLE_KINDS: ReadonlySet<string> = new Set([
  "day_set",
  "day_cleared",
  "days_moved",
  "days_confirmed",
  "batch_undone",
]);

export interface JournalGroup {
  batchId: string;
  kind: string;
  source: string | null;
  actorName: string;
  reason: string | null;
  createdAt: string;
  entries: JournalEntry[];
}

/** Соседние события одного пакета и вида — одна группа. Новые сверху. */
export function groupJournal(entries: readonly JournalEntry[]): JournalGroup[] {
  const out: JournalGroup[] = [];
  for (const e of entries) {
    const last = out[out.length - 1];
    if (last && last.batchId === e.batchId && last.kind === e.kind) {
      last.entries.push(e);
      continue;
    }
    out.push({
      batchId: e.batchId,
      kind: e.kind,
      source: e.source,
      actorName: e.actorName,
      reason: e.reason,
      createdAt: e.createdAt,
      entries: [e],
    });
  }
  return out.reverse();
}

/**
 * Сколько дней задело действие — для подписи «дней: N». У переноса на каждый день
 * два события: день-источник опустел, день-цель записан. Сдвиг одного дня — один
 * день, а не два: считаем бо́льшую из сторон (у переноса к другому сотруднику в его
 * журнале — только источники, у сдвига внахлёст — цели).
 */
export function groupDayCount(group: Pick<JournalGroup, "kind" | "entries">): number {
  if (group.kind !== "days_moved") return group.entries.length;
  const written = group.entries.filter((e) => e.after != null).length;
  return Math.max(written, group.entries.length - written);
}

/**
 * Последнее действие по дням — то, что снимает «Отменить последнее действие». Отмена
 * тоже действие: её отмена возвращает отменённое (честно, как в журнале).
 */
export function lastUndoable(
  entries: readonly JournalEntry[],
  /** Пакеты, которые отменить уже не вышло (дни изменены после них): цель — предыдущий. */
  skip: ReadonlySet<string> = new Set(),
): JournalGroup | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (!UNDOABLE_KINDS.has(e.kind) || !e.workDate || skip.has(e.batchId)) continue;
    const batch = entries.filter((x) => x.batchId === e.batchId && x.kind === e.kind);
    return { batchId: e.batchId, kind: e.kind, source: e.source, actorName: e.actorName, reason: e.reason, createdAt: e.createdAt, entries: batch };
  }
  return null;
}

/** Заголовок события / группы. */
export function kindKey(kind: string, source: string | null): string {
  switch (kind) {
    case "day_set":
      return source === "template" ? "wtJKindTemplate" : "wtJKindDaySet";
    case "day_cleared":
      return "wtJKindDayCleared";
    case "days_moved":
      return "wtJKindDaysMoved";
    case "days_confirmed":
      return "wtJKindDaysConfirmed";
    case "batch_undone":
      return "wtJKindBatchUndone";
    case "employee_month_set":
      return "wtJKindEmployeeMonth";
    case "pay_terms_added":
      return "wtJKindPayAdded";
    case "pay_terms_voided":
      return "wtJKindPayVoided";
    case "settings_set":
      return "wtJKindSettings";
    default:
      return "wtJKindOther";
  }
}

type Snap = Record<string, unknown> | null;

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const hhmm = (v: unknown): string | null => str(v)?.slice(0, 5) ?? null;

/** Снимок дня → «07:00–15:30 · пауза 30 мин · 8:00 · K». null — «пусто». */
export function describeDay(s: Snap, tr: Tr, locale: string): string {
  if (!s) return tr("wtJEmpty");
  const parts: string[] = [];
  const start = hhmm(s.starts_at);
  const end = hhmm(s.ends_at);
  if (start || end) parts.push(`${start ?? "?"}–${end ?? "?"}`);
  const pause = num(s.pause_minutes);
  if (pause !== null) parts.push(tr("wtJPause", { n: pause }));
  const net = num(s.net_minutes);
  if (net !== null && (start || end)) parts.push(formatMinutes(net));
  const code = str(s.code);
  if (code) parts.push(code === "X" ? tr("wtCodeHidden") : code);
  const absent = num(s.absent_minutes);
  if (absent !== null) parts.push(tr("wtJAbsent", { h: formatMinutes(absent) }));
  const written = num(s.written_minutes);
  if (written !== null) parts.push(tr("wtJDauer", { h: formatMinutes(written) }));
  const recorded = str(s.recorded_on);
  if (recorded) parts.push(tr("wtJRecorded", { date: formatIsoDate(recorded, locale) }));
  if (s.confirmed === false) parts.push(tr("wtJTemplate"));
  return parts.length ? parts.join(" · ") : tr("wtJEmpty");
}

function payLine(s: Snap, tr: Tr, locale: string): string {
  if (!s) return tr("wtJEmpty");
  const amount = formatCents(num(s.amount_cents), locale);
  const date = str(s.valid_from) ? formatIsoDate(str(s.valid_from) as string, locale) : "—";
  return tr(s.kind === "monthly" ? "wtPayMonthlyLine" : "wtPayHourlyLine", { amount, date });
}

export interface JournalLine {
  /** Подпись поля (у дня — дата). */
  label: string;
  before: string;
  after: string;
  /** Содержимое скрыто маской поддержки: показать одно слово вместо «было → стало». */
  hidden?: boolean;
}

const hiddenLine = (label: string, tr: Tr): JournalLine => ({ label, before: "", after: tr("wtCodeHidden"), hidden: true });

/** Строки «было → стало» одного события. Ключи, которых нет ни до, ни после (маска), не показываются. */
export function describeEvent(e: JournalEntry, tr: Tr, locale: string): JournalLine[] {
  const b = e.before;
  const a = e.after;
  switch (e.kind) {
    case "day_set":
    case "day_cleared":
    case "days_moved":
    case "days_confirmed":
    case "batch_undone":
      return [{ label: e.workDate ? shortDay(e.workDate) : "", before: describeDay(b, tr, locale), after: describeDay(a, tr, locale) }];
    case "employee_month_set": {
      const lines: JournalLine[] = [];
      const field = (key: string, label: string, fmt: (v: unknown) => string) => {
        const inB = !!b && key in b;
        const inA = !!a && key in a;
        if (!inB && !inA) return;
        const vb = inB ? (b as Record<string, unknown>)[key] : null;
        const va = inA ? (a as Record<string, unknown>)[key] : null;
        if (JSON.stringify(vb ?? null) === JSON.stringify(va ?? null)) return;
        lines.push({ label: tr(label), before: fmt(vb), after: fmt(va) });
      };
      const dash = "—";
      field("written_total_minutes", "wtJWrittenTotal", (v) => (num(v) === null ? dash : formatMinutes(num(v) as number)));
      field("gross_cents", "wtJGross", (v) => (num(v) === null ? dash : formatCents(num(v), locale)));
      field("paid_on", "wtJPaidOn", (v) => (str(v) ? formatIsoDate(str(v) as string, locale) : dash));
      field("note", "wtJNote", (v) => str(v) ?? dash);
      field("added_manually", "wtJAddedManually", (v) => tr(v === true ? "yes" : "no"));
      // Маска сняла брутто, а больше ничего не менялось — правка была, её суть скрыта.
      return lines.length ? lines : [hiddenLine("", tr)];
    }
    case "pay_terms_added":
      if (!a) return [hiddenLine(tr("wtJPayTerm"), tr)];
      return [{ label: tr("wtJPayTerm"), before: tr("wtJEmpty"), after: payLine(a, tr, locale) }];
    case "pay_terms_voided":
      if (!b) return [hiddenLine(tr("wtJPayTerm"), tr)];
      return [{ label: tr("wtJPayTerm"), before: payLine(b, tr, locale), after: tr("wtPayVoided") }];
    case "settings_set": {
      const t = (s: Snap) => (s ? tr(s.tracking === false ? "wtTrackingOffState" : "wtTrackingOnState") : tr("wtJEmpty"));
      return [{ label: tr("wtJKindSettings"), before: t(b), after: t(a) }];
    }
    default:
      return [];
  }
}
