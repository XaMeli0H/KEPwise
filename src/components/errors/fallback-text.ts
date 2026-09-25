// src/components/errors/fallback-text.ts — тексты экрана сбоя для корневой границы.
//
// Корневая граница ошибок (app/error.tsx, app/global-error.tsx) ловит сбой самой
// оболочки — например, базу, не ответившую при сборке сессии. Провайдера
// переводов там ещё нет (он живёт в оболочке), а messages.ts в браузер не
// везём (client-bundle.test.ts). Поэтому пять фраз лежат здесь копией, а
// fallback-text.test.ts сверяет их со словарём: поменяли перевод — тест
// скажет, что вставить.

import type { Locale } from "@/lib/i18n/locales";
import type { ErrorTexts } from "./error-panel";

export const FALLBACK_ERROR_TEXT: Record<Locale, ErrorTexts> = {
  de: {
    title: "Hier ist etwas schiefgelaufen",
    hint: "Die Seite konnte nicht geladen werden. Versuch es noch einmal – meistens hilft das.",
    retry: "Noch einmal versuchen",
    back: "Zurück",
    code: "Fehlercode",
  },
  ru: {
    title: "Здесь что-то пошло не так",
    hint: "Страница не загрузилась. Попробуй ещё раз — обычно это помогает.",
    retry: "Повторить",
    back: "Назад",
    code: "Код ошибки",
  },
  ro: {
    title: "Ceva nu a mers bine aici",
    hint: "Pagina nu s-a încărcat. Încearcă din nou – de obicei ajută.",
    retry: "Încearcă din nou",
    back: "Înapoi",
    code: "Cod eroare",
  },
  en: {
    title: "Something went wrong here",
    hint: "The page didn't load. Try again — that usually helps.",
    retry: "Try again",
    back: "Back",
    code: "Error code",
  },
  tr: {
    title: "Burada bir şeyler ters gitti",
    hint: "Sayfa yüklenemedi. Tekrar dene – genellikle işe yarar.",
    retry: "Tekrar dene",
    back: "Geri",
    code: "Hata kodu",
  },
  pl: {
    title: "Coś tu poszło nie tak",
    hint: "Strona się nie załadowała. Spróbuj ponownie – zwykle to pomaga.",
    retry: "Spróbuj ponownie",
    back: "Wróć",
    code: "Kod błędu",
  },
};

/** Язык документа (`<html lang>` ставит корневой layout) → тексты; незнакомый — немецкий. */
export function fallbackErrorText(lang: string | null | undefined): ErrorTexts {
  return FALLBACK_ERROR_TEXT[(lang ?? "") as Locale] ?? FALLBACK_ERROR_TEXT.de;
}
