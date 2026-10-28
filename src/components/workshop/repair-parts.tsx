// Запчасти ремонта: список, «убрать», внесение цены у строки «цена неизвестна»,
// добавление со склада и разовой покупкой. Суммы — до центов.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatNumber } from "@/lib/i18n/datetime";
import { removeRepairPart, setPartPrice } from "@/lib/actions/repairs";
import { Spinner } from "@/components/ui/spinner";
import { WS_UNIT_KEY } from "@/lib/workshop/labels";
import { cents, partLineCost, repairTotal } from "@/lib/maintenance/calc";
import { formatQty, type StockPartOption } from "@/lib/workshop/repair-ui";
import type { VehicleLite } from "@/lib/workshop/service-plan";
import type { RepairPartSource, WorkshopItemUnit } from "@/types/database";
import type { TakeSegment } from "@/lib/workshop/lots";
import { segmentLabel } from "@/lib/workshop/segment-label";
import { AddOneOffPartForm } from "./add-one-off-part-form";
import { AddStockPartSheet } from "./add-stock-part-sheet";
import { fieldCls } from "./repair-done-fields";

export type PartView = {
  id: string;
  name: string;
  source: RepairPartSource;
  supplier: string;
  quantity: number;
  unit: WorkshopItemUnit;
  unitPrice: number;
  /** Точная сумма строки (279): по партиям у запчасти со склада. */
  lineTotal: number;
  priceKnown: boolean;
  removedAt: string | null;
  /** Из каких партий собралась строка (279); пусто у разовой покупки. */
  segments: TakeSegment[];
};

export function RepairParts({
  repairId,
  stage,
  parts,
  labor,
  canChange,
  canRemove,
  canSetPrice = canRemove,
  stock,
  vehicle,
}: {
  repairId: string;
  stage: "new" | "in_progress" | "done" | "cancelled";
  parts: PartView[];
  labor: number;
  /** repairActions.addParts: добавлять запчасти (в работе и завершён). */
  canChange: boolean;
  /**
   * repairActions.removeParts: «Убрать» и «Внести цену» — шире, чем добавление: у нового
   * ремонта, вернувшегося из работы, запчасти остаются, и без «Убрать» его не удалить.
   */
  canRemove: boolean;
  /** «Внести цену» у запчасти «цена неизвестна» — шире, чем «Убрать»: доступно и у закрытого завершённого ремонта. */
  canSetPrice?: boolean;
  /** Позиции склада для шторки; пусто, когда добавлять нельзя. */
  stock: StockPartOption[];
  vehicle: VehicleLite | null;
}) {
  const { t, tf, tError, locale } = useI18n();
  const router = useRouter();
  const [, run] = useGuardedSubmit();
  const [sheet, setSheet] = useState(false);
  const [oneOff, setOneOff] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [priceFor, setPriceFor] = useState<string | null>(null);
  const [price, setPrice] = useState("");
  const [error, setError] = useState<string | null>(null);

  const live = parts.filter((p) => !p.removedAt);
  const removed = parts.filter((p) => p.removedAt);
  // Сумма печатных строк: итог равен сумме того, что напечатано (каждая строка — до центов).
  // То же правило у списка, статистики, досье и выгрузки — `repairTotal`.
  const lineTotal = (p: PartView) => partLineCost({ quantity: p.quantity, unit_price: p.unitPrice, line_total: p.lineTotal });
  const total = repairTotal(
    labor,
    live.map((p) => ({ quantity: p.quantity, unit_price: p.unitPrice, line_total: p.lineTotal, removed_at: null })),
  );
  // Состав под строкой — когда партий больше одной или часть без партии: иначе «3 × 2,83 € = 8,50 €» читается как ошибка.
  const showSegments = (p: PartView) => p.segments.length > 1 || p.segments.some((s) => s.lotId === null);
  const partsCost = cents(total - cents(labor));
  const unknownCount = live.filter((p) => !p.priceKnown).length;
  const money = (n: number) => `${formatNumber(cents(n), locale, 2)} €`;
  const qty = (p: PartView) => formatQty(p.quantity, locale);

  const act = (id: string, fn: () => Promise<void>) => {
    setError(null);
    setBusyId(id);
    run(async () => {
      try {
        await fn();
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      } finally {
        setBusyId(null);
      }
    });
  };

  const line = (p: PartView, isRemoved: boolean) => (
    <li key={p.id} className={`rounded-xl border border-border bg-background p-3 ${isRemoved ? "opacity-60" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={`text-sm font-medium ${isRemoved ? "line-through" : ""}`}>{p.name || "—"}</p>
          <p className="text-xs text-muted-foreground">
            {qty(p)} {t(WS_UNIT_KEY[p.unit])}
            {p.source === "stock" ? ` · ${t("repairPartFromStock")}` : ""}
            {p.supplier ? ` · ${p.supplier}` : ""}
            {isRemoved ? ` · ${t("repairPartRemoved")}` : ""}
          </p>
        </div>
        <div className="shrink-0 text-right">
          {p.priceKnown ? (
            <p className="text-sm font-semibold tabular-nums">{money(lineTotal(p))}</p>
          ) : (
            <p className="text-sm font-semibold text-warning">{t("repairPartPriceUnknown")}</p>
          )}
          {p.priceKnown && (
            <p className="text-xs tabular-nums text-muted-foreground">
              {qty(p)} × {money(p.unitPrice)}
            </p>
          )}
        </div>
      </div>
      {showSegments(p) && (
        <p className="mt-1 text-xs tabular-nums text-muted-foreground">
          {p.segments.map((s) => segmentLabel(s, { tf, locale, unit: t(WS_UNIT_KEY[p.unit]) })).join(" + ")}
        </p>
      )}
      {!isRemoved && (canRemove || (canSetPrice && !p.priceKnown)) && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {canSetPrice && !p.priceKnown && priceFor !== p.id && (
            <button
              type="button"
              onClick={() => {
                setPriceFor(p.id);
                setPrice("");
              }}
              className="min-h-11 rounded-lg border border-border px-3 text-sm font-medium"
            >
              {t("repairPartSetPrice")}
            </button>
          )}
          {canRemove && (
            <button
              type="button"
              disabled={busyId !== null}
              onClick={() => act(p.id, () => removeRepairPart(p.id))}
              aria-busy={busyId === p.id || undefined}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium text-danger disabled:opacity-50"
            >
              {busyId === p.id && <Spinner />}
              {t("repairPartRemove")}
            </button>
          )}
        </div>
      )}
      {priceFor === p.id && (
        <form
          className="mt-2 space-y-1"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(price);
            if (price === "" || !(n >= 0)) return;
            act(p.id, async () => {
              await setPartPrice({ id: p.id, unitPrice: n });
              setPriceFor(null);
            });
          }}
        >
          <div className="flex gap-2">
            <input
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              aria-label={t("wsUnitPrice")}
              placeholder={t("wsUnitPrice")}
              className={fieldCls}
              required
            />
            <button
              type="submit"
              disabled={busyId !== null}
              className="min-h-11 shrink-0 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-foreground disabled:opacity-50"
            >
              {t("save")}
            </button>
          </div>
          <p className="text-xs text-muted-foreground">{t("repairPartPriceOnce")}</p>
        </form>
      )}
    </li>
  );

  return (
    <section aria-labelledby="repair-parts" className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <h2 id="repair-parts" className="text-base font-semibold">
        {t("repairParts")}
      </h2>

      {live.length === 0 && removed.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {stage === "new" ? t("repairPartsWhenInProgress") : t("repairPartsEmpty")}
        </p>
      ) : (
        <ul className="space-y-2">
          {live.map((p) => line(p, false))}
          {removed.map((p) => line(p, true))}
        </ul>
      )}

      {canRemove && !canChange && live.length > 0 && (
        <p className="text-xs text-muted-foreground">{t("repairPartsMistake")}</p>
      )}
      {canChange && (
        <>
          <p className="text-xs text-muted-foreground">{t("repairPartsMistake")}</p>
          {oneOff ? (
            <AddOneOffPartForm repairId={repairId} onClose={() => setOneOff(false)} />
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => setSheet(true)}
                className="min-h-12 flex-1 rounded-xl bg-accent px-3 text-sm font-semibold text-accent-foreground active:scale-[0.98]"
              >
                {t("repairPartAddStock")}
              </button>
              <button
                type="button"
                onClick={() => setOneOff(true)}
                className="min-h-12 flex-1 rounded-xl border border-border bg-background px-3 text-sm font-medium active:scale-[0.98]"
              >
                {t("repairPartAddOneOff")}
              </button>
            </div>
          )}
        </>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}

      <dl className="space-y-1 border-t border-border pt-3 text-sm">
        {/* Поля «Работа» в формах нет (16.10); строка — только у ремонтов, где стоимость работы записана раньше. */}
        {labor > 0 && (
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{t("repairLabor")}</dt>
            <dd className="tabular-nums">{money(labor)}</dd>
          </div>
        )}
        <div className="flex justify-between">
          <dt className="text-muted-foreground">{t("repairTotalParts")}</dt>
          <dd className="tabular-nums">{money(partsCost)}</dd>
        </div>
        <div className="flex justify-between font-semibold">
          <dt>{t("repairTotalLabel")}</dt>
          <dd className="tabular-nums">{money(total)}</dd>
        </div>
        {unknownCount > 0 && (
          <p className="text-xs text-warning">{tf("repairTotalsUnknown", { n: unknownCount })}</p>
        )}
      </dl>

      {sheet && <AddStockPartSheet repairId={repairId} items={stock} vehicle={vehicle} onClose={() => setSheet(false)} />}
    </section>
  );
}
