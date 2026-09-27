// Подписи стандартных пунктов приёма на всех шести языках — для поиска дублей при
// переходе на стандарт (204). Свой пункт фирма могла назвать на любом из них, поэтому
// сравниваем со всеми. Только сервер: тянет словарь целиком.
import { LOCALES, t } from "@/lib/i18n/messages";
import { DEFAULT_ITEM_LABEL_KEY } from "./onboarding-items";
import { STANDARD_ONBOARDING } from "./onboarding-standard";

export function standardLabelsAllLocales(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const { key } of STANDARD_ONBOARDING) {
    const dictKey = DEFAULT_ITEM_LABEL_KEY[key];
    out[key] = dictKey ? LOCALES.map((l) => t(l, dictKey)) : [];
  }
  return out;
}
