"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { Locale } from "./messages";
import { ACTION_ERROR_ALIASES } from "./action-errors";

// Type-only import of Locale above is erased at compile time, so this client
// module does NOT pull the full messages.ts (all 6 locales) into the browser
// bundle. The provider receives only the active locale's flat dictionary as a
// prop (serialized once in the streamed payload).
type Dict = Record<string, string>;

const I18nContext = createContext<{
  locale: Locale;
  t: (key: string) => string;
  tError: (raw?: string | null) => string;
}>({
  locale: "de",
  t: (key) => key,
  tError: () => "Error",
});

export function I18nProvider({
  locale,
  messages,
  children,
}: {
  locale: Locale;
  messages: Dict;
  children: ReactNode;
}) {
  // Ошибка server action → текст для пользователя. Технические коды переводим
  // через ACTION_ERROR_ALIASES; всё, чего нет в словаре (сырой текст Postgres,
  // неизвестный код), маскируем общим "error" и логируем — на любой локали
  // пользователь никогда не видит snake_case или английские внутренности.
  const tError = (raw?: string | null): string => {
    const key = raw ? (ACTION_ERROR_ALIASES[raw] ?? raw) : "error";
    if (messages[key] !== undefined) return messages[key];
    if (raw) console.error("[action error]", raw);
    return messages["error"] ?? "Error";
  };
  return (
    <I18nContext.Provider value={{ locale, t: (key) => messages[key] ?? key, tError }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  return useContext(I18nContext);
}
