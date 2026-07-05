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
