// Чистая логика показа машинного перевода заметки: оригинал — первичная запись
// (доказательство), перевод показывается слоем поверх только если он есть,
// отличается от оригинала и язык зрителя не совпадает с языком оригинала.

import type { Locale } from '@/lib/i18n/messages'

/** Кэш переводов заметки; src — определённый переводчиком язык оригинала. */
export type NoteTranslations = { src?: string } & Partial<Record<Locale, string>>

export function pickNoteTranslation(
  i18n: NoteTranslations | null | undefined,
  locale: Locale,
  original: string | null | undefined,
): string | null {
  if (!i18n || !original?.trim()) return null
  if (i18n.src === locale) return null
  const tr = i18n[locale]
  if (typeof tr !== 'string' || !tr.trim() || tr.trim() === original.trim()) return null
  return tr
}
