// Машинный перевод заметок через DeepL (Free/Pro определяется по ключу).
// Вызывается один раз при фиксации; без ключа или при любой ошибке возвращает
// null — перевод никогда не блокирует сохранение доказательства.

import { LOCALES, type Locale } from '@/lib/i18n/messages'
import { getSecret } from '@/lib/platform/secrets'
import type { NoteTranslations } from '@/lib/i18n/note-translations'

const DEEPL_TARGET: Record<Locale, string> = {
  de: 'DE',
  ru: 'RU',
  ro: 'RO',
  en: 'EN-GB',
  tr: 'TR',
  pl: 'PL',
}

export async function translateNote(
  text: string | null | undefined,
): Promise<NoteTranslations | null> {
  const clean = text?.trim()
  if (!clean) return null
  const key = await getSecret('DEEPL_API_KEY') // кабинет владельца → env
  if (!key) return null
  const endpoint = key.endsWith(':fx')
    ? 'https://api-free.deepl.com/v2/translate'
    : 'https://api.deepl.com/v2/translate'
  try {
    const results = await Promise.all(
      LOCALES.map(async (locale) => {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `DeepL-Auth-Key ${key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ text: [clean], target_lang: DEEPL_TARGET[locale] }),
          signal: AbortSignal.timeout(8000),
        })
        if (!res.ok) return null
        const json = (await res.json()) as {
          translations?: { text?: string; detected_source_language?: string }[]
        }
        const tr = json.translations?.[0]
        return tr?.text ? { locale, text: tr.text, src: tr.detected_source_language } : null
      }),
    )
    const src = results.find((r) => r?.src)?.src?.slice(0, 2).toLowerCase()
    const out: NoteTranslations = src ? { src } : {}
    for (const r of results) {
      if (r && r.locale !== src) out[r.locale] = r.text
    }
    return Object.keys(out).some((k) => k !== 'src') ? out : null
  } catch {
    return null
  }
}

/**
 * Перевести пачку текстов на один язык одним запросом (Nachweis инструктажа,
 * 28.09: в немецком документе не должно быть ни слова по-русски). Пустые и уже
 * написанные на целевом языке тексты возвращаются как есть. Без ключа или при
 * сбое — исходные тексты и `translated: false`: документ выгружается всегда.
 */
export async function translateTextsTo(
  texts: string[],
  target: Locale,
): Promise<{ texts: string[]; translated: boolean }> {
  const idx = texts.map((s, i) => (s.trim() ? i : -1)).filter((i) => i >= 0)
  if (!idx.length) return { texts, translated: false }
  const key = await getSecret('DEEPL_API_KEY')
  if (!key) return { texts, translated: false }
  const endpoint = key.endsWith(':fx')
    ? 'https://api-free.deepl.com/v2/translate'
    : 'https://api.deepl.com/v2/translate'
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `DeepL-Auth-Key ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: idx.map((i) => texts[i]), target_lang: DEEPL_TARGET[target] }),
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) return { texts, translated: false }
    const json = (await res.json()) as {
      translations?: { text?: string; detected_source_language?: string }[]
    }
    const out = [...texts]
    let translated = false
    idx.forEach((i, n) => {
      const tr = json.translations?.[n]
      const src = tr?.detected_source_language?.slice(0, 2).toLowerCase()
      if (tr?.text && src && src !== target) {
        out[i] = tr.text
        translated = true
      }
    })
    return { texts: out, translated }
  } catch {
    return { texts, translated: false }
  }
}
