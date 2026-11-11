// src/lib/fuel-audit/month-summary-mail.ts — чистые части письма владельцам об итоге месяца:
// кому писать, сколько ждать почту, что заменил повторный итог и каким словом назвать
// результат. Без I/O и без server-only: серверная часть — month-summary-mail-server.ts.
import type { FuelAuditMonthEvent } from "@/types/database";
import type { FuelMonthMailInput } from "@/lib/email/fuel-month-summary";
import { parseSummary } from "./month-summary";

/** Сколько действие закрытия ждёт почту: дольше — отвечаем «не ушло», месяц уже закрыт. */
export const MAIL_WAIT_MS = 6000;

export type MailResult = "sent" | "skipped" | "failed";

/** Получатели — активные владельцы фирмы; каждый id один раз, в порядке появления. */
export function mailRecipientIds(
  members: readonly { user_id: string; is_owner: boolean; is_active: boolean }[],
): string[] {
  return [...new Set(members.filter((m) => m.is_owner && m.is_active && m.user_id).map((m) => m.user_id))];
}

/**
 * Результат или запасное значение, если `p` не успела за `ms`. Таймер снимается, когда `p`
 * закончилась первой: иначе он держал бы функцию живой до конца срока. Поздний результат
 * после запасного значения игнорируется. `onExpire` — для строки в логе, когда срок вышел.
 */
export function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: T, onExpire?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      onExpire?.();
      resolve(onTimeout);
    }, ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

type JournalEvent = Pick<FuelAuditMonthEvent, "kind" | "created_at" | "reason" | "reason_code" | "details">;

/**
 * Что заменяет новый итог. `eventsBefore` — события месяца КАК БЫЛИ ДО записи текущего.
 * Прежний итог — последнее `closed` с годным снимком; нет такого — null (первое закрытие).
 * Причина — само событие последнего `reopened` после него (у системного открытия текста нет:
 * причина в `reason_code` и `details`, словами её называет письмо на языке получателя через
 * `reopenReasonText`); открытия в журнале нет — null.
 */
export function replacedSummary(eventsBefore: readonly JournalEvent[]): FuelMonthMailInput["replaces"] {
  const ordered = eventsBefore
    .map((e, i) => ({ e, i, at: Date.parse(e.created_at) }))
    .sort((a, b) => a.at - b.at || a.i - b.i)
    .map((x) => x.e);
  let at = -1;
  let snapshot = null as ReturnType<typeof parseSummary>;
  for (let i = ordered.length - 1; i >= 0; i--) {
    const e = ordered[i];
    if (e.kind !== "closed") continue;
    const s = parseSummary((e.details as { summary?: unknown } | null)?.summary);
    if (s) { snapshot = s; at = i; break; }
  }
  if (!snapshot) return null;
  const reopen = ordered.slice(at + 1).reverse().find((e) => e.kind === "reopened");
  return {
    spentNet: snapshot.money.spentNet,
    violations: snapshot.counts.violations,
    reopen: reopen
      ? { kind: reopen.kind, reason: reopen.reason, reason_code: reopen.reason_code, details: reopen.details, created_at: reopen.created_at }
      : null,
    signedAt: ordered[at].created_at,
  };
}

/** Итог рассылки: нет ни одного письма — skipped, хоть одно ушло — sent, иначе failed. */
export function mailOutcome(results: readonly boolean[]): MailResult {
  if (results.length === 0) return "skipped";
  return results.some(Boolean) ? "sent" : "failed";
}
