import Link from "next/link";
import { formatDate, formatNumber, intlLocale } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { isUnderWarranty } from "@/lib/maintenance/calc";
import { REPAIR_STAGE_KEY as STAGE_KEY } from "@/lib/workshop/labels";
import type { RepairListItem } from "@/lib/maintenance/query";
import type { RepairStage } from "@/lib/workshop/repair-stage";

const STAGE_ORDER: RepairStage[] = ["new", "in_progress", "done", "cancelled"];

function stageClass(s: RepairStage): string {
  if (s === "done") return "text-success";
  if (s === "in_progress") return "text-warning";
  if (s === "cancelled") return "text-danger";
  return "text-muted-foreground";
}

/** С какого дня открытый ремонт считается «давно висит». */
export const STALE_OPEN_DAYS = 14;

/** Сколько полных дней ремонт открыт: от дня записи до «сегодня» фирмы (обе даты — календарные). */
export function openDays(recordedAt: string, today: string): number {
  const from = Date.parse(`${recordedAt.slice(0, 10)}T00:00:00Z`);
  const to = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.max(0, Math.round((to - from) / 86_400_000));
}

/** «Октябрь 2026» по ключу `YYYY-MM` — без «г.» и с заглавной, как заголовок раздела. */
export function monthTitle(ym: string, locale: Locale): string {
  const [y, m] = ym.split("-").map(Number);
  const parts = new Intl.DateTimeFormat(intlLocale(locale), { month: "long", year: "numeric", timeZone: "UTC" }).formatToParts(
    new Date(Date.UTC(y, m - 1, 1)),
  );
  const month = parts.find((x) => x.type === "month")?.value ?? "";
  const year = parts.find((x) => x.type === "year")?.value ?? String(y);
  return `${month.charAt(0).toLocaleUpperCase(intlLocale(locale))}${month.slice(1)} ${year}`;
}

/** Ремонты по месяцам даты работы (`occurred_on`), новые месяцы сверху; порядок строк внутри сохраняется. */
export function byMonth<T extends { occurred_on: string }>(rows: T[]): { month: string; rows: T[] }[] {
  const map = new Map<string, T[]>();
  for (const r of rows) {
    const key = r.occurred_on.slice(0, 7);
    const list = map.get(key);
    if (list) list.push(r);
    else map.set(key, [r]);
  }
  return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([month, list]) => ({ month, rows: list }));
}

/**
 * Список ремонтов фирмы по этапам: «Новые» и «В работе» сверху, «Завершённые» ниже,
 * отменённые приходят только под фильтром. Закрытые этапы («Завершён», «Отменён») сложены
 * по месяцам и свёрнуты: открытая работа не тонет в архиве. Серверный компонент: без состояния.
 */
export function RepairsBoard({
  repairs,
  locale,
  tz,
  today,
  showLocation,
  expandClosed = false,
  doneTotal,
  doneMonths,
}: {
  repairs: RepairListItem[];
  locale: Locale;
  tz: string | null;
  /** «Сегодня» в поясе фирмы: по нему гарантия на работу действует или истекла. */
  today: string;
  /** У фирмы больше одной локации — подписываем, где стоит машина. */
  showLocation: boolean;
  /** Человек сам отобрал закрытые ремонты (этап, машина, «на гарантии») — месяцы раскрыты. */
  expandClosed?: boolean;
  /** Всего завершённых (список может быть обрезан до последних 50). */
  doneTotal?: number;
  /** Настоящие итоги месяцев по завершённым: число и сумма — не по показанным строкам. */
  doneMonths?: Record<string, { count: number; total: number }>;
}) {
  const groups = STAGE_ORDER.map((stage) => ({
    stage,
    rows: repairs.filter((r) => r.status === stage),
  })).filter((g) => g.rows.length > 0);

  const row = (r: RepairListItem) => (
    <li key={r.id}>
      <Link
        prefetch={false}
        href={`/workshop/repairs/${r.id}`}
        className="block rounded-2xl bg-card p-4 shadow-sm transition-transform duration-100 active:scale-[0.99]"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-base font-extrabold tracking-wide">
              {r.plateNumber || "—"}
              <span className="text-xs font-normal text-muted-foreground">
                {" "}
                · {[r.make, r.model].filter(Boolean).join(" ")}
              </span>
            </p>
            <p className="truncate text-sm text-muted-foreground">{r.description}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              <span className={stageClass(r.status)}>{t(locale, STAGE_KEY[r.status])}</span>
              {` · ${formatDate(r.occurred_on, tz, locale)}`}
              {showLocation && r.locationLabel ? ` · ${r.locationLabel}` : ""}
              {r.kind === "recorded" ? ` · ${t(locale, "repairKindRecorded")}` : ""}
              {r.authorName ? ` · ${r.authorName}` : ""}
            </p>
            {/* Открытый ремонт сам о себе не напоминает: давно висящий помечаем в списке. */}
            {(r.status === "new" || r.status === "in_progress") && openDays(r.recorded_at, today) >= STALE_OPEN_DAYS && (
              <p className="mt-0.5 text-xs text-warning">
                {tFormat(locale, "repairOpenDays", { n: openDays(r.recorded_at, today) })}
              </p>
            )}
            {/* Два независимых факта: работу не оплачивали («по гарантии») и срок гарантии на работу. */}
            {r.under_warranty && <p className="mt-0.5 text-xs text-accent">{t(locale, "repairWarranty")}</p>}
            {r.status === "done" &&
              r.work_warranty_until &&
              (isUnderWarranty(r.work_warranty_until, today) ? (
                <p className="mt-0.5 text-xs text-accent">
                  {tFormat(locale, "repairWarrantyUntil", {
                    date: formatDate(r.work_warranty_until, tz, locale),
                  })}
                </p>
              ) : (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {tFormat(locale, "repairWorkWarrantyExpired", {
                    date: formatDate(r.work_warranty_until, tz, locale),
                  })}
                </p>
              ))}
          </div>
          <div className="shrink-0 pl-2 text-right">
            <p className="text-sm font-semibold tabular-nums">{formatNumber(r.total, locale, 2)} €</p>
            {/* Итог занижен: цена части запчастей неизвестна (как в карточке ремонта). */}
            {r.status !== "cancelled" && r.unknownPriceParts > 0 && (
              <p className="max-w-36 text-xs text-warning">
                {tFormat(locale, "repairTotalsUnknown", { n: r.unknownPriceParts })}
              </p>
            )}
          </div>
        </div>
      </Link>
    </li>
  );

  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <section key={g.stage} aria-labelledby={`repairs-${g.stage}`} className="space-y-2">
          <h2 id={`repairs-${g.stage}`} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t(locale, STAGE_KEY[g.stage])} · {g.stage === "done" && doneTotal != null ? doneTotal : g.rows.length}
          </h2>
          {g.stage === "done" || g.stage === "cancelled" ? (
            <div className="space-y-2">
              {byMonth(g.rows).map((mo) => {
                const full = g.stage === "done" ? doneMonths?.[mo.month] : undefined;
                const count = full?.count ?? mo.rows.length;
                const total = full?.total ?? mo.rows.reduce((sum, r) => sum + r.total, 0);
                return (
                <details key={mo.month} open={expandClosed} className="group rounded-2xl bg-card/40">
                  <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-2xl bg-card px-4 text-sm font-medium shadow-sm [&::-webkit-details-marker]:hidden">
                    <span className="min-w-0 flex-1 truncate">{monthTitle(mo.month, locale)}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {count}
                      {g.stage === "done" && ` · ${formatNumber(total, locale, 2)} €`}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground transition group-open:rotate-90">›</span>
                  </summary>
                  {mo.rows.length < count && (
                    <p className="mt-2 px-1 text-xs text-muted-foreground">
                      {tFormat(locale, "repairMonthPartial", { n: mo.rows.length, m: count })}
                    </p>
                  )}
                  <ul className="mt-2 space-y-2">{mo.rows.map(row)}</ul>
                </details>
                );
              })}
            </div>
          ) : (
            <ul className="space-y-2">{g.rows.map(row)}</ul>
          )}
        </section>
      ))}
    </div>
  );
}
