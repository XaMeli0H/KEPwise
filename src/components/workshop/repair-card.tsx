// Карточка ремонта (серверный компонент): шапка с машиной и сутью, этапы и кнопки, запчасти,
// закрытые пункты регламента, журнал этапов. Состояния и действия — в клиентских детях.
import { formatDate, formatDateTime, formatNumber } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { isUnderWarranty } from "@/lib/maintenance/calc";
import type { RepairDetail } from "@/lib/maintenance/query";
import { REPAIR_STAGE_KEY } from "@/lib/workshop/labels";
import type { RepairActions } from "@/lib/workshop/repair-stage";
import { cents, type StockPartOption } from "@/lib/workshop/repair-ui";
import type { VehicleLite } from "@/lib/workshop/service-plan";
import { RepairParts, type PartView } from "./repair-parts";
import { RepairStageBar, type CompleteFormProps } from "./repair-stage-bar";
import { repairCauseKey } from "@/lib/workshop/repair-cause";
import { OdometerTraceBadge } from "@/components/fleet/odometer-trace-badge";
import type { TraceSource } from "@/lib/telematics/odometer-prefill";

/** Правка завершённого: база пишет done → done с причиной 'edited'. */
const isEdit = (e: { from_stage: string | null; to_stage: string; reason: string }) =>
  e.from_stage === "done" && e.to_stage === "done" && e.reason === "edited";

export function RepairCard({
  detail,
  locale,
  tz,
  today,
  actions,
  canEditNew,
  stock,
  vehicle,
  complete,
  traces,
}: {
  detail: RepairDetail;
  locale: Locale;
  tz: string | null;
  /** «Сегодня» в поясе фирмы: по нему гарантия на работу действует или истекла. */
  today: string;
  actions: RepairActions;
  canEditNew: boolean;
  stock: StockPartOption[];
  vehicle: VehicleLite | null;
  complete: CompleteFormProps;
  /** Источник пробега открытия и завершения (ключи `repair_open:<id>`, `repair_finish:<id>`). */
  traces?: Map<string, TraceSource>;
}) {
  const { repair, parts, events, resets, vehicle: v } = detail;
  const stage = repair.status;
  const partViews: PartView[] = parts.map((p) => ({
    id: p.id,
    name: p.name,
    source: p.source,
    supplier: p.supplier,
    quantity: p.quantity,
    unit: p.unit,
    unitPrice: p.unit_price,
    lineTotal: p.lineTotal,
    priceKnown: p.price_known,
    removedAt: p.removed_at,
    segments: p.segments,
  }));
  // Дата под точкой трека — последний вход ремонта в этап (после шага назад и повторного
  // завершения это новая дата; правка «edited» этапом не считается).
  const entered = new Map<string, string>();
  for (const e of events) {
    if (isEdit(e)) continue;
    const prev = entered.get(e.to_stage);
    if (!prev || e.created_at > prev) entered.set(e.to_stage, e.created_at);
  }
  const stageDates = Object.fromEntries([...entered].map(([s, at]) => [s, formatDate(at, tz, locale)]));
  // Системные причины акта выдачи (292) — переводим; свободный текст человека — как есть.
  const reasonText = (r: string) =>
    r === "handover" ? t(locale, "repairJournalByHandover") : r === "handover_reverted" ? t(locale, "repairJournalHandoverReverted") : r;
  const stageLabel = (s: string) => (s in REPAIR_STAGE_KEY ? t(locale, REPAIR_STAGE_KEY[s as keyof typeof REPAIR_STAGE_KEY]) : s);

  return (
    <div className="space-y-3">
      <section className="space-y-1 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-lg font-extrabold tracking-wide">
          {v?.plateNumber || "—"}
          <span className="text-sm font-normal text-muted-foreground">
            {" "}
            · {v ? [v.make, v.model].filter(Boolean).join(" ") : t(locale, "repairUnknownVehicle")}
          </span>
        </p>
        <p className="text-base">{repair.description}</p>
        <p className="text-xs text-muted-foreground">
          {/* С 264 причина есть и у записанной работы (галочка «Работа уже сделана»). */}
          {`${t(locale, repairCauseKey(repair.cause))} · `}
          {formatDate(repair.occurred_on, tz, locale)}
          {repair.odometer != null ? ` · ${formatNumber(repair.odometer, locale)} km` : ""}
          {/* Пометка сразу за км: после локации она читалась бы как «KEP Pilot с трекера». */}
          {repair.odometer != null && (
            <>
              {" "}
              <OdometerTraceBadge trace={traces?.get(`repair_open:${repair.id}`)} />
            </>
          )}
          {v?.locationLabel ? ` · ${v.locationLabel}` : ""}
          {repair.kind === "recorded" ? ` · ${t(locale, "repairKindRecorded")}` : ""}
        </p>
        {repair.authorName && (
          <p className="text-xs text-muted-foreground">
            {tFormat(locale, "repairCreatedBy", { name: repair.authorName })}
            {` · ${formatDateTime(repair.recorded_at, tz, locale)}`}
          </p>
        )}
        {repair.started_at && stage !== "done" && (
          <p className="text-xs text-muted-foreground">
            {tFormat(locale, "repairStartedAt", { date: formatDate(repair.started_at, tz, locale) })}
          </p>
        )}
        {repair.finished_at && stage === "done" && (
          <p className="text-xs text-muted-foreground">
            {tFormat(locale, "repairFinishedAt", { date: formatDate(repair.finished_at, tz, locale) })}
            {repair.finished_odometer != null ? ` · ${formatNumber(repair.finished_odometer, locale)} km` : ""}
            {repair.finished_odometer != null && (
              <>
                {" "}
                <OdometerTraceBadge trace={traces?.get(`repair_finish:${repair.id}`)} />
              </>
            )}
          </p>
        )}
        {(repair.service_name || repair.invoice_number) && (
          <p className="text-xs text-muted-foreground">
            {[repair.service_name, repair.invoice_number].filter(Boolean).join(" · ")}
          </p>
        )}
        {/* Два независимых факта: работа не оплачивалась, и гарантия на работу до даты. */}
        {repair.under_warranty && <p className="text-xs text-accent">{t(locale, "repairWarranty")}</p>}
        {/* Истёкшую гарантию действующей не печатаем: дата есть, а права по ней уже нет. */}
        {stage === "done" &&
          repair.work_warranty_until &&
          (isUnderWarranty(repair.work_warranty_until, today) ? (
            <p className="text-xs text-accent">
              {tFormat(locale, "repairWarrantyUntil", { date: formatDate(repair.work_warranty_until, tz, locale) })}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {tFormat(locale, "repairWorkWarrantyExpired", { date: formatDate(repair.work_warranty_until, tz, locale) })}
            </p>
          ))}
        {/* Шага назад и возврата из отмены у такой машины нет (repairActions) — говорим почему. */}
        {v?.is_archived && (stage !== "cancelled" || repair.kind === "repair") && (
          <p className="rounded-xl bg-warning/10 p-3 text-sm">{t(locale, "repairVehicleArchivedNote")}</p>
        )}
        {/* Закрыт актом выдачи (292): без пометки выглядел бы работой за 0 € без счёта. */}
        {stage === "done" && repair.closed_by_handover_id && (
          <p className="rounded-xl bg-muted/40 p-3 text-sm">{t(locale, "repairClosedByHandover")}</p>
        )}
        {stage === "cancelled" && (
          <p className="rounded-xl bg-danger/10 p-3 text-sm text-danger">
            {tFormat(locale, "repairCancelledReason", { reason: repair.cancel_reason || "—" })}
          </p>
        )}
      </section>

      <RepairStageBar
        repairId={repair.id}
        status={stage}
        kind={repair.kind}
        actions={actions}
        canEditNew={canEditNew}
        basics={{ description: repair.description, odometer: repair.odometer, cause: repair.cause }}
        complete={complete}
        stageDates={stageDates}
      />

      {/* Завершённый ремонт — документ: печатный акт, как у передачи авто. */}
      {stage === "done" && (
        <a
          href={`/workshop/repairs/${repair.id}/report`}
          target="_blank"
          rel="noopener"
          className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border bg-background px-3 text-sm font-medium"
        >
          {t(locale, "repairActOpen")} ›
        </a>
      )}

      <RepairParts
        repairId={repair.id}
        stage={stage}
        parts={partViews}
        labor={cents(repair.labor_cost)}
        canChange={actions.addParts}
        canRemove={actions.removeParts}
        canSetPrice={actions.setPartPrice}
        stock={actions.addParts ? stock : []}
        vehicle={vehicle}
      />

      {(resets.length > 0 || repair.counter_before != null) && (
        <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          <h2 className="text-base font-semibold">{t(locale, "repairResetsDone")}</h2>
          <ul className="space-y-1 text-sm">
            {repair.counter_before != null && <li>{t(locale, "repairResetCounter")}</li>}
            {resets.map((r) => (
              <li key={r.id} className={r.reverted_at ? "text-muted-foreground line-through" : ""}>
                {r.itemTitle || "—"}
                {r.reverted_at ? ` · ${t(locale, "repairResetReverted")}` : ""}
              </li>
            ))}
          </ul>
        </section>
      )}

      {events.length > 0 && (
        <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          <h2 className="text-base font-semibold">{t(locale, "repairJournal")}</h2>
          <ol className="space-y-2">
            {events.map((e) => (
              <li key={e.id} className="text-sm">
                <p>
                  {e.to_stage === "deleted"
                    ? t(locale, "repairJournalDeleted")
                    : isEdit(e)
                      ? t(locale, "repairJournalEdited")
                      : e.from_stage
                      ? `${stageLabel(e.from_stage)} → ${stageLabel(e.to_stage)}`
                      : `${t(locale, "repairJournalCreated")} · ${stageLabel(e.to_stage)}`}
                </p>
                <p className="text-xs text-muted-foreground">
                  {formatDateTime(e.created_at, tz, locale)}
                  {e.actorName ? ` · ${e.actorName}` : ""}
                  {/* Системная причина «edited» уже переведена в заголовке; свободный текст человека печатаем как есть. */}
                  {e.reason && !isEdit(e) ? ` · ${reasonText(e.reason)}` : ""}
                </p>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
