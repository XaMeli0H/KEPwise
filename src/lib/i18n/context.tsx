"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { Locale } from "./messages";

// Type-only import of Locale above is erased at compile time, so this client
// module does NOT pull the full messages.ts (all 6 locales) into the browser
// bundle. The provider receives only the active locale's flat dictionary as a
// prop (serialized once in the streamed payload).
type Dict = Record<string, string>;

const I18nContext = createContext<{ locale: Locale; t: (key: string) => string }>({
  locale: "de",
  t: (key) => key,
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
  return (
    <I18nContext.Provider value={{ locale, t: (key) => messages[key] ?? key }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  return useContext(I18nContext);
}
