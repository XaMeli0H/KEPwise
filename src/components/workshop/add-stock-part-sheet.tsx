// Шторка «Добавить со склада» (спек 3.4): по умолчанию позиции, подходящие к машине, и
// универсальные; остальные — поиском. Остаток рядом с названием. Если списание уводит остаток
// в минус — предупреждение с числами «на складе X, списываете Y» ДО подтверждения.
"use client";

import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { formatNumber } from "@/lib/i18n/datetime";
import { errorCode } from "@/lib/i18n/action-errors";
import { addStockPart } from "@/lib/actions/repairs";
import { AppIcon } from "@/components/ui/app-icon";
import { Spinner } from "@/components/ui/spinner";
import { WS_CATEGORY_ICON, WS_CATEGORY_KEY, WS_UNIT_KEY } from "@/lib/workshop/labels";
import {
  formatQty,
  goesNegative,
  partCandidates,
  partsByCategory,
  qtyStep,
  qtyValid,
  type StockPartOption,
} from "@/lib/workshop/repair-ui";
import type { VehicleLite } from "@/lib/workshop/service-plan";

export function AddStockPartSheet({
  repairId,
  items,
  vehicle,
  onClose,
}: {
  repairId: string;
  items: StockPartOption[];
  vehicle: VehicleLite | null;
  onClose: () => void;
}) {
  const { t, tf, tError, locale } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [query, setQuery] = useState("");
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState("1");
  const [error, setError] = useState<string | null>(null);

  const picked = items.find((i) => i.id === pickedId) ?? null;
  const { fitting, other } = partCandidates(items, vehicle, query);
  const num = (n: number) => formatQty(n, locale);
  const q = Number(quantity);
  const negative = picked ? q > 0 && goesNegative(picked.balance, q) : false;

  const field = "min-h-12 w-full rounded-xl border border-border bg-background px-3 text-base";

  const pick = (id: string) => {
    setPickedId(id);
    setQuantity("1");
    setError(null);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!picked) return;
    if (!(q > 0)) {
      setError(t("wsErrQuantity"));
      return;
    }
    if (!qtyValid(picked.unit, q)) {
      setError(t("repairQtyWhole"));
      return;
    }
    // Минус: предупреждение с числами уже на экране, кнопка названа «Всё равно списать» —
    // нажатие и есть подтверждение. Двойной клик не спишет дважды (useGuardedSubmit).
    setError(null);
    start(async () => {
      try {
        await addStockPart({ repairId, itemId: picked.id, quantity: q });
        router.refresh();
        onClose();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  const row = (i: StockPartOption) => (
    <li key={i.id}>
      <button
        type="button"
        onClick={() => pick(i.id)}
        aria-pressed={pickedId === i.id}
        className={`flex min-h-12 w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left ${
          pickedId === i.id ? "border-accent bg-accent/10" : "border-border bg-background"
        }`}
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{i.name}</span>
          {i.partNumber && <span className="block truncate text-xs text-muted-foreground">{i.partNumber}</span>}
        </span>
        <span className={`shrink-0 text-xs ${i.balance <= 0 ? "text-danger" : "text-muted-foreground"}`}>
          {tf("repairStockOnHand", { n: num(i.balance), unit: t(WS_UNIT_KEY[i.unit]) })}
        </span>
      </button>
    </li>
  );

  // Внутри «подходят» и «остальные» — разделы склада (шины, тормоза, жидкости…): длинный
  // список читается по категориям, а не сплошной лентой по алфавиту.
  const grouped = (list: StockPartOption[]) =>
    partsByCategory(list).map(({ category, rows }) => (
      <div key={category} className="space-y-1.5">
        <p className="flex items-center gap-2 px-1 pt-1">
          <AppIcon name={WS_CATEGORY_ICON[category]} className="size-4 text-muted-foreground" />
          <span className="text-sm font-medium">{t(WS_CATEGORY_KEY[category])}</span>
          <span className="text-xs text-muted-foreground">{rows.length}</span>
        </p>
        <ul className="space-y-1.5">{rows.map(row)}</ul>
      </div>
    ));

  // Монтируется только по тапу (после гидратации) — портал нужен, чтобы шторку не перекрывала навигация.
  const backdrop = useBackdropDismiss(pending ? undefined : onClose);
  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[90] flex h-[100dvh] items-end justify-center bg-black/50" {...backdrop}>
      <div
        role="dialog"
        aria-label={t("repairStockTitle")}
        className="flex max-h-[90dvh] w-full max-w-lg flex-col rounded-t-3xl bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-lg"
      >
        <div className="mx-auto mb-3 h-1 w-10 shrink-0 rounded-full bg-border" aria-hidden />
        <div className="mb-3 flex items-center justify-between gap-3">
          <p className="text-base font-semibold">{t("repairStockTitle")}</p>
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            className="min-h-11 px-2 text-sm text-muted-foreground disabled:opacity-50"
          >
            {t("cancel")}
          </button>
        </div>

        {items.length === 0 ? (
          <div className="space-y-2 py-4 text-center">
            <p className="text-sm text-muted-foreground">{t("repairStockEmpty")}</p>
            <Link href="/workshop/stock" prefetch={false} className="inline-flex min-h-11 items-center text-sm font-medium text-accent">
              {t("repairStockOpen")} ›
            </Link>
          </div>
        ) : (
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("repairStockSearch")}
              aria-label={t("repairStockSearch")}
              className={field}
            />
            {fitting.length > 0 && (
              <section className="space-y-1.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t("repairStockFitting")}
                </h3>
                {grouped(fitting)}
              </section>
            )}
            {other.length > 0 && (
              <section className="space-y-1.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t("repairStockOther")}
                </h3>
                {grouped(other)}
              </section>
            )}
            {fitting.length === 0 && other.length === 0 && (
              <p className="text-sm text-muted-foreground">
                {query.trim() ? t("repairStockNoMatch") : t("repairStockNoneFit")}
              </p>
            )}
            {!query.trim() && <p className="text-xs text-muted-foreground">{t("repairStockSearchHint")}</p>}
          </div>
        )}

        {picked && (
          <form onSubmit={submit} noValidate className="mt-3 shrink-0 space-y-2 border-t border-border pt-3">
            <p className="truncate text-sm font-semibold">{picked.name}</p>
            <label className="block space-y-1 text-xs text-muted-foreground">
              {t("wsMoveQuantity")} ({t(WS_UNIT_KEY[picked.unit])})
              <input
                type="number"
                min="0"
                step={qtyStep(picked.unit)}
                inputMode="decimal"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className={field}
                required
              />
            </label>
            {/* Цена — партии, которая уйдёт первой (279): механик видит то, что получит, а не «последнюю цену». */}
            {picked.nextLot == null ? (
              <p className="text-xs text-muted-foreground">{t("repairStockNoPrice")}</p>
            ) : picked.nextLot.unitPrice == null ? (
              <p className="text-xs text-warning">{t("repairStockNextLotUnpriced")}</p>
            ) : (
              <p className="text-xs tabular-nums text-muted-foreground">
                {tf("repairStockNextLot", {
                  price: formatNumber(picked.nextLot.unitPrice, locale, 2),
                  qty: num(picked.nextLot.remaining),
                  unit: t(WS_UNIT_KEY[picked.unit]),
                })}
                {picked.nextLotAfter != null && `, ${tf("repairStockNextLotAfter", { next: formatNumber(picked.nextLotAfter, locale, 2) })}`}
              </p>
            )}
            {negative && (
              <p role="alert" className="rounded-xl border border-warning/50 bg-warning/10 p-3 text-sm">
                {tf("repairStockNegative", {
                  have: num(picked.balance),
                  need: num(q),
                  unit: t(WS_UNIT_KEY[picked.unit]),
                })}
              </p>
            )}
            {error && <p className="text-sm text-danger">{error}</p>}
            <button
              type="submit"
              disabled={pending}
              aria-busy={pending || undefined}
              className={`inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold transition-transform duration-100 active:scale-[0.98] disabled:opacity-50 ${
                negative ? "bg-danger text-white" : "bg-accent text-accent-foreground"
              }`}
            >
              {pending && <Spinner />}
              {negative ? t("repairStockNegativeConfirm") : t("repairStockBookOut")}
            </button>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}
