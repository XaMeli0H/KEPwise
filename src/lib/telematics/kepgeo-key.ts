// Секрет TELEMATICS_CREDENTIALS один на всех провайдеров: у Reveal там логин и
// пароль, у KEPgeo — ключ. «Секрет непустой» не значит «ключ KEPgeo есть» —
// на этом кабинет показывал «ключ сохранён» после перехода фирмы на Reveal и
// включал KEPgeo без ключа (прогон 25.09).
export function hasKepgeoKey(secret: string | null | undefined): boolean {
  if (!secret) return false;
  try {
    const parsed = JSON.parse(secret) as { apiKey?: unknown };
    return typeof parsed.apiKey === "string" && parsed.apiKey.trim().length > 0;
  } catch {
    return false;
  }
}
