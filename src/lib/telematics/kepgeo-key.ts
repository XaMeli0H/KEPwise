// В секрете TELEMATICS_CREDENTIALS у фирм, подключавших Reveal/Geotab до 01.10,
// мог остаться их логин и пароль. «Секрет непустой» не значит «ключ KEPgeo
// есть» — на этом кабинет показывал «ключ сохранён» и включал KEPgeo без
// ключа (прогон 25.09).
export function hasKepgeoKey(secret: string | null | undefined): boolean {
  if (!secret) return false;
  try {
    const parsed = JSON.parse(secret) as { apiKey?: unknown };
    return typeof parsed.apiKey === "string" && parsed.apiKey.trim().length > 0;
  } catch {
    return false;
  }
}
