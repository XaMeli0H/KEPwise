// Строка полиса в реестре: главное видно сразу, подробности — по нажатию.
import Link from "next/link";
import { insuranceKindInfo } from "@/lib/insurance/kinds";
import { displayStatus } from "@/lib/insurance/coverage";
import { t, type Locale } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import type { InsurancePolicy } from "@/types/database";

const STATUS_KEY: Record<InsurancePolicy["status"], string> = {
  active: "insStatusActive",
  cancelled: "insStatusCancelled",
  expired: "insStatusExpired",
};

const STATUS_BADGE: Record<InsurancePolicy["status"], string> = {
  active: "bg-success/15 text-success",
  cancelled: "bg-muted text-muted-foreground",
  expired: "bg-danger/15 text-danger",
};

export function PolicyRow({
  policy,
  vehicleLabel,
  locale,
  today,
}: {
  policy: InsurancePolicy;
  vehicleLabel: string | null;
  locale: Locale;
  /** Сегодня в поясе компании: истёкший полис не показываем активным. */
  today: string;
}) {
  const status = displayStatus(policy, today);
  const info = insuranceKindInfo(policy.kind);
  const title =
    policy.kind === "other" && policy.kind_note
      ? policy.kind_note
      : t(locale, info?.labelKey ?? "optionOther");

  // Заказчик требует больше, чем покрывает полис — это надо видеть сразу,
  // не открывая: с таким покрытием договор формально нарушен.
  const short =
    policy.required_coverage != null &&
    policy.coverage_amount != null &&
    policy.coverage_amount < policy.required_coverage;

  const euro = (n: number) =>
    `${n.toLocaleString(locale, { maximumFractionDigits: 0 })} €`;

  return (
    <Link prefetch={false}
      href={`/insurance/${policy.id}`}
      className="block rounded-2xl bg-card p-3 shadow-sm active:opacity-80"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium">{title}</p>
          <p className="truncate text-xs text-muted-foreground">
            {[policy.insurer, policy.policy_number, vehicleLabel].filter(Boolean).join(" · ") ||
              t(locale, "insNoCoverage")}
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${STATUS_BADGE[status]}`}>
          {t(locale, STATUS_KEY[status])}
        </span>
      </div>

      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {policy.coverage_amount != null && <span>{euro(policy.coverage_amount)}</span>}
        {policy.expires_on && <span>→ {formatDate(policy.expires_on, null, locale)}</span>}
        {short && (
          <span className="rounded-full bg-warning/15 px-2 py-0.5 text-warning">
            {t(locale, "insCoverageShort")}
          </span>
        )}
      </div>
    </Link>
  );
}
