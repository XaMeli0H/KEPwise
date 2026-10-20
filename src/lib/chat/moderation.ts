// Жалобы на сообщения и «скрыть человека» (App Review 1.2) — чистые правила без I/O.
import { graphemes } from "./emoji";
import type { ChatRole } from "./rules";
// TODO(controller): ChatReportReason должен приехать из "@/types/database" (другой агент добавляет).
export type ChatReportReason = "abuse" | "threat" | "spam" | "personal_data" | "other";

export const REPORT_REASONS = ["abuse", "threat", "spam", "personal_data", "other"] as const;

export const REPORT_REASON_KEYS: Record<ChatReportReason, string> = {
  abuse: "chatReportReasonAbuse",
  threat: "chatReportReasonThreat",
  spam: "chatReportReasonSpam",
  personal_data: "chatReportReasonPersonalData",
  other: "chatReportReasonOther",
};

export const REPORT_DAILY_LIMIT = 20;
export const REPORT_COMMENT_MAX = 1000;
export const REPORT_SNAPSHOT_MAX = 4000;
const EXCERPT_MAX = 80;

interface ModTarget {
  author_id: string | null;
  deleted_at: string | null;
}
interface ModCtx {
  userId: string;
  isSupport: boolean;
  isDemo: boolean;
  authorRole: ChatRole | undefined;
}

/** Чужое, не удалённое, не от поддержки; не для хоста и не в демо. */
export function canReportMessage(m: ModTarget, ctx: ModCtx): boolean {
  if (ctx.isSupport || ctx.isDemo) return false;
  if (m.deleted_at) return false;
  if (!m.author_id || m.author_id === ctx.userId) return false;
  return ctx.authorRole !== "support";
}

/** То же, но владельца и админа фирмы скрыть нельзя. */
export function canMuteAuthor(m: ModTarget, ctx: ModCtx): boolean {
  return canReportMessage(m, ctx) && ctx.authorRole !== "owner" && ctx.authorRole !== "admin";
}

/** Убирает сообщения скрытых авторов и скрытые сообщения; порядок сохраняет. */
export function applyModeration<T extends { id: string; author_id: string | null }>(
  messages: T[],
  mod: { mutedAuthors: Set<string>; hiddenMessages: Set<string> },
): T[] {
  return messages.filter(
    (m) => !mod.hiddenMessages.has(m.id) && !(m.author_id && mod.mutedAuthors.has(m.author_id)),
  );
}

/** Текст для жалобы: до 4000 графем, пустое — null. */
export function reportSnapshot(body: string | null): string | null {
  if (!body) return null;
  const g = graphemes(body);
  return g.length <= REPORT_SNAPSHOT_MAX ? body : g.slice(0, REPORT_SNAPSHOT_MAX).join("");
}

/** Первая непустая строка, не длиннее 80 знаков. */
export function reportExcerpt(snapshot: string | null): string {
  const line = (snapshot ?? "").split(/\r?\n/).map((l) => l.trim()).find((l) => l) ?? "";
  const g = graphemes(line);
  return g.length <= EXCERPT_MAX ? line : g.slice(0, EXCERPT_MAX).join("");
}
