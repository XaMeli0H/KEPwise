// src/lib/i18n/plural.ts — слово, согласованное с числом: «1 Tag / 2 Tage», «2 dni / 5 dni».
//
// Формы лежат в словаре одной строкой «one:Tag;other:Tage» (как единицы склада,
// src/lib/inventory/labels.ts), категорию выбирает Intl.PluralRules языка. Чистая функция.
import { intlLocale } from "@/lib/i18n/datetime";

export function pluralWord(forms: string, n: number, locale: string): string {
  const map = new Map<string, string>();
  for (const part of forms.split(";")) {
    const i = part.indexOf(":");
    if (i > 0) map.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
    else if (part.trim()) map.set("other", part.trim());
  }
  let category = "other";
  try {
    category = new Intl.PluralRules(intlLocale(locale)).select(n);
  } catch {
    // нет правил языка — общая форма
  }
  return map.get(category) ?? map.get("other") ?? "";
}
