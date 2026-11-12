// Отправка письма через Resend REST API. Если RESEND_API_KEY не задан — письмо не уходит
// (фича включается автоматически, как только ключ появится в окружении или кабинете владельца).
//
// Наружу — только `true` / `false`, исключений нет: письмо нигде не должно ломать действие.
// Но молча `false` не возвращаем: причина — нет ключа, отказ службы, сбой сети — ложится строкой
// в журнал сервера. 12.11.2026 письмо с итогом месяца не пришло, а в журнале не было ни слова.
// В строку не попадают ни ключ, ни адреса: служба иногда повторяет адрес в тексте отказа, а
// всё похожее на ключ (`re_…`) вырезается на случай, если она повторит и его.

import { getSecret } from "@/lib/platform/secrets";

export interface EmailAttachment {
  filename: string;
  /** Содержимое файла в base64. */
  content: string;
}

const LOG = "[email]";
/** Длиннее сообщение службы в журнале не нужно: причина — в первых словах. */
const REFUSAL_MAX = 300;
/** Служба молчит дольше — запрос обрывается: зависшая почта не держит действие до предела функции. */
const REQUEST_TIMEOUT_MS = 15_000;

/** Сообщение почтовой службы для журнала: `name: message` из её JSON, без адресов, коротко. */
function refusalText(body: string): string {
  let text = body;
  try {
    const parsed = JSON.parse(body) as { name?: unknown; message?: unknown };
    const parts = [parsed.name, parsed.message].filter((x): x is string => typeof x === "string" && x.length > 0);
    if (parts.length) text = parts.join(": ");
  } catch {
    // не JSON — начало текста как есть
  }
  return text
    .replace(/[^\s<>()"']+@[^\s<>()"']+/g, "<адрес>")
    .replace(/\bre_[A-Za-z0-9_]+/g, "<ключ>")
    .slice(0, REFUSAL_MAX);
}

export async function sendEmail(
  to: string,
  subject: string,
  html: string,
  attachments?: EmailAttachment[],
): Promise<boolean> {
  if (!to?.trim()) return false;
  const key = await getSecret("RESEND_API_KEY"); // кабинет владельца → env
  const from = process.env.EMAIL_FROM ?? "KEPwise <onboarding@resend.dev>";
  if (!key) {
    console.warn(LOG, "not sent: RESEND_API_KEY не задан ни в кабинете платформы, ни в переменных окружения");
    return false;
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      body: JSON.stringify({
        from,
        to,
        subject,
        html,
        ...(attachments?.length ? { attachments } : {}),
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error(LOG, "refused:", res.status, refusalText(body));
    }
    return res.ok;
  } catch (e) {
    console.error(LOG, "request failed:", e instanceof Error ? e.message : String(e));
    return false;
  }
}
