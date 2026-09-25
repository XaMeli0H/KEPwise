// Шторка быстрых действий по позиции склада: расход (обязательно на машину —
// списание уходит на конкретное авто) и приход. Рутина в два тапа, без захода
// в карточку; карточка остаётся для истории и правки.
"use client";

import { useState } from "react";
import { localToday } from "@/lib/i18n/local-date";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { addMovement } from "@/lib/actions/workshop";
import { formatNumber } from "@/lib/i18n/datetime";
import { Spinner } from "@/components/ui/spinner";
import { WS_UNIT_KEY } from "@/lib/workshop/labels";
import type { StockItemRow, VehicleOption } from "@/lib/workshop/query";
import type { WorkshopMovementKind } from "@/types/database";

export function StockQuickSheet({
  item,
  vehicles,
  onClose,
}: {
  item: StockItemRow;
  vehicles: VehicleOption[];
  onClose: () => void;
}) {
  const { t, locale, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [kind, setKind] = useState<WorkshopMovementKind>("out");
  const [quantity, setQuantity] = useState("1");
  const [vehicleId, setVehicleId] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  const [error, setError] = useState<string | null>(null);

  const digits = item.unit === "liter" ? 1 : 0;
  const field = "min-h-12 w-full rounded-xl border border-border bg-background px-3 text-base";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = Number(quantity);
    if (!(q > 0)) return;
    if (kind === "out" && !vehicleId) {
      setError(t("wsPickVehicle"));
      return;
    }
    setError(null);
    start(async () => {
      const r = await addMovement({
        itemId: item.id,
        kind,
        quantity: q,
        unitPrice: kind === "in" && unitPrice !== "" ? Number(unitPrice) : null,
        vehicleId: kind === "out" ? vehicleId : null,
        occurredOn: localToday(),
      });
      if (!r.ok) {
        setError(tError(r.error));
        return;
      }
      router.refresh();
      onClose();
    });
  };

  const tab = (active: boolean) =>
    `flex-1 rounded-full px-3 py-2.5 text-center text-sm font-semibold transition ${
      active ? "bg-accent text-accent-foreground" : "text-muted-foreground"
    }`;

  // Шторка живёт в скролл-контейнере со своим контекстом наложения — без портала
  // её перекрывают нижняя навигация и кнопка ассистента. Монтируется только по
  // тапу (уже после гидратации), поэтому хватает проверки document.
  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 h-[100dvh] z-[90] flex items-end justify-center bg-black/50" onClick={onClose}>
      <div
        className="w-full max-w-lg rounded-t-3xl bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border" aria-hidden />

        <div className="mb-3 flex items-baseline justify-between gap-3">
          <p className="min-w-0 flex-1 truncate text-base font-semibold">{item.name}</p>
          <p className="shrink-0 text-sm text-muted-foreground">
            {formatNumber(item.balance, locale, digits)} {t(WS_UNIT_KEY[item.unit])}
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

          {kind === "out" && (
            <label className="block space-y-1 text-xs text-muted-foreground">
              {t("wsMoveVehicle")}
              {vehicles.length === 0 && <span className="block text-sm">{t("emptyNoVehiclesHint")}</span>}
              <select
                value={vehicleId}
                onChange={(e) => setVehicleId(e.target.value)}
                className={field}
                required
                disabled={vehicles.length === 0}
              >
                <option value="">{t("wsPickVehicle")}</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.plate_number} · {v.make} {v.model}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className={kind === "in" ? "grid grid-cols-2 gap-2" : ""}>
            <label className="block space-y-1 text-xs text-muted-foreground">
              {t("wsMoveQuantity")}
              <input
                type="number"
                min="0"
                step={item.unit === "liter" ? "0.5" : "1"}
                inputMode="decimal"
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

        <Link prefetch="auto"
          href={`/workshop/stock/${item.id}`}
          className="mt-3 block py-2 text-center text-sm font-medium text-accent"
        >
          {t("wsOpenCard")} ›
        </Link>
      </div>
    </div>,
    document.body,
  );
}
