"use client";

// Баннер владельцу/админу организации: служба поддержки просит доступ к данным.
// Явная кнопка «Одобрить» с предупреждающим текстом заменяет consent-чекбокс
// (B2B, Art. 28 DSGVO — доступ по договору обработки, момент согласия пишется
// в support_consent_at). Отключить доступ можно в Настройках в любой момент.

import { useState, useTransition } from "react";
import { usePathname } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { useI18n } from "@/lib/i18n/context";
import { approveSupportRequest, rejectSupportRequest } from "@/lib/actions/organization";
import { pickResetHref } from "@/lib/auth/scope";

export function SupportRequestBanner({
  requestId,
  reason,
  createdAt,
  allScope = false,
}: {
  requestId: string;
  reason: string;
  createdAt: string;
  /** «Все локации» (/qa 08.10, R1): решение — правка, общий вид только читает. */
  allScope?: boolean;
}) {
  const { t, tError } = useI18n();
  const pathname = usePathname();
  const [pending, start] = useTransition();
  const [done, setDone] = useState(false);
  if (done) return null;

  const decide = (approve: boolean) =>
    start(async () => {
      const r = approve
        ? await approveSupportRequest(requestId)
        : await rejectSupportRequest(requestId);
      // «Уже обработан» (второй админ успел) — просто убираем баннер.
      if (r.ok || r.error === "supportRequestDecided") setDone(true);
      else alert(tError(r.error));
    });

  return (
    <div className="mb-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 shadow-sm">
      <p className="text-sm font-semibold"><AppIcon name="support" className="inline size-4 -translate-y-px" /> {t("supportRequestBannerTitle")}</p>
      <p className="mt-1 text-xs text-muted-foreground">{t("supportRequestBannerText")}</p>
      <p className="mt-2 text-xs">
        <span className="text-muted-foreground">{t("supportRequestReasonLabel")}: </span>
        <span className="font-medium">{reason}</span>
        <span className="text-muted-foreground"> · {createdAt.slice(0, 10)}</span>
      </p>
      {/* В общем виде вместо кнопок — причина и выход в локацию с возвратом на
          эту же страницу: там баннер покажет кнопки. Обычная `<a>`: GET снимает куку. */}
      {allScope ? (
        <p className="mt-3 text-xs">
          <span className="text-muted-foreground">{t("allLocPickToEditShort")}</span>
          <span className="text-muted-foreground"> · </span>
          <a href={pickResetHref(pathname || "/tools")} className="text-accent underline">
            {t("allLocReportPick")}
          </a>
        </p>
      ) : (
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={() => decide(true)}
            className="min-h-10 flex-1 rounded-full bg-accent text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {t("supportRequestApprove")}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => decide(false)}
            className="min-h-10 flex-1 rounded-full border border-border text-sm font-medium disabled:opacity-50"
          >
            {t("supportRequestReject")}
          </button>
        </div>
      )}
    </div>
  );
}
