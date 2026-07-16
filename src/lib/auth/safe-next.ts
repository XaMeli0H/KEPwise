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
    return u.pathname + u.search + u.hash;
  } catch {
    return fallback;
  }
}
