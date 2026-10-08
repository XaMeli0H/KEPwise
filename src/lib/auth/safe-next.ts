// Санитайз redirect-параметра `?next=` после логина.
//
// Историческая проверка `raw.startsWith("/") && !raw.startsWith("//")` не ловила
// backslash-форму `/\evil.com`: строка начинается с одного `/`, но браузер
// нормализует `/\` → `//` (protocol-relative) и уводит на внешний домен —
// open redirect. Здесь резолвим путь против фиксированного origin и разрешаем
// только тот же origin.
const BASE = "https://kepwise.internal";

export function safeNextPath(raw: unknown, fallback = "/fleet"): string {
  if (typeof raw !== "string" || raw.length === 0) return fallback;
  // Должен быть корневой путь и не protocol-relative (`//`) и не backslash-обход (`/\`).
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) {
    return fallback;
  }
  try {
    const u = new URL(raw, BASE);
    // Любая нормализация, уводящая на другой origin, — отклоняем.
    if (u.origin !== BASE) return fallback;
    // Проверка входа на `//` не видит того, что появляется ПОСЛЕ нормализации:
    // `/.//evil.com`, `/a/..//evil.com`, `/%2e//evil.com` схлопываются в путь
    // `//evil.com…`, а браузер читает такой Location как protocol-relative — чужой
    // хост (ревью 08.10). Проверяем и результат.
    const path = u.pathname + u.search + u.hash;
    if (path.startsWith("//") || path.startsWith("/\\")) return fallback;
    return path;
  } catch {
    return fallback;
  }
}
