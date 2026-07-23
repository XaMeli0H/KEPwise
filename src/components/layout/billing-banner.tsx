"use client";

import Link from "next/link";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";
import { useI18n } from "@/lib/i18n/context";
import { CONTACT_HREF } from "@/lib/landing/copy";
import type { BillingContext } from "@/types/database";

// Порог «скоро истекает»: с этого числа оставшихся дней баннер желтеет.
const URGENT_DAYS = 3;

type Severity = "info" | "warning" | "danger";

const STYLE: Record<Severity, string> = {
  // Спокойный, «слитый» с интерфейсом (как приглушённая карточка).
  info: "border-border bg-muted/50 text-muted-foreground",
  // Жёлтый — скоро истекает / просрочка в грейсе.
  warning: "border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300",
  // Красный — доступ к изменениям закрыт (только просмотр).
  danger: "border-red-500/45 bg-red-500/12 text-red-700 dark:text-red-300",
};
const ICON: Record<Severity, AppIconName> = { info: "clock", warning: "warn", danger: "lock" };

// Тонкая карточка состояния подписки по центру контентной колонки. Цвет — по серьёзности.
export function BillingBanner({ billing }: { billing: BillingContext }) {
  const { t } = useI18n();

  let severity: Severity | null = null;
  let text = "";
  let showPay = false;
  // Когда доступ уже только на чтение (подписка окончена) — даём прямой контакт.
  const showSupport = billing.accessLevel === "read_only";

  if (billing.accessLevel === "read_only") {
    severity = "danger";
    text = t("billingReadOnlyBanner");
    showPay = true;
  } else if (billing.inGrace) {
    severity = "warning";
    text = t("billingGraceWarning").replace("{days}", String(billing.daysLeft ?? 0));
    showPay = true;
  } else if (billing.inTrial) {
    const urgent = billing.daysLeft != null && billing.daysLeft <= URGENT_DAYS;
    severity = urgent ? "warning" : "info";
    text = t("billingTrialEndsIn").replace("{days}", String(billing.daysLeft ?? 0));
    showPay = urgent;
  }

  if (!severity) return null;

  return (
    <div
      className={`mb-3 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-2xl border px-4 py-2.5 text-center text-sm ${STYLE[severity]}`}
    >
      <span className="inline-flex items-center gap-1.5">
        <AppIcon name={ICON[severity]} className="inline size-4 shrink-0 -translate-y-px" />
        {text}
      </span>
      {showPay && (
        <Link href="/" className="font-medium underline underline-offset-2">
          {t("billingPayCta")}
        </Link>
      )}
      {showSupport && (
        <a
          href={CONTACT_HREF}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-medium underline underline-offset-2"
        >
          <AppIcon name="support" className="inline size-3.5 -translate-y-px" />
          {t("contactSupport")}
        </a>
      )}
    </div>
  );
}
