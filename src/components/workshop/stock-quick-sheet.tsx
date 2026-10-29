// Шторка быстрых действий по позиции склада: свободное списание (без машины, с
// обязательной причиной — на машину запчасть уходит внутри ремонта) и приход. Рутина в два тапа, без захода
// в карточку; карточка остаётся для истории. С 29.10 (владелец) здесь же «Изменить» —
// форма позиции на месте шторки — и «Удалить», только при остатке 0 (DeleteStockItem).
"use client";

import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { addMovement } from "@/lib/actions/workshop";
import { Spinner } from "@/components/ui/spinner";
import { WS_UNIT_KEY } from "@/lib/workshop/labels";
import { formatQty, qtyStep, qtyValid } from "@/lib/workshop/repair-ui";
import type { StockItemRow } from "@/lib/workshop/query";
import type { WorkshopMovementKind } from "@/types/database";
import { ReceiptExtras } from "./receipt-extras";
import { StockItemForm } from "./stock-item-form";
import { DeleteStockItem } from "./delete-stock-item";
import { AppIcon } from "@/components/ui/app-icon";
import type { CompatibleModel } from "@/types/database";

export function StockQuickSheet({
  item,
  orgToday,
  suppliers = [],
  models = [],
  onClose,
}: {
  /** Модели парка — галочки совместимости в «Изменить». */
  models?: CompatibleModel[];
  /** Прежние поставщики фирмы — подсказки в приходе. */
  suppliers?: string[];
  item: StockItemRow;
  /** «Сегодня» в поясе организации (считает сервер). */
  orgToday: string;
  onClose: () => void;
}) {
  const { t, locale, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [kind, setKind] = useState<WorkshopMovementKind>("out");
  const [quantity, setQuantity] = useState("1");
  const [reason, setReason] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  // Последний поставщик позиции подставлен: шторка — самый короткий путь прихода, и без
  // этого большинство закупок ушло бы в «Поставщик не указан» навсегда.
  const [supplier, setSupplier] = useState(item.lastSupplier ?? "");
  const [isAdjustment, setIsAdjustment] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const field = "min-h-12 w-full rounded-xl border border-border bg-background px-3 text-base";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = Number(quantity);
    if (!(q > 0)) {
      setError(t("wsErrQuantity"));
      return;
    }
    // Литры — до сотых (как списание в ремонт), штуки и комплекты — целые.
    if (!qtyValid(item.unit, q)) {
      setError(t("repairQtyWhole"));
      return;
    }
    if (kind === "out" && !reason.trim()) {
      setError(t("wsErrReasonRequired"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        const r = await addMovement({
          itemId: item.id,
          kind,
          quantity: q,
          unitPrice: kind === "in" && unitPrice !== "" ? Number(unitPrice) : null,
          reason: kind === "out" ? reason.trim() : undefined,
          occurredOn: orgToday,
          supplier: kind === "in" && !isAdjustment ? supplier : undefined,
          isAdjustment: kind === "in" && isAdjustment,
        });
        if (!r.ok) {
          setError(tError(r.error));
          return;
        }
        router.refresh();
        onClose();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  const tab = (active: boolean) =>
    `flex-1 rounded-full px-3 py-2.5 text-center text-sm font-semibold transition ${
      active ? "bg-accent text-accent-foreground" : "text-muted-foreground"
    }`;

  // Шторка живёт в скролл-контейнере со своим контекстом наложения — без портала
  // её перекрывают нижняя навигация и кнопка ассистента. Монтируется только по
  // тапу (уже после гидратации), поэтому хватает проверки document.
  const backdrop = useBackdropDismiss(onClose);
  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 h-[100dvh] z-[90] flex items-end justify-center bg-black/50 lg:items-center lg:p-4" {...backdrop}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={item.name}
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-lg lg:max-h-[90dvh] lg:rounded-3xl"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border lg:hidden" aria-hidden />

        {editing ? (
          <StockItemForm
            models={models}
            item={item}
            title={t("wsEditItemTitle")}
            onCancel={() => setEditing(false)}
            onDone={onClose}
          />
        ) : (
        <>

        <div className="mb-3 flex items-baseline justify-between gap-3">
          <p className="min-w-0 flex-1 truncate text-base font-semibold">{item.name}</p>
          <p className="shrink-0 text-sm text-muted-foreground">
            {formatQty(item.balance, locale)} {t(WS_UNIT_KEY[item.unit])}
          </p>
        </div>

        <form onSubmit={submit} className="space-y-3">
          <div className="flex gap-1 rounded-full bg-muted/60 p-1">
            <button type="button" onClick={() => setKind("out")} className={tab(kind === "out")}>
              {t("wsWriteOff")}
            </button>
            <button type="button" onClick={() => setKind("in")} className={tab(kind === "in")}>
              {t("wsAddStock")}
            </button>
          </div>

          <div className={kind === "in" ? "grid grid-cols-2 gap-2" : ""}>
            <label className="block space-y-1 text-xs text-muted-foreground">
              {t("wsMoveQuantity")}
              <input
                type="number"
                min="0"
                step={qtyStep(item.unit)}
                inputMode={item.unit === "liter" ? "decimal" : "numeric"}
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className={field}
                required
              />
            </label>
            {kind === "in" && (
              <label className="block space-y-1 text-xs text-muted-foreground">
                {t("wsUnitPrice")}
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={unitPrice}
                  onChange={(e) => setUnitPrice(e.target.value)}
                  className={field}
                />
              </label>
            )}
          </div>

          {kind === "in" && (
            <ReceiptExtras
              supplier={supplier}
              onSupplier={setSupplier}
              suggestions={suppliers}
              isAdjustment={isAdjustment}
              onAdjustment={setIsAdjustment}
              quantity={quantity}
              unitPrice={unitPrice}
              unitLabel={t(WS_UNIT_KEY[item.unit])}
              fieldCls={field}
            />
          )}

          {kind === "out" && (
            <div className="space-y-1">
              <label className="block space-y-1 text-xs text-muted-foreground">
                {t("wsWriteOffReason")}
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className={field}
                  required
                  aria-required
                />
              </label>
              <p className="text-xs text-muted-foreground">{t("wsWriteOffHint")}</p>
            </div>
          )}

          {error && <p className="text-sm text-danger">{error}</p>}

          <button
            type="submit"
            disabled={pending}
            aria-busy={pending || undefined}
            className={`inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold transition-transform duration-100 active:scale-[0.98] disabled:opacity-50 ${
              kind === "out" ? "bg-danger text-white" : "bg-success text-white"
            }`}
          >
            {pending && <Spinner />}
            {kind === "out" ? t("wsWriteOff") : t("wsAddStock")}
          </button>
        </form>

        <div className="mt-4 grid grid-cols-2 items-start gap-2 border-t border-border pt-4">
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-border px-3 text-sm font-medium"
          >
            <AppIcon name="pencil" className="size-4.5 shrink-0" />
            {t("edit")}
          </button>
          <DeleteStockItem itemId={item.id} name={item.name} balance={item.balance} onDone={onClose} />
        </div>

        <Link prefetch="auto"
          href={`/workshop/stock/${item.id}`}
          className="mt-2 block py-2 text-center text-sm font-medium text-accent"
        >
          {t("wsOpenCard")} ›
        </Link>
        </>
        )}
      </div>
    </div>,
    document.body,
  );
}
