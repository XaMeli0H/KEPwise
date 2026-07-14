// src/components/maintenance/part-form.tsx
"use client";

import { useState } from "react";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { addRepairPart } from "@/lib/actions/maintenance";

export function PartForm({ repairId }: { repairId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [name, setName] = useState("");
  const [number, setNumber] = useState("");
  const [supplier, setSupplier] = useState("");
  const [cost, setCost] = useState("");

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";
  const label = "space-y-1 text-xs text-muted-foreground";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    start(async () => {
      try {
        await addRepairPart({
          repairId,
          name: name.trim(),
          partNumber: number,
          supplier,
          cost: Number(cost) || 0,
        });
        setName("");
        setNumber("");
        setSupplier("");
        setCost("");
        router.refresh();
      } catch {
        /* no-op */
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-sm font-medium">{t("partAdd")}</p>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          {t("partName")}
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} className={field} required />
        </label>
        <label className={label}>
          {t("partNumber")}
          <input type="text" value={number} onChange={(e) => setNumber(e.target.value)} className={field} />
        </label>
        <label className={label}>
          {t("partSupplier")}
          <input type="text" value={supplier} onChange={(e) => setSupplier(e.target.value)} className={field} />
        </label>
        <label className={label}>
          €
          <input type="number" inputMode="decimal" step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} className={field} />
        </label>
      </div>
      <button type="submit" disabled={pending} className="min-h-11 w-full rounded-full bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50">
        {t("partAdd")}
      </button>
    </form>
  );
}
