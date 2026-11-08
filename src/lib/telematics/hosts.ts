// Адрес KEPgeo, который можно сохранить (анти-SSRF и защита
// сохранённого ключа). Чистые функции: server action с «use server» не может
// экспортировать их для тестов, а без тестов проверка тихо разъезжается.
//
// Пустое значение допустимо: драйвер возьмёт свой адрес по умолчанию. Схема —
// только https, хост — только kepwise.de или kepgeo.de (второй — до конца
// переезда, см. спек 2026-11-08), с поддоменами. Иначе держатель права
// «Телематика» подставлял свой сервер, жал «проверить связь», и сохранённый
// ключ фирмы уходил туда заголовком (ревью безопасности 15.09, KEPgeo).

// Корни, на которых допустим адрес KEPgeo.
export const KEPGEO_ALLOWED_ROOTS: readonly string[] = ["kepwise.de", "kepgeo.de"];

function httpsHost(value: string): string | null {
  try {
    const u = new URL(value);
    return u.protocol === "https:" ? u.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

export function validKepgeoBaseUrl(value: string, env: string | undefined = process.env.NODE_ENV): boolean {
  if (!value) return true;
  // Локальный стек Telematic — только вне прода: в бою ключ фирмы на
  // «localhost» уходить не должен ни при каких условиях, а разработчику иначе
  // не проверить связь живьём. Допускается и http: прослойка API слушает
  // 127.0.0.1:8090 без TLS, а Caddy локально /v1 не проксирует.
  if (env !== "production") {
    try {
      const u = new URL(value);
      if ((u.hostname === "localhost" || u.hostname === "127.0.0.1") && (u.protocol === "https:" || u.protocol === "http:")) return true;
    } catch {
      return false;
    }
  }
  const host = httpsHost(value);
  return host !== null && KEPGEO_ALLOWED_ROOTS.some((root) => host === root || host.endsWith("." + root));
}
