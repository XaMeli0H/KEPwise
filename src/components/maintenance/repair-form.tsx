// src/components/maintenance/repair-form.tsx
"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { addRepair, updateRepair, deleteRepair } from "@/lib/actions/maintenance";
import { isUnderWarranty } from "@/lib/maintenance/calc";
import type { Repair, RepairSeverity, RepairStatus } from "@/types/database";
import type { VehicleOption } from "@/lib/maintenance/query";

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

export function RepairForm({
  vehicles,
  repair,
  vehicleLabel,
  defaultVehicleId,
}: {
  vehicles?: VehicleOption[];
  repair?: Repair;
  vehicleLabel?: string;
  defaultVehicleId?: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const editing = Boolean(repair);
  // Пришли из конкретной машины (?vehicle=…) — машина задана и зафиксирована.
  const lockedVehicle = !editing && Boolean(defaultVehicleId);

  const [vehicleId, setVehicleId] = useState(
    repair?.vehicle_id ?? defaultVehicleId ?? vehicles?.[0]?.id ?? "",
  );
  const [vehicleSearch, setVehicleSearch] = useState("");
  const [date, setDate] = useState(repair?.occurred_on ?? todayISO());
  const [description, setDescription] = useState(repair?.description ?? "");
  const [severity, setSeverity] = useState<RepairSeverity>(repair?.severity ?? "minor");
  const [isExternal, setIsExternal] = useState(repair?.is_external ?? false);
  const [serviceName, setServiceName] = useState(repair?.service_name ?? "");
  const [underWarranty, setUnderWarranty] = useState(repair?.under_warranty ?? false);
  const [isService, setIsService] = useState(repair?.is_service ?? false);
  const [status, setStatus] = useState<RepairStatus>(repair?.status ?? "open");
  const [laborCost, setLaborCost] = useState(repair ? String(repair.labor_cost) : "");
  const [invoice, setInvoice] = useState(repair?.invoice_number ?? "");
  const [error, setError] = useState(false);

  const today = todayISO();
  const vehicle = vehicles?.find((v) => v.id === vehicleId);
  const warranty = vehicle ? isUnderWarranty(vehicle.warranty_expires_at, today) : false;

  // Поиск авто по госномеру / марке / модели / номеру в парке.
  const q = vehicleSearch.trim().toLowerCase();
  const vehicleOptions = (vehicles ?? []).filter((v) =>
    !q
      ? true
      : `${v.plate_number} ${v.make} ${v.model} ${v.fleet_number}`.toLowerCase().includes(q),
  );
  const vehicleText = (v: VehicleOption) =>
    `${v.plate_number} · ${v.make} ${v.model}`.trim();

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";
  const label = "space-y-1 text-xs text-muted-foreground";

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!vehicleId || !date || !description.trim()) return;
    setError(false);
    start(async () => {
      try {
        const payload = {
          occurredOn: date,
          severity,
          description: description.trim(),
          isExternal,
          serviceName,
          underWarranty,
          isService,
          status,
          laborCost: Number(laborCost) || 0,
          invoiceNumber: invoice,
        };
        if (repair) {
          await updateRepair({ id: repair.id, ...payload });
          router.push(`/maintenance/${repair.id}`);
        } else {
          const id = await addRepair({ vehicleId, ...payload });
          router.push(`/maintenance/${id}`);
        }
      } catch {
        setError(true);
      }
    });
  };

  const remove = () => {
    if (!repair) return;
    start(async () => {
      try {
        await deleteRepair(repair.id);
        router.push("/maintenance");
      } catch {
        setError(true);
      }
    });
  };

  const pill = (active: boolean) =>
    `min-h-11 flex-1 rounded-xl border px-3 text-sm ${
      active ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-foreground"
    }`;

  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      {warranty && (
        <p className="rounded-xl bg-warning/15 px-3 py-2 text-sm text-warning">
          ⚠ {t("repairWarrantyAlert")}
          {vehicle?.warranty_dealer_name ? `: ${vehicle.warranty_dealer_name}` : ""}
        </p>
      )}
      <label className={label}>
        {t("repairVehicle")}
        {editing || lockedVehicle ? (
          <input
            type="text"
            value={editing ? (vehicleLabel ?? "") : vehicle ? vehicleText(vehicle) : ""}
            className={`${field} opacity-70`}
            disabled
          />
        ) : (
          <div className="space-y-2">
            <input
              type="search"
              value={vehicleSearch}
              onChange={(e) => setVehicleSearch(e.target.value)}
              placeholder={t("repairVehicleSearch")}
              className={field}
            />
            <select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} className={field} required>
              {!vehicleOptions.some((v) => v.id === vehicleId) && <option value="">—</option>}
              {vehicleOptions.map((v) => (
                <option key={v.id} value={v.id}>{vehicleText(v)}</option>
              ))}
            </select>
          </div>
        )}
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          {t("repairDate")}
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={field} required />
        </label>
        <label className={label}>
          {t("repairLabor")} €
          <input type="number" inputMode="decimal" step="0.01" value={laborCost} onChange={(e) => setLaborCost(e.target.value)} className={field} />
        </label>
      </div>
      <label className={label}>
        {t("repairDefect")}
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} className="w-full rounded-xl border border-border bg-card p-3 text-sm" rows={2} required />
      </label>
      <div className={label}>
        {t("repairSeverity")}
        <div className="flex gap-2">
          <button type="button" onClick={() => setSeverity("minor")} className={pill(severity === "minor")}>{t("repairMinor")}</button>
          <button type="button" onClick={() => setSeverity("major")} className={pill(severity === "major")}>{t("repairMajor")}</button>
        </div>
      </div>
      <div className={label}>
        {t("repairStatus")}
        <select value={status} onChange={(e) => setStatus(e.target.value as RepairStatus)} className={field}>
          <option value="open">{t("repairOpen")}</option>
          <option value="in_progress">{t("repairInProgress")}</option>
          <option value="done">{t("repairDone")}</option>
        </select>
      </div>
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input type="checkbox" checked={isExternal} onChange={(e) => setIsExternal(e.target.checked)} className="size-4" />
        {t("repairExternal")}
      </label>
      {isExternal && (
        <label className={label}>
          {t("repairServiceName")}
          <input type="text" value={serviceName} onChange={(e) => setServiceName(e.target.value)} className={field} />
        </label>
      )}
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input type="checkbox" checked={underWarranty} onChange={(e) => setUnderWarranty(e.target.checked)} className="size-4" />
        {t("repairWarranty")}
      </label>
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input type="checkbox" checked={isService} onChange={(e) => setIsService(e.target.checked)} className="size-4" />
        🔧 {t("repairIsService")}
      </label>
      <label className={label}>
        {t("repairInvoice")}
        <input type="text" value={invoice} onChange={(e) => setInvoice(e.target.value)} className={field} />
      </label>
      {error && <p className="text-xs text-danger">{t("repairNone")}</p>}
      <button type="submit" disabled={pending} className="min-h-11 w-full rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50">
        {t("save")}
      </button>
      {editing && (
        <button type="button" onClick={remove} disabled={pending} className="min-h-11 w-full rounded-xl border border-danger px-3 text-sm font-medium text-danger disabled:opacity-50">
          {t("delete")}
        </button>
      )}
    </form>
  );
}
