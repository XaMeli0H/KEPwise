"use client";

import { createContext, useContext, type ReactNode } from "react";
import { t, type Locale } from "./messages";

const I18nContext = createContext<{ locale: Locale; t: (key: string) => string }>({
  locale: "de",
  t: (key) => key,
});

export function I18nProvider({
  locale,
  children,
}: {
  locale: Locale;
  children: ReactNode;
}) {
  return (
    <I18nContext.Provider value={{ locale, t: (key) => t(locale, key) }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  return useContext(I18nContext);
}
