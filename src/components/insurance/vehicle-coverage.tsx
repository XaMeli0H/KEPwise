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
  addHref = null,
}: {
  policy: InsurancePolicy | null;
  locale: Locale;
  /** Куда завести полис именно на эту машину — реестр страховок машины не предлагает. */
  addHref?: string | null;
}) {
  // Показываем блок только тем, у кого есть доступ к страховкам, — иначе
  // «полиса нет» означало бы «я его не вижу», а выглядело как факт. Проверку
  // делает страница: здесь её не повторяем.
  if (!policy) {
    return (
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-1 text-sm font-semibold">{t(locale, "insTitle")}</p>
        <p className="text-sm text-muted-foreground">{t(locale, "insNoCoverage")}</p>
        {addHref && (
          <Link href={addHref} className="mt-2 inline-block text-sm font-medium text-accent hover:underline">
            ＋ {t(locale, "insAddVehiclePolicy")}
          </Link>
        )}
      </section>
    );
  }

  const info = insuranceKindInfo(policy.kind);
  const title =
    policy.kind === "other" && policy.kind_note
      ? policy.kind_note
      : t(locale, info?.labelKey ?? "optionOther");

  return (
    <Link prefetch={false}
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
