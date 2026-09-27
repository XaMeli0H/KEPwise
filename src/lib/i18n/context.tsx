"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { Locale } from "./locales";
import { translateActionError } from "./action-errors";
import { interpolate } from "./interpolate";

// Type-only import of Locale above is erased at compile time, so this client
// module does NOT pull the full messages.ts (all 6 locales) into the browser
// bundle. The provider receives only the active locale's flat dictionary as a
// prop (serialized once in the streamed payload).
type Dict = Record<string, string>;

const I18nContext = createContext<{
  locale: Locale;
  t: (key: string) => string;
  /** Перевод с подстановкой `{name}` — клиентская замена `tFormat` из messages.ts. */
  tf: (key: string, params: Record<string, string | number>) => string;
  tError: (raw?: string | null) => string;
}>({
  locale: "de",
  t: (key) => key,
  tf: (key, params) => interpolate(key, params),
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
    // Код с деталью (`errTourNumberTaken:6402`) — перевод кода + деталь в `{n}`.
    const text = raw ? translateActionError(messages, raw) : null;
    if (text !== null) return text;
    if (raw) console.error("[action error]", raw);
    return messages["error"] ?? "Error";
  };
  return (
    <I18nContext.Provider
      value={{
        locale,
        t: (key) => messages[key] ?? key,
        tf: (key, params) => interpolate(messages[key] ?? key, params),
        tError,
      }}
    >
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  return useContext(I18nContext);
}
