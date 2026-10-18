// src/components/warenschaden/link-flags.tsx — метки связи требования с жалобой.
// Красная «без жалобы»: Auftraggeber не дал разобраться. Жёлтая «подпись была»: оспорить.
// Пояснения (`…Hint`) — в карточке; в списке — короткая метка с подсказкой в title.
import { t, type Locale } from "@/lib/i18n/messages";

export function LinkFlags({
  noPrior,
  priorSignature,
  locale,
}: {
  noPrior: boolean;
  priorSignature: boolean;
  locale: Locale;
}) {
  if (!noPrior && !priorSignature) return null;
  const cls = "inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium";
  return (
    <span className="inline-flex flex-wrap gap-1">
      {noPrior && (
        <span className={`${cls} bg-danger/15 text-danger`} title={t(locale, "uhbNoPriorHint")}>
          {t(locale, "uhbNoPrior")}
        </span>
      )}
      {priorSignature && (
        <span className={`${cls} bg-warning/15 text-warning`} title={t(locale, "uhbPriorSignatureHint")}>
          {t(locale, "uhbPriorSignature")}
        </span>
      )}
    </span>
  );
}
