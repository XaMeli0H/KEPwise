// Форма единицы оборудования мастерской (создание/правка).
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { addEquipment, updateEquipment } from "@/lib/actions/workshop";
import { Spinner } from "@/components/ui/spinner";
import type { WorkshopEquipment } from "@/types/database";
import { DateField } from "@/components/ui/date-field";

export function EquipmentForm({
  equipment,
  onDone,
}: {
  equipment?: WorkshopEquipment;
  onDone?: () => void;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [name, setName] = useState(equipment?.name ?? "");
  const [description, setDescription] = useState(equipment?.description ?? "");
  const [purchasedOn, setPurchasedOn] = useState(equipment?.purchased_on ?? "");
  const [purchaseCost, setPurchaseCost] = useState(
    equipment?.purchase_cost == null ? "" : String(equipment.purchase_cost),
  );
  const [supplier, setSupplier] = useState(equipment?.supplier ?? "");
  const [serialNumber, setSerialNumber] = useState(equipment?.serial_number ?? "");
  const [warrantyUntil, setWarrantyUntil] = useState(equipment?.warranty_until ?? "");
  const [uvvInterval, setUvvInterval] = useState(
    equipment?.uvv_interval_months == null ? "" : String(equipment.uvv_interval_months),
  );
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setError(null);
    const input = {
      name,
      description,
      purchasedOn: purchasedOn || null,
      purchaseCost: purchaseCost === "" ? null : Number(purchaseCost),
      supplier,
      serialNumber,
      warrantyUntil: warrantyUntil || null,
      uvvIntervalMonths: uvvInterval === "" ? null : Number(uvvInterval),
    };
    start(async () => {
      try {
        const r = equipment ? await updateEquipment(equipment.id, input) : await addEquipment(input);
        if (!r.ok) {
          setError(tError(r.error));
          return;
        }
        router.refresh();
        onDone?.();
        if (!equipment) {
          setName("");
          setDescription("");
          setPurchasedOn("");
          setPurchaseCost("");
          setSupplier("");
          setSerialNumber("");
          setWarrantyUntil("");
          setUvvInterval("");
        }
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

  return (
    <form onSubmit={submit} className="space-y-2">
      <label className="block space-y-1 text-xs text-muted-foreground">
        {t("wsItemName")}
        <input value={name} onChange={(e) => setName(e.target.value)} className={field} required />
      </label>
      <label className="block space-y-1 text-xs text-muted-foreground">
        {t("complaintDesc")}
        <input value={description} onChange={(e) => setDescription(e.target.value)} className={field} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("wsPurchasedOn")}
          <DateField value={purchasedOn} onChange={(e) => setPurchasedOn(e.target.value)} className={field} />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("wsPurchaseCost")}
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={purchaseCost}
            onChange={(e) => setPurchaseCost(e.target.value)}
            className={field}
          />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("partSupplier")}
          <input value={supplier} onChange={(e) => setSupplier(e.target.value)} className={field} />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("wsSerialNumber")}
          <input value={serialNumber} onChange={(e) => setSerialNumber(e.target.value)} className={field} />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("wsWarrantyUntil")}
          <DateField value={warrantyUntil} onChange={(e) => setWarrantyUntil(e.target.value)} className={field} />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("wsUvvInterval")}
          <input
            type="number"
            min="1"
            step="1"
            inputMode="numeric"
            value={uvvInterval}
            onChange={(e) => setUvvInterval(e.target.value)}
            className={field}
          />
        </label>
      </div>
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
