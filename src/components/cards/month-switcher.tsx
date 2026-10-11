// Выбор месяца для реестра карт. Стрелки — обычные ссылки (работают без JS),
// в середине родной select: на телефоне это привычное колесо, а не свой список.
"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { monthLabel } from "@/lib/fuel-audit/month-label";
import type { Locale } from "@/lib/i18n/messages";

export function MonthSwitcher({
  months,
  current,
  filter,
  locale,
}: {
  /** Месяцы «YYYY-MM», новые первыми. */
  months: string[];
  current: string;
  filter: string;
  locale: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const i = months.indexOf(current);
  // Список новыми вперёд: следующий по времени месяц лежит слева.
  const older = i >= 0 && i < months.length - 1 ? months[i + 1] : null;
  const newer = i > 0 ? months[i - 1] : null;

  const href = (m: string) =>
    `/cards/registry?${new URLSearchParams(filter === "all" ? { m } : { f: filter, m })}`;

  const label = (m: string) => {
    const d = new Date(`${m}-01T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return m;
    return monthLabel(m.slice(0, 7), locale as Locale);
  };

  const arrow =
    "flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground";

  return (
    <div className="flex items-center gap-2">
      {older ? (
        <Link replace href={href(older)} aria-label={t("prevMonth")} className={arrow}>
          ‹
        </Link>
      ) : (
        <span className={`${arrow} opacity-30`} aria-hidden="true">
          ‹
        </span>
      )}

      <div className="relative min-w-0 flex-1">
        <select
          value={current}
          onChange={(e) => router.replace(href(e.target.value))}
          aria-label={t("periodMonth")}
          className="h-9 w-full appearance-none rounded-full border border-border bg-card px-3 text-center text-sm font-medium"
        >
          {months.map((m) => (
            <option key={m} value={m}>
              {label(m)}
            </option>
          ))}
        </select>
      </div>

      {newer ? (
        <Link replace href={href(newer)} aria-label={t("nextMonth")} className={arrow}>
          ›
        </Link>
      ) : (
        <span className={`${arrow} opacity-30`} aria-hidden="true">
          ›
        </span>
      )}
    </div>
  );
}
