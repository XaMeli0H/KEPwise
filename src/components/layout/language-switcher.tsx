// src/components/layout/language-switcher.tsx
"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { LOCALES, LOCALE_LABELS, type Locale } from "@/lib/i18n/messages";
import { setLocale } from "@/lib/actions/locale";

export function LanguageSwitcher() {
  const { locale, t } = useI18n();
  const router = useRouter();
  const [pending, startChange] = useTransition();

  return (
    <select
      aria-label={t("language")}
      value={locale}
      disabled={pending}
      onChange={(e) => {
        const next = e.target.value as Locale;
        startChange(async () => {
          try {
            await setLocale(next);
            router.refresh();
          } catch {
            /* keep current locale on failure */
          }
        });
      }}
      className="min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm disabled:opacity-50"
    >
      {LOCALES.map((l) => (
        <option key={l} value={l}>
          {LOCALE_LABELS[l]}
        </option>
      ))}
    </select>
  );
}
