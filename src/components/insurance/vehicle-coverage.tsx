// Строка в карточке машины: чем она застрахована.
//
// Это подсказка, а не форма. Заводят полис в разделе «Страховки», а здесь видно
// подходящий — свой, а если своего нет, то флотский, и тогда честно написано,
// что он на весь парк.
import Link from "next/link";
import { insuranceKindInfo } from "@/lib/insurance/kinds";
import { t, type Locale } from "@/lib/i18n/messages";
import type { InsurancePolicy } from "@/types/database";

export function VehicleCoverage({
  policy,
  locale,
  hasDocumentInsurance = false,
}: {
  policy: InsurancePolicy | null;
  locale: Locale;
  /**
   * Есть ли у машины страховка, заведённая документом. Пока полисы живут и в
   * реестре, и в документах, писать «страховки нет» при заполненном документе
   * было бы враньём: ниже, в документах, она видна. Тогда блок молчит, а не
   * спорит сам с собой.
   */
  hasDocumentInsurance?: boolean;
}) {
  if (!policy) {
    if (hasDocumentInsurance) return null;
    return (
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-1 text-sm font-semibold">{t(locale, "insTitle")}</p>
        <p className="text-sm text-muted-foreground">{t(locale, "insNoCoverage")}</p>
      </section>
    );
  }

  const info = insuranceKindInfo(policy.kind);
  const title =
    policy.kind === "other" && policy.kind_note
      ? policy.kind_note
      : t(locale, info?.labelKey ?? "optionOther");

  return (
    <Link
      href={`/insurance/${policy.id}`}
      className="block rounded-2xl bg-card p-4 shadow-sm active:opacity-80"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold">{t(locale, "insTitle")}</p>
          <p className="truncate text-sm">{title}</p>
          <p className="truncate text-xs text-muted-foreground">
            {[policy.insurer, policy.policy_number].filter(Boolean).join(" · ")}
          </p>
          {policy.scope === "fleet" && (
            <p className="mt-1 text-xs text-muted-foreground">
              {t(locale, "insCoveredByFleet")}
            </p>
          )}
        </div>
        <span className="shrink-0 text-xs text-muted-foreground">›</span>
      </div>
    </Link>
  );
}
