// Форматирование даты/времени для печатных отчётов (повреждения, передача).
// Без I/O — не может жить в файле "use server" (там export = Server Action).

import type { Locale } from '@/lib/i18n/messages'
import { intlLocale } from '@/lib/i18n/datetime'

export function orgDateStr(locale: Locale, timezone: string | null, at: Date = new Date()): string {
  // Через `intlLocale`: штамп стоит в подписанном акте, и `en` у Intl это
  // 9/14/26 по-американски. В приложении рядом при этом 14/09/2026.
  return new Intl.DateTimeFormat(intlLocale(locale), {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: timezone ?? 'Europe/Berlin',
  }).format(at)
}
