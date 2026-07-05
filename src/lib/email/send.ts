// Отправка письма через Resend REST API. Если RESEND_API_KEY не задан — тихо ничего не делаем
// (фича включается автоматически, как только ключ появится в окружении или кабинете владельца).

import { getSecret } from "@/lib/platform/secrets";

export interface EmailAttachment {
  filename: string;
  /** Содержимое файла в base64. */
  content: string;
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
  if (!key) return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to,
        subject,
        html,
        ...(attachments?.length ? { attachments } : {}),
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
