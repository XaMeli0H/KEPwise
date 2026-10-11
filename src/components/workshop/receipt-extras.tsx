// Атрибуты прихода (252), общие для трёх входов — карточка позиции, быстрая шторка и форма
// «Закупки»: поставщик с подсказками из прежних, вид прихода («Закупка» или «Остаток /
// корректировка») и живая строка «20 л × 4,00 € = 80,00 €» — цену упаковки вместо цены за
// единицу видно до сохранения, а потом её уже не поправить.
"use client";

import { useI18n } from "@/lib/i18n/context";
import { formatNumber } from "@/lib/i18n/datetime";
import { formatQty } from "@/lib/workshop/repair-ui";

export function ReceiptExtras({
  supplier,
  onSupplier,
  suggestions,
  isAdjustment,
  onAdjustment,
  quantity,
  unitPrice,
  unitLabel,
  fieldCls,
}: {
  supplier: string;
  onSupplier: (v: string) => void;
  /** Прежние поставщики фирмы, частые сверху: одно касание вместо набора. */
  suggestions: string[];
  isAdjustment: boolean;
  onAdjustment: (v: boolean) => void;
  quantity: string;
  unitPrice: string;
  unitLabel: string;
  fieldCls: string;
}) {
  const { t, tf, locale } = useI18n();
  const q = Number(quantity);
  const p = Number(unitPrice);
  const showTotal = quantity !== "" && unitPrice !== "" && q > 0 && p >= 0 && Number.isFinite(q * p);
  const seg = (active: boolean) =>
    `flex-1 rounded-full px-3 py-2 text-center text-xs font-medium transition ${
      active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
    }`;
  const shown = suggestions.filter((s) => s !== supplier.trim()).slice(0, 6);

  return (
    <div className="space-y-2">
      {showTotal && (
        <p className="text-xs tabular-nums text-muted-foreground" aria-live="polite">
          {tf("wsLineTotal", {
            qty: `${formatQty(q, locale)} ${unitLabel}`,
            price: formatNumber(p, locale, 2),
            sum: formatNumber(Math.round(q * p * 100) / 100, locale, 2),
          })}
        </p>
      )}
      <div role="group" aria-label={t("wsReceiptKind")} className="flex gap-1 rounded-full bg-muted p-1">
        <button type="button" aria-pressed={!isAdjustment} onClick={() => onAdjustment(false)} className={seg(!isAdjustment)}>
          {t("wsReceiptPurchase")}
        </button>
        <button type="button" aria-pressed={isAdjustment} onClick={() => onAdjustment(true)} className={seg(isAdjustment)}>
          {t("wsReceiptAdjustment")}
        </button>
      </div>
      {isAdjustment ? (
        <p className="text-xs text-muted-foreground">{t("wsReceiptAdjustmentHint")}</p>
      ) : (
        <div className="space-y-1.5">
          <label className="block space-y-1 text-xs text-muted-foreground">
            {t("wsSupplier")}
            <input
              value={supplier}
              onChange={(e) => onSupplier(e.target.value)}
              maxLength={120}
              autoComplete="off"
              className={fieldCls}
            />
          </label>
          {shown.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {shown.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => onSupplier(s)}
                  className="min-h-9 max-w-full truncate rounded-full border border-border px-3 text-xs text-foreground"
                >
                  {s}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
