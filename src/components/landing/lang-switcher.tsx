"use client";

import { LOCALES, LOCALE_LABELS, resolveLocale, type Locale } from "@/lib/i18n/locales";
import { landingPath } from "@/lib/landing/paths";

// Переключатель языка лендинга: пишет cookie kepwise-locale (тот же, что
// использует /login и приложение) и открывает адрес выбранного языка (`/ru`,
// `/de`, …; спек 2026-11-24-site-locale-urls). Кука нужна, хотя язык страницы
// задаёт адрес: по ней «/» в следующий раз приведёт на выбранный язык, и форма
// входа откроется на нём же. Полная загрузка, а не router.push: `<html lang>`
// рисует корневой layout, при мягком переходе он не перерисовывается.
export function LangSwitcher({ current }: { current: Locale }) {
  return (
    <select
      aria-label="Sprache / Language"
      value={current}
      onChange={(e) => {
        // И кука, и адрес — только из списка языков: значение поля идёт через resolveLocale.
        const next = resolveLocale(e.target.value);
        document.cookie = `kepwise-locale=${next}; path=/; max-age=31536000; samesite=lax`;
        window.location.assign(landingPath(next));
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
