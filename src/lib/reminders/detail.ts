// src/lib/reminders/detail.ts — подпись напоминания на языке зрителя.
//
// Движок напоминаний (`getReminders(orgId)`) считается ОДИН раз на организацию
// и не знает, кто будет это читать: маршрутизация по ответственным происходит
// до рендера. Поэтому строки он не собирает, а отдаёт частями — ключ словаря,
// день, языконезависимый хвост, — и здесь они превращаются в текст локали
// зрителя. До 20.09 движок собирал подпись сам, фиксированной локалью "de", и
// владелец-русский читал «B-KEP 1001 · Versicherung melden · 2026-09-17».
//
// Чистая функция: ни базы, ни сессии — только напоминание и локаль.
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import { monthLabel } from "@/lib/fuel-audit/month-label";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { pluralWord } from "@/lib/i18n/plural";
import type { Reminder, ReminderParam } from "./query";

/** Дни в напоминаниях уже посчитаны в поясе фирмы — форматируем как есть. */
const DAY_TZ = "UTC";

function resolveParams(
  params: Record<string, ReminderParam> | undefined,
  locale: Locale,
): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(params ?? {})) {
    out[name] =
      typeof value !== "object"
        ? value
        : "keys" in value
          ? // Перечень посреди фразы — со строчной (кроме немецкого): «нет в машине: огнетушитель, …».
            value.keys
              .map((k) => t(locale, k))
              .map((s) => (locale === "de" ? s : s.charAt(0).toLocaleLowerCase(locale) + s.slice(1)))
              .join(", ")
          : "month" in value
          ? monthLabel(value.month.slice(0, 7), locale)
          : "plural" in value
            ? pluralWord(t(locale, value.formsKey), value.plural, locale)
            : value.params ? tFormat(locale, value.key, value.params) : t(locale, value.key);
  }
  return out;
}

function translate(
  key: string | undefined,
  params: Record<string, ReminderParam> | undefined,
  locale: Locale,
): string {
  if (!key) return "";
  return params ? tFormat(locale, key, resolveParams(params, locale)) : t(locale, key);
}

/**
 * Заголовок строки: либо готовый текст (госномер, имя), либо перевод ключа.
 * День, если он есть, приписывается через пробел — «ДТП 20.09.2026».
 */
export function reminderTitle(
  r: Pick<Reminder, "title" | "titleKey" | "titleParams" | "titleDate">,
  locale: Locale,
): string {
  const label = r.titleKey ? translate(r.titleKey, r.titleParams, locale) : r.title;
  const day = r.titleDate ? formatDate(r.titleDate, DAY_TZ, locale) : "";
  return [label, day].filter(Boolean).join(" ");
}

/**
 * Подпись строки: перевод ключа · дата · языконезависимый хвост.
 *
 * Порядок именно такой, потому что так читается человеком: сначала ЧТО
 * («Ответить органу до»), потом КОГДА («11.09.2026»), потом подробность.
 * Единица измерения (`detailUnitKey`) приписывается к числу через пробел, а не
 * отдельной частью: «12,5 л/100 км», а не «л/100 км · 12,5».
 */
export function reminderDetail(
  r: Pick<
    Reminder,
    "detail" | "detailKey" | "detailParams" | "detailDate" | "detailNumber" | "detailDigits" | "detailUnitKey"
  >,
  locale: Locale,
): string {
  const parts: string[] = [];
  const label = translate(r.detailKey, r.detailParams, locale);
  if (label) parts.push(label);
  if (r.detailDate) {
    const day = formatDate(r.detailDate, DAY_TZ, locale);
    if (day) parts.push(day);
  }
  const unit = r.detailUnitKey ? t(locale, r.detailUnitKey) : "";
  const number = r.detailNumber != null ? formatNumber(r.detailNumber, locale, r.detailDigits ?? 0) : "";
  const tail = [r.detail, number, unit].filter(Boolean).join(" ");
  if (tail) parts.push(tail);
  return parts.join(" · ");
}
