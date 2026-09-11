// Акт, которым машину выдали, — свёрнутым блоком в мастере возврата.
//
// Свёрнут намеренно: в девяти случаях из десяти принимающему хватает строки
// «выдали тогда-то на таком-то пробеге», а разворачивают его, когда спор.
import Link from "next/link";
import { t, type Locale } from "@/lib/i18n/messages";
import type { IssueActSummary } from "@/lib/fleet/last-handover";

export function IssueActBlock({
  act,
  locale,
}: {
  act: IssueActSummary | null;
  locale: Locale;
}) {
  if (!act) {
    return (
      <p className="rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
        {t(locale, "handoverIssueActNone")}
      </p>
    );
  }

  return (
    <details className="rounded-2xl border border-border">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 p-4 text-sm">
        <span className="font-semibold">{t(locale, "handoverIssueAct")}</span>
        <span className="text-muted-foreground">
          {act.issuedOn} · {act.odometerKm.toLocaleString(locale)} км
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
          {t(locale, "handoverOpenAct")}
        </Link>
      </div>
    </details>
  );
}
