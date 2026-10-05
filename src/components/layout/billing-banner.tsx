"use client";

import Link from "next/link";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";
import { useI18n } from "@/lib/i18n/context";
import { CONTACT_HREF } from "@/lib/landing/copy";
import type { BillingContext } from "@/types/database";
import { billingBannerState } from "@/lib/billing/banner";

type Severity = "warning" | "danger";

const STYLE: Record<Severity, string> = {
  // Жёлтый — до конца пробного периода неделя.
  warning: "border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300",
  // Красный — три дня и меньше, или доступ к изменениям уже закрыт (только просмотр).
  danger: "border-red-500/45 bg-red-500/12 text-red-700 dark:text-red-300",
};

// Тонкая карточка состояния подписки по центру контентной колонки. Когда и кому её
// показывать, решает billingBannerState (пороги 7/3 дня, решение владельца 05.10).
export function BillingBanner({ billing, canSeeBilling }: { billing: BillingContext; canSeeBilling: boolean }) {
  const { t } = useI18n();
  const state = billingBannerState(billing, canSeeBilling);
  if (!state) return null;

  const severity: Severity = state.kind === "read_only" ? "danger" : state.severity;
  const icon: AppIconName = state.kind === "read_only" ? "lock" : severity === "danger" ? "warn" : "clock";
  const text =
    state.kind === "read_only" ? t("billingReadOnlyBanner") : t("billingTrialEndsIn").replace("{days}", String(state.daysLeft));
  // Прямой контакт — когда доступ уже только на чтение и в последние три дня пробного:
  // оплаты в программе нет, это разговор с нами, и ссылка «Оплатить» на страницу без
  // оплаты была обещанием, которого страница не держит (QA 05.10, R5).
  const showSupport = state.kind === "read_only" || state.severity === "danger";

  return (
    <div
      className={`mb-3 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-2xl border px-4 py-2.5 text-center text-sm ${STYLE[severity]}`}
    >
      <span className="inline-flex items-center gap-1.5">
        <AppIcon name={icon} className="inline size-4 shrink-0 -translate-y-px" />
        {text}
      </span>
      {state.showPay && (
        <Link href="/settings/billing" className="font-medium underline underline-offset-2">
          {t("billingMyTitle")}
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
