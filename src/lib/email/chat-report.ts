// Письмо владельцу платформы о жалобе на сообщение чата (274, спек § 7).
// Чистая сборка темы и html без I/O: отправку, адрес и лимиты решает действие
// (`reportChatMessage`). Текст по-русски — читает владелец, не клиент.
import type { ChatReportReason } from "@/types/database";

/** Снимок в письме — первые 500 знаков; целиком он в кабинете. */
const SNAPSHOT_IN_EMAIL = 500;

const REASON_RU: Record<ChatReportReason, string> = {
  abuse: "Оскорбление",
  threat: "Угроза",
  spam: "Спам",
  personal_data: "Личные данные",
  other: "Другое",
};

export interface ChatReportEmailInput {
  companyName: string;
  createdAt: string;
  timezone: string;
  reason: ChatReportReason;
  comment: string | null;
  snapshot: string | null;
  reporter: { name: string | null; email: string | null };
  author: { name: string | null; email: string | null };
  cabinetUrl: string;
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function when(iso: string, timezone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  try {
    return new Intl.DateTimeFormat("de-DE", {
      timeZone: timezone || "Europe/Berlin",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  } catch {
    return d.toISOString();
  }
}

function person(p: { name: string | null; email: string | null }): string {
  const name = (p.name ?? "").trim() || "—";
  const email = (p.email ?? "").trim();
  return email ? `${esc(name)} &lt;${esc(email)}&gt;` : esc(name);
}

export function chatReportEmail(input: ChatReportEmailInput): { subject: string; html: string } {
  const chars = Array.from(input.snapshot ?? "");
  const snapshot = chars.length
    ? esc(chars.slice(0, SNAPSHOT_IN_EMAIL).join("")) + (chars.length > SNAPSHOT_IN_EMAIL ? "…" : "")
    : "— (текста нет: только вложения или снимок стёрт)";
  const comment = (input.comment ?? "").trim();
  const reason = REASON_RU[input.reason] ?? input.reason;
  const row = (label: string, value: string) =>
    `<tr><td style="padding:4px 12px 4px 0;color:#666;vertical-align:top">${label}</td><td style="padding:4px 0">${value}</td></tr>`;
  const html = [
    `<div style="font-family:system-ui,sans-serif;font-size:14px;line-height:1.5">`,
    `<p><strong>Жалоба на сообщение в чате фирмы «${esc(input.companyName)}»</strong></p>`,
    `<table style="border-collapse:collapse">`,
    row("Фирма", esc(input.companyName)),
    row("Когда", esc(when(input.createdAt, input.timezone))),
    row("Причина", esc(reason)),
    row("Комментарий", comment ? esc(comment) : "—"),
    row("Пожаловался", person(input.reporter)),
    row("Автор", person(input.author)),
    `</table>`,
    `<p style="margin-top:12px;color:#666">Сообщение (первые ${SNAPSHOT_IN_EMAIL} знаков):</p>`,
    `<blockquote style="margin:0;padding:8px 12px;border-left:3px solid #ccc;white-space:pre-wrap">${snapshot}</blockquote>`,
    `<p style="margin-top:16px"><a href="${esc(input.cabinetUrl)}">Открыть жалобы в кабинете</a></p>`,
    `</div>`,
  ].join("\n");
  return { subject: `Жалоба в чате: ${input.companyName} — ${reason}`, html };
}
