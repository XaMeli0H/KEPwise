import Link from "next/link";
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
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

/**
 * Список ремонтов фирмы по этапам: «Новые» и «В работе» сверху, «Завершённые» ниже,
 * отменённые приходят только под фильтром. Серверный компонент: без состояния.
 */
export function RepairsBoard({
  repairs,
  locale,
  tz,
  today,
  showLocation,
}: {
  repairs: RepairListItem[];
  locale: Locale;
  tz: string | null;
  /** «Сегодня» в поясе фирмы: по нему гарантия на работу действует или истекла. */
  today: string;
  /** У фирмы больше одной локации — подписываем, где стоит машина. */
  showLocation: boolean;
}) {
  const groups = STAGE_ORDER.map((stage) => ({
    stage,
    rows: repairs.filter((r) => r.status === stage),
  })).filter((g) => g.rows.length > 0);

  return (
    <div className="space-y-4">
      {groups.map((g) => (
        <section key={g.stage} aria-labelledby={`repairs-${g.stage}`} className="space-y-2">
          <h2 id={`repairs-${g.stage}`} className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t(locale, STAGE_KEY[g.stage])} · {g.rows.length}
          </h2>
          <ul className="space-y-2">
            {g.rows.map((r) => (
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
                      {/* Два независимых факта: работу не оплачивали («по гарантии») и срок гарантии на работу. */}
                      {r.under_warranty && <p className="mt-0.5 text-xs text-accent">{t(locale, "repairWarranty")}</p>}
                      {r.work_warranty_until &&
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
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
