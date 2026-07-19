"use client";

import { LOCALES, LOCALE_LABELS, type Locale } from "@/lib/i18n/messages";

// Переключатель языка лендинга: пишет cookie kepwise-locale (тот же, что
// использует /login и приложение) и перезагружает страницу — сервер отдаст
// нужную локаль и скриншоты этой локали.
export function LangSwitcher({ current }: { current: Locale }) {
  return (
    <select
      aria-label="Sprache / Language"
      value={current}
      onChange={(e) => {
        document.cookie = `kepwise-locale=${e.target.value}; path=/; max-age=31536000; samesite=lax`;
        window.location.reload();
      }}
      className="rounded-full border border-white/20 bg-transparent px-2.5 py-1.5 text-sm font-medium text-slate-200 focus:border-blue-400 focus:outline-none [&>option]:text-slate-900"
    >
      {LOCALES.map((l) => (
        <option key={l} value={l}>
          {LOCALE_LABELS[l]}
        </option>
      ))}
    </select>
  );
}
