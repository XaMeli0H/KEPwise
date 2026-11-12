// src/lib/fuel-audit/month-summary-mail.ts — чистые части письма владельцам об итоге месяца:
// кому писать, сколько ждать почту, что заменил повторный итог и каким словом назвать
// результат. Без I/O и без server-only: серверная часть — month-summary-mail-server.ts.
import type { FuelAuditMonthEvent } from "@/types/database";
import type { FuelMonthMailInput } from "@/lib/email/fuel-month-summary";
import { parseSummary } from "./month-summary";

/** Сколько действие закрытия ждёт почту: дольше — отвечаем «не ушло», месяц уже закрыт. */
export const MAIL_WAIT_MS = 6000;

/**
 * Сколько письмо ждёт данные полного отчёта (блоки 8–9 PDF). Отчёт необязателен: опоздал — PDF
 * уходит без него, а письмо задерживается не больше чем на этот срок (он внутри `MAIL_WAIT_MS`).
 */
export const REPORT_WAIT_MS = 1500;

/**
 * Сколько действие «Отправить ещё раз» ждёт почту: человек ждёт именно письмо, полный отчёт
 * обязателен (`REPORT_WAIT_MS` не действует). Не уложились — «письмо может прийти позже»;
 * рассылка при этом не бросается (`keepMailAlive`). Внутри `maxDuration` страницы месяца (60 с).
 */
export const RESEND_WAIT_MS = 30_000;

export type MailResult = "sent" | "skipped" | "failed";

/**
 * Передать платформе уже идущую рассылку, чтобы она дожила до конца и после ответа действия:
 * действие ждёт почту только `MAIL_WAIT_MS`, а без `after` функцию на Vercel могут остановить
 * сразу после ответа — и письмо не уйдёт вовсе. `schedule` — `after` из next/server; вне запроса
 * (скрипт, тест) он бросает — тогда только строка в логе, закрытие от этого не зависит.
 */
export function keepMailAlive(sending: Promise<unknown>, schedule: (task: () => Promise<unknown>) => void): void {
  try {
    schedule(() => sending);
  } catch (e) {
    console.error("[fuel-month] summary mail: not kept alive", e instanceof Error ? e.message : e);
  }
}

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

type ClosingRef = { id: string; created_at: string };

/**
 * События журнала СТРОГО ДО указанного закрытия (порядок — время записи, затем id). Само закрытие
 * и всё после него отброшено: повторное письмо называет вид («Итог месяца» / «Итог обновлён»)
 * по тому, что было до этого закрытия, а не по всему журналу — иначе оно «заменило» бы само себя.
 */
export function eventsBeforeClosing<E extends ClosingRef>(events: readonly E[], closing: ClosingRef): E[] {
  const cmp = (a: ClosingRef, b: ClosingRef) =>
    Date.parse(a.created_at) - Date.parse(b.created_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return events.filter((e) => cmp(e, closing) < 0).sort(cmp);
}

/** Ответ действия «Отправить ещё раз» — как его читает клиент. */
export type ResendResult = {
  ok: boolean;
  error?: string;
  mail?: "sent" | "partial" | "skipped" | "failed" | "late";
  delivered?: number;
  total?: number;
};

export type ResendNotice = {
  kind: "ok" | "warn" | "error";
  /** Ключ словаря; при `viaTError` — код отказа действия, его переводит `tError`. */
  key: string;
  vars?: Record<string, string>;
  viaTError?: true;
};

/** Что сказать человеку: чистое решение, компонент только показывает строку. */
export function resendNotice(r: ResendResult): ResendNotice {
  if (!r.ok) return { kind: "error", key: r.error ?? "error", viaTError: true };
  switch (r.mail) {
    case "sent": return { kind: "ok", key: "fuelSumMailSentAll" };
    case "partial": return { kind: "warn", key: "fuelSumMailSentPart", vars: { n: String(r.delivered ?? 0), m: String(r.total ?? 0) } };
    case "skipped": return { kind: "warn", key: "fuelSumMailNobody" };
    case "late": return { kind: "warn", key: "fuelSumMailLate" };
    default: return { kind: "error", key: "fuelSumMailFailed" };
  }
}

/** Итог рассылки → ответ действия: «ушли все» и «ушла часть» различаются, пока при закрытии это одно «sent». */
export function resendMailResult(r: { outcome: MailResult; delivered: number; total: number }): ResendResult {
  if (r.outcome === "sent") {
    return r.delivered < r.total
      ? { ok: true, mail: "partial", delivered: r.delivered, total: r.total }
      : { ok: true, mail: "sent", delivered: r.delivered, total: r.total };
  }
  return { ok: true, mail: r.outcome };
}
