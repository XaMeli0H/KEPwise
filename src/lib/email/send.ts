// Отправка письма через Resend REST API. Если RESEND_API_KEY не задан — тихо ничего не делаем
// (фича включается автоматически, как только ключ появится в окружении).
export async function sendEmail(to: string, subject: string, html: string): Promise<boolean> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM ?? "KEPwise <onboarding@resend.dev>";
  if (!key || !to?.trim()) return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to, subject, html }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
