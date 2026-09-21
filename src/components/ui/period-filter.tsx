// src/components/ui/period-filter.tsx
// Server component: a row of period chips rendered as links (?period=…), so the
// filter works without client JS and the URL is shareable. The default period
// links to the clean path (no query).
import Link from "next/link";
import { t, type Locale } from "@/lib/i18n/messages";
import { PERIODS, DEFAULT_PERIOD, type Period } from "@/lib/period";

const LABEL: Record<Period, string> = {
  month: "periodMonth",
  quarter: "periodQuarter",
  year: "periodYear",
  all: "periodAll",
};

export function PeriodFilter({
  basePath,
  current,
  locale,
}: {
  basePath: string;
  current: Period;
  locale: Locale;
}) {
  return (
    <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
      {PERIODS.map((p) => {
        const href = p === DEFAULT_PERIOD ? basePath : `${basePath}?period=${p}`;
        const active = current === p;
        return (
          <Link replace
            key={p}
            href={href}
            scroll={false}
            className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium ${
              active
                ? "border-accent bg-accent text-accent-foreground"
                : "border-border bg-card text-muted-foreground"
            }`}
          >
            {t(locale, LABEL[p])}
          </Link>
        );
      })}
    </div>
  );
}
