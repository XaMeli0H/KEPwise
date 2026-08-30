// Форматирование даты/времени для печатных отчётов (повреждения, передача).
// Без I/O — не может жить в файле "use server" (там export = Server Action).

import type { Locale } from '@/lib/i18n/messages'

export function orgDateStr(locale: Locale, timezone: string | null): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: timezone ?? 'Europe/Berlin',
  }).format(new Date())
}
