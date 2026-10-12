// Приход/расход по позиции склада. Расход здесь — только свободное списание без
// машины и с обязательной причиной; на машину запчасть уходит внутри ремонта.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { addMovement } from "@/lib/actions/workshop";
import { Spinner } from "@/components/ui/spinner";
import { WS_UNIT_KEY } from "@/lib/workshop/labels";
import { olderThanAYear } from "@/lib/workshop/logic";
import { qtyStep, qtyValid } from "@/lib/workshop/repair-ui";
import { ReceiptExtras } from "./receipt-extras";
import type { WorkshopItemUnit, WorkshopMovementKind } from "@/types/database";
import { DateField } from "@/components/ui/date-field";

/**
 * `orgToday` — «сегодня» в поясе организации (считает сервер): по нему же сервер отвергает будущие даты.
 * `unit` — единица позиции: литры идут до сотых (ремонт списывает 0,01 л — остаток 0,7 л или
 * −0,3 л должен исправляться этой же формой), штуки и комплекты — целые.
 */
export function MovementForm({
  itemId,
  unit,
  orgToday,
  suppliers = [],
  lastSupplier = "",
}: {
  itemId: string;
  unit: WorkshopItemUnit;
  orgToday: string;
  /** Прежние поставщики фирмы (подсказки) и последний поставщик этой позиции (подставляется). */
  suppliers?: string[];
  lastSupplier?: string;
}) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [kind, setKind] = useState<WorkshopMovementKind>("in");
  const [quantity, setQuantity] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  const [reason, setReason] = useState("");
  const [occurredOn, setOccurredOn] = useState(orgToday);
  const [note, setNote] = useState("");
  const [supplier, setSupplier] = useState(lastSupplier);
  const [isAdjustment, setIsAdjustment] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = Number(quantity);
    if (!occurredOn) return;
    if (occurredOn > orgToday) {
      setError(tf("wsDateFuture", { date: orgToday }));
      return;
    }
    if (!(q > 0)) {
      setError(t("wsErrQuantity"));
      return;
    }
    if (!qtyValid(unit, q)) {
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
          itemId,
          kind,
          quantity: q,
          unitPrice: unitPrice === "" ? null : Number(unitPrice),
          reason: kind === "out" ? reason.trim() : undefined,
          occurredOn,
          note,
          supplier: kind === "in" && !isAdjustment ? supplier : undefined,
          isAdjustment: kind === "in" && isAdjustment,
        });
        if (!r.ok) {
          setError(tError(r.error));
          return;
        }
        setQuantity("");
        setUnitPrice("");
        setReason("");
        setNote("");
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";
  const tabCls = (active: boolean) =>
    `flex-1 rounded-full px-3 py-2 text-center text-sm font-medium transition ${
      active ? "bg-accent text-accent-foreground" : "bg-card text-muted-foreground"
    }`;

  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="flex gap-1.5 rounded-full bg-muted p-1">
        <button type="button" onClick={() => setKind("in")} className={tabCls(kind === "in")}>
          {t("wsMoveIn")}
        </button>
        <button type="button" onClick={() => setKind("out")} className={tabCls(kind === "out")}>
          {t("wsWriteOffTitle")}
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("wsMoveQuantity")}
          <input
            type="number"
            min="0"
            step={qtyStep(unit)}
            inputMode={unit === "liter" ? "decimal" : "numeric"}
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            className={field}
            required
          />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("repairDate")}
          <DateField
            value={occurredOn}
            max={orgToday}
            onChange={(e) => setOccurredOn(e.target.value)}
            className={field}
            required
          />
          {olderThanAYear(occurredOn, orgToday) && <span className="block text-xs text-warning">{t("wsDateOld")}</span>}
        </label>
      </div>
      {kind === "in" ? (
        <>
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
          <ReceiptExtras
            supplier={supplier}
            onSupplier={setSupplier}
            suggestions={suppliers}
            isAdjustment={isAdjustment}
            onAdjustment={setIsAdjustment}
            quantity={quantity}
            unitPrice={unitPrice}
            unitLabel={t(WS_UNIT_KEY[unit])}
            fieldCls={field}
          />
        </>
      ) : (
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
      <label className="block space-y-1 text-xs text-muted-foreground">
        {t("note")}
        <input value={note} onChange={(e) => setNote(e.target.value)} className={field} />
      </label>
      {error && <p className="text-sm text-danger">{error}</p>}
      <button
        type="submit"
        disabled={pending}
        aria-busy={pending || undefined}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98] disabled:opacity-50"
      >
        {pending && <Spinner />}
        {t("save")}
      </button>
    </form>
  );
}
