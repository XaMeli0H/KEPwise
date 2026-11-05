import type { Locale } from "@/lib/i18n/locales";

const BY_COUNTRY: Record<string, Locale> = {
  RO: "ro",
  TR: "tr",
  PL: "pl",
  RU: "ru",
  UA: "ru",
  BY: "ru",
  MD: "ru",
  KZ: "ru",
};

/** Язык ссылки по гражданству (ISO alpha-2); неизвестное — немецкий. */
export function guessLocale(nationality: string | null): Locale {
  if (!nationality) return "de";
  return BY_COUNTRY[nationality.trim().toUpperCase()] ?? "de";
}
