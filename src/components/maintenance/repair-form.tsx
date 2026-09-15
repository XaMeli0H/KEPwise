// src/components/maintenance/repair-form.tsx
// Единая форма ремонта: и «Добавить ремонт», и «Авто сломалось». Минимум полей:
// авто · описание · тяжесть · стадия · плановое ТО. Статус машины выводится из стадии.
"use client";

import { useState } from "react";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { AppIcon } from "@/components/ui/app-icon";
import { saveRepair, deleteRepair } from "@/lib/actions/maintenance";
import type { Repair, RepairSeverity, RepairStatus, ServicePlanItem } from "@/types/database";
import type { VehicleOption } from "@/lib/maintenance/query";
import { itemAppliesTo, rangedItemsWithoutYear } from "@/lib/workshop/service-plan";
import { errorCode } from "@/lib/i18n/action-errors";
import { localToday } from "@/lib/i18n/local-date";

/** Машина для подбора пункта регламента, когда списка машин у формы нет. */
type PlanVehicle = { id: string; make: string | null; model: string | null; year: number | null };

export function RepairForm({
  vehicles,
  repair,
  vehicleLabel,
  defaultVehicleId,
  breakdown = false,
  partsCost: partsCostInitial,
  servicePlanItems = [],
  planVehicle,
  today,
}: {
  vehicles?: VehicleOption[];
  /**
   * Марка, модель и год машины для формы без списка машин — «машина сломалась» в
   * карточке и правка ремонта. Без неё форма писала «регламента нет» под блоком
   * регламента с двумя пунктами (прогон 14.09, A2).
   */
  planVehicle?: PlanVehicle;
  /** Сегодня в поясе фирмы, с сервера. */
  today?: string;
  /** Регламент компании (143): закрытый ремонт двигает точку отсчёта пункта. */
  servicePlanItems?: ServicePlanItem[];
  repair?: Repair;
  vehicleLabel?: string;
  defaultVehicleId?: string;
  breakdown?: boolean;
  partsCost?: number;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const editing = Boolean(repair);
  const lockedVehicle = !editing && (Boolean(defaultVehicleId) || breakdown);

  const [vehicleId, setVehicleId] = useState(
    repair?.vehicle_id ?? defaultVehicleId ?? vehicles?.[0]?.id ?? "",
  );
  const [vehicleSearch, setVehicleSearch] = useState("");
  const [description, setDescription] = useState(repair?.description ?? "");
  const [severity, setSeverity] = useState<RepairSeverity>(repair?.severity ?? "minor");
  const [status, setStatus] = useState<RepairStatus>(repair?.status ?? "open");
  const [isService, setIsService] = useState(repair?.is_service ?? false);
  const [laborCost, setLaborCost] = useState(repair?.labor_cost ? String(repair.labor_cost) : "");
  const [partsCost, setPartsCost] = useState(partsCostInitial ? String(partsCostInitial) : "");
  const [workWarrantyUntil, setWorkWarrantyUntil] = useState(repair?.work_warranty_until ?? "");
  const [error, setError] = useState<string | null>(null);
  const [serviceItemId, setServiceItemId] = useState(repair?.service_item_id ?? "");
  // Пробег и дата самого ремонта: от них закрытый ремонт ставит точку регламента.
  // Без поля «по данным ремонта» означало «по пробегу дня закрытия» (A4).
  const [odometer, setOdometer] = useState(repair?.odometer != null ? String(repair.odometer) : "");
  const [occurredOn, setOccurredOn] = useState(repair?.occurred_on ?? today ?? localToday());

  const q = vehicleSearch.trim().toLowerCase();
  const vehicleOptions = (vehicles ?? []).filter((v) =>
    !q ? true : `${v.plate_number} ${v.make} ${v.model} ${v.fleet_number}`.toLowerCase().includes(q),
  );
  const vehicleText = (v: VehicleOption) => `${v.plate_number} · ${v.make} ${v.model}`.trim();
  const current = vehicles?.find((v) => v.id === vehicleId);

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";
  const label = "space-y-1 text-xs text-muted-foreground";
  const seg = (active: boolean) =>
    `min-h-10 flex-1 rounded-lg px-2 text-xs font-semibold transition ${
      active ? "bg-accent text-accent-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
    }`;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!vehicleId || !description.trim()) return;
    setError(null);
    start(async () => {
      try {
        const id = await saveRepair({
          id: repair?.id,
          vehicleId,
          description: description.trim(),
          severity,
          status,
          isService,
          serviceItemId: serviceItemId || null,
          odometer: odometer === "" ? null : Math.round(Number(odometer)),
          occurredOn: occurredOn || undefined,
          laborCost: status === "done" ? Number(laborCost) || 0 : undefined,
          partsCost: status === "done" ? Number(partsCost) || 0 : undefined,
          workWarrantyUntil: workWarrantyUntil || null,
          breakdown,
        });
        if (editing) router.push(`/maintenance/${id}`);
        else if (breakdown) router.push(`/fleet/${vehicleId}`);
        else router.push(`/maintenance/${id}`);
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  const remove = () => {
    if (!repair) return;
    start(async () => {
      try {
        await deleteRepair(repair.id);
        router.push(`/fleet/${repair.vehicle_id}?tab=repairs`);
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <label className={label}>
        {t("repairVehicle")}
        {editing || lockedVehicle ? (
          <input
            type="text"
            value={vehicleLabel ?? (current ? vehicleText(current) : "")}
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
            {vehicleOptions.length === 0 && !vehicleSearch && (
              <p className="text-sm text-muted-foreground">{t("emptyNoVehiclesHint")}</p>
            )}
            <select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} className={field} required disabled={vehicleOptions.length === 0 && !vehicleSearch}>
              {!vehicleOptions.some((v) => v.id === vehicleId) && <option value="">—</option>}
              {vehicleOptions.map((v) => (
                <option key={v.id} value={v.id}>{vehicleText(v)}</option>
              ))}
            </select>
          </div>
        )}
      </label>

      <label className={label}>
        {t("repairDefect")}
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="w-full rounded-xl border border-border bg-card p-3 text-sm"
          rows={2}
          required
        />
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          {t("repairDate")}
          <input
            type="date"
            value={occurredOn}
            onChange={(e) => setOccurredOn(e.target.value)}
            className={field}
            required
          />
        </label>
        <label className={label}>
          {t("odometer")}, {t("km")}
          <input
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            value={odometer}
            onChange={(e) => setOdometer(e.target.value)}
            placeholder="—"
            className={field}
          />
        </label>
      </div>

      <div className={label}>
        {t("repairSeverity")}
        <div className="flex gap-1 rounded-full bg-muted/40 p-1">
          <button type="button" onClick={() => setSeverity("minor")} className={seg(severity === "minor")}>
            {t("repairMinor")}
          </button>
          <button type="button" onClick={() => setSeverity("major")} className={seg(severity === "major")}>
            {t("repairMajor")}
          </button>
        </div>
      </div>

      <div className={label}>
        {t("repairStatus")}
        <div className="flex gap-1 rounded-full bg-muted/40 p-1">
          <button type="button" onClick={() => setStatus("open")} className={seg(status === "open")}>
            {t("repairOpen")}
          </button>
          <button type="button" onClick={() => setStatus("in_progress")} className={seg(status === "in_progress")}>
            {t("repairInProgress")}
          </button>
          <button type="button" onClick={() => setStatus("done")} className={seg(status === "done")}>
            {t("repairDone")}
          </button>
        </div>
      </div>

      {status === "done" && (
        <div className="grid grid-cols-2 gap-3">
          <label className={label}>
            {t("repairLabor")} (€)
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min={0}
              value={laborCost}
              onChange={(e) => setLaborCost(e.target.value)}
              placeholder="0"
              className={field}
            />
          </label>
          <label className={label}>
            {t("repairParts")} (€)
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min={0}
              value={partsCost}
              onChange={(e) => setPartsCost(e.target.value)}
              placeholder="0"
              className={field}
            />
          </label>
        </div>
      )}

      {status === "done" && (
        <label className={label}>
          {t("wsWorkWarrantyUntil")}
          <input
            type="date"
            value={workWarrantyUntil}
            onChange={(e) => setWorkWarrantyUntil(e.target.value)}
            className={field}
          />
        </label>
      )}

      <label className="flex items-center gap-2 text-sm text-foreground">
        <input type="checkbox" checked={isService} onChange={(e) => setIsService(e.target.checked)} className="size-4" />
        <AppIcon name="wrench" className="size-4" /> {t("repairIsService")}
      </label>

      {/* Пункт регламента (143): закрытие ремонта двигает точку отсчёта. У модели
          без регламента поле не показываем пустым — вместо него строка-подсказка.
          Уже выбранный пункт показываем всегда, даже архивный: иначе форма молча
          обнулила бы его при сохранении. */}
      {(() => {
        const found = (vehicles ?? []).find((x) => x.id === vehicleId);
        const v: PlanVehicle | undefined = found
          ? { id: found.id, make: found.make, model: found.model, year: found.year }
          : planVehicle && planVehicle.id === vehicleId
            ? planVehicle
            : undefined;
        // Машина ещё не выбрана (пустая компания на /maintenance/new) — про
        // регламент молчим: «для этой модели нет» здесь было бы о модели, которой нет.
        if (!v && !serviceItemId) return null;
        const lite = v ? { id: v.id, make: v.make, model: v.model, year: v.year, current_odometer: 0 } : null;
        const options = servicePlanItems.filter(
          (i) => (lite ? itemAppliesTo(i, lite) : false) || i.id === serviceItemId,
        );
        if (options.length === 0) {
          const noYear = lite ? rangedItemsWithoutYear(servicePlanItems, lite) : 0;
          return (
            <p className="text-xs text-muted-foreground">
              {noYear > 0
                ? t("servicePlanVehicleNoYear").replace("{n}", String(noYear))
                : t("servicePlanNoneForModel")}
            </p>
          );
        }
        return (
          <label className="block text-sm">
            <span className="mb-1 block text-muted-foreground">{t("repairServiceItem")}</span>
            <select value={serviceItemId} onChange={(e) => setServiceItemId(e.target.value)} className={field}>
              <option value="">—</option>
              {options.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.title}
                  {i.archived_at ? ` · ${t("archivedLabel")}` : ""}
                </option>
              ))}
            </select>
            {serviceItemId && (
              <span className="mt-1 block text-xs text-muted-foreground">{t("repairOdometerHint")}</span>
            )}
          </label>
        );
      })()}

      {error && <p className="text-xs text-danger">{error}</p>}
      <button
        type="submit"
        disabled={pending}
        className="min-h-11 w-full rounded-full bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {t("save")}
      </button>
      {editing && (
        <button
          type="button"
          onClick={remove}
          disabled={pending}
          className="min-h-11 w-full rounded-xl border border-danger px-3 text-sm font-medium text-danger disabled:opacity-50"
        >
          {t("delete")}
        </button>
      )}
    </form>
  );
}
