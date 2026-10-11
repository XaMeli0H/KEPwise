// Разовая покупка: запчасть, купленная под этот ремонт. Склад не трогает.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { addOneOffPart } from "@/lib/actions/repairs";
import { Spinner } from "@/components/ui/spinner";
import { WS_UNIT_KEY } from "@/lib/workshop/labels";
import { qtyStep, qtyValid } from "@/lib/workshop/repair-ui";
import { WORKSHOP_ITEM_UNITS, type WorkshopItemUnit } from "@/types/database";
import { fieldCls, labelCls } from "./repair-done-fields";

export function AddOneOffPartForm({ repairId, onClose }: { repairId: string; onClose: () => void }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState<WorkshopItemUnit>("pcs");
  const [unitPrice, setUnitPrice] = useState("");
  const [supplier, setSupplier] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = Number(quantity);
    if (!name.trim()) {
      setError(tError("errFieldMissing"));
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
    setError(null);
    start(async () => {
      try {
        await addOneOffPart({
          repairId,
          name: name.trim(),
          quantity: q,
          unit,
          // Пусто — «цена неизвестна» (внести позже один раз), а не 0 €.
          unitPrice: unitPrice === "" ? null : Number(unitPrice),
          supplier: supplier.trim(),
        });
        router.refresh();
        onClose();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-3 rounded-2xl border border-border bg-background p-3">
      <div>
        <p className="text-sm font-semibold">{t("repairOneOffTitle")}</p>
        <p className="text-xs text-muted-foreground">{t("repairOneOffHint")}</p>
      </div>
      <label className={labelCls}>
        {t("partName")}
        <input value={name} onChange={(e) => setName(e.target.value)} className={fieldCls} required maxLength={200} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={labelCls}>
          {t("wsMoveQuantity")}
          <input
            type="number"
            min="0"
            step={qtyStep(unit)}
            inputMode="decimal"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            className={fieldCls}
            required
          />
        </label>
        <label className={labelCls}>
          {t("wsUnit")}
          <select value={unit} onChange={(e) => setUnit(e.target.value as WorkshopItemUnit)} className={fieldCls}>
            {WORKSHOP_ITEM_UNITS.map((u) => (
              <option key={u} value={u}>
                {t(WS_UNIT_KEY[u])}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className={labelCls}>
          {t("wsUnitPrice")}
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={unitPrice}
            onChange={(e) => setUnitPrice(e.target.value)}
            className={fieldCls}
          />
        </label>
        <label className={labelCls}>
          {t("partSupplier")}
          <input value={supplier} onChange={(e) => setSupplier(e.target.value)} className={fieldCls} maxLength={200} />
        </label>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onClose}
          disabled={pending}
          className="min-h-11 flex-1 rounded-xl border border-border bg-card px-3 text-sm font-medium disabled:opacity-50"
        >
          {t("cancel")}
        </button>
        <button
          type="submit"
          disabled={pending}
          aria-busy={pending || undefined}
          className="inline-flex min-h-11 flex-[2] items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-semibold text-accent-foreground disabled:opacity-50"
        >
          {pending && <Spinner />}
          {t("repairOneOffAdd")}
        </button>
      </div>
    </form>
  );
}
