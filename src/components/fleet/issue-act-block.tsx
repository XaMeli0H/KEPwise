"use client";

// Акт, которым машину выдали, — свёрнутым блоком в мастере возврата.
//
// Свёрнут намеренно: в девяти случаях из десяти принимающему хватает строки
// «выдали тогда-то на таком-то пробеге», а разворачивают его, когда спор.
import Link from "next/link";
import { useI18n } from "@/lib/i18n/context";
import { formatDate } from "@/lib/i18n/datetime";
import type { IssueActSummary } from "@/lib/fleet/last-handover";

export function IssueActBlock({ act }: { act: IssueActSummary | null }) {
  const { t, locale } = useI18n();
  if (!act) {
    return (
      <p className="rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
        {t("handoverIssueActNone")}
      </p>
    );
  }

  return (
    <details className="rounded-2xl border border-border">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 p-4 text-sm">
        <span className="font-semibold">{t("handoverIssueAct")}</span>
        <span className="text-muted-foreground">
          {formatDate(act.issuedOn, null, locale)} ·{" "}
          {/* Пробег акта исправлен (221): подписанное зачёркнуто, рядом верное. */}
          {act.correctedKm != null ? (
            <>
              <s>{act.odometerKm.toLocaleString(locale)}</s> → {act.correctedKm.toLocaleString(locale)}
            </>
          ) : (
            act.odometerKm.toLocaleString(locale)
          )}{" "}
          {t("km")}
        </span>
      </summary>
      <div className="space-y-2 border-t border-border p-4 text-sm">
        {act.note && <p className="text-muted-foreground">{act.note}</p>}
        {act.signerNames.length > 0 && (
          <p className="text-xs text-muted-foreground">{act.signerNames.join(" · ")}</p>
        )}
        <Link
          href={act.reportUrl}
          // Отчёт — route handler, не страница: без этого Link префетчит его как RSC и получает 404.
          prefetch={false}
          target="_blank"
          rel="noopener"
          className="inline-block text-xs font-medium text-accent"
        >
          {t("handoverOpenAct")}
        </Link>
      </div>
    </details>
  );
}
