// src/lib/fleet/attention-text.ts
// Тексты «на что обратить внимание» по машине (10.12): одна строка на вид
// беспокойства, нехватка вещей — одной строкой на все вещи.
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDueMonth } from "@/lib/inspection/extinguisher";
import { formatDate } from "@/lib/i18n/datetime";
import { EQUIPMENT_LABEL_KEY, type RequiredEquipment, type VehicleIssue } from "./attention";


/** «огнетушитель, сетка, папка водителя» — названия как в форме обхода. */
export function missingItemsText(locale: Locale, items: readonly RequiredEquipment[]): string {
  // Названия в форме — с заглавной; посреди фразы («Нет в машине: огнетушитель, …»)
  // строчная. В немецком существительные всегда с заглавной.
  const label = (k: RequiredEquipment) => {
    const s = t(locale, EQUIPMENT_LABEL_KEY[k]);
    return locale === "de" ? s : s.charAt(0).toLocaleLowerCase(locale) + s.slice(1);
  };
  return items.map(label).join(", ");
}

export function issueText(locale: Locale, issue: VehicleIssue): string {
  switch (issue.kind) {
    case "missing":
      return tFormat(locale, "attnMissing", { items: missingItemsText(locale, issue.items) });
    case "fx":
      return issue.daysLeft < 0
        ? tFormat(locale, "fxBannerExpired", { month: formatDueMonth(issue.due) })
        : tFormat(locale, "fxBannerSoon", { month: formatDueMonth(issue.due), days: String(issue.daysLeft) });
    case "hu": {
      const date = formatDate(issue.due, null, locale);
      return issue.daysLeft < 0
        ? tFormat(locale, "huBannerExpired", { date })
        : tFormat(locale, "huBannerSoon", { date, days: String(issue.daysLeft) });
    }
  }
}

/**
 * Метка в списке «Автопарк» — одна на машину: худшее беспокойство и «+N», если
 * их несколько (владелец 10.12: «чтобы выглядело хорошо миниатюрно»).
 */
export function issuesPill(
  locale: Locale,
  issues: readonly VehicleIssue[],
): { tone: "red" | "yellow"; text: string; more: string | null; title: string } | null {
  if (issues.length === 0) return null;
  const texts = issues.map((i) => issueText(locale, i));
  return {
    tone: issues[0].tone,
    text: texts[0],
    more: issues.length > 1 ? tFormat(locale, "attnMore", { count: String(issues.length - 1) }) : null,
    title: texts.join("\n"),
  };
}
