"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { AppIcon } from "@/components/ui/app-icon";
import { Checkbox, Input, Label, Select } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n/context";
import {
  createVehicle,
  updateVehicle,
  type VehicleFormInput,
} from "@/lib/actions/fleet";
import {
  listMakes,
  modelsForMake,
  generationsFor,
  findModel,
  generationLabel,
} from "@/lib/fleet/vehicle-catalog";
import type { Employee, Tour, Vehicle, VehicleFuelType } from "@/types/database";

const OTHER = "__other__";
const MAKES = listMakes();
const inCatalog = (make: string | undefined | null) => !!make && MAKES.includes(make);

export function VehicleForm({
  vehicle,
  employees,
  tours = [],
  occupiedBy = {},
}: {
  vehicle?: Vehicle;
  employees: Employee[];
  tours?: Tour[];
  /** employeeId -> fleet_number авто, за которым он уже закреплён (без текущего). */
  occupiedBy?: Record<string, string>;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const fmt = (key: string, vars: Record<string, string>) =>
    Object.entries(vars).reduce((s, [k, val]) => s.replace(`{${k}}`, val), t(key));

  // Каскад марка → модель → поколение. Если авто не из каталога (старая запись
  // с произвольной маркой) — стартуем в ручном режиме.
  const catalogVehicle = inCatalog(vehicle?.make);
  const [manual, setManual] = useState(!!vehicle?.make && !catalogVehicle);
  const [make, setMake] = useState(catalogVehicle ? vehicle!.make : "");
  const [model, setModel] = useState(catalogVehicle ? vehicle!.model : "");
  const [year, setYear] = useState(vehicle?.year ? String(vehicle.year) : "");
  const [fuel, setFuel] = useState<VehicleFuelType>(vehicle?.fuel_type ?? "diesel");
  // Тур: селект существующих; «+ Новый тур…» переключает на инлайн-ввод номера.
  const [newTour, setNewTour] = useState(false);
  const [tourId, setTourId] = useState(vehicle?.tour_id ?? "");

  const models = manual ? [] : modelsForMake(make);
  const gens = manual ? [] : generationsFor(make, model);

  function onMakeChange(v: string) {
    if (v === OTHER) {
      setManual(true);
      setMake("");
      setModel("");
      return;
    }
    setMake(v);
    setModel("");
    setYear("");
  }

  function onModelChange(v: string) {
    if (v === OTHER) {
      setManual(true);
      return;
    }
    setModel(v);
    setYear("");
    const m = findModel(make, v);
    if (m) setFuel(m.fuel);
  }

  function onGenChange(idx: string) {
    const gen = gens[Number(idx)];
    if (gen) setYear(String(gen.to ?? gen.from));
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    // onSubmit + preventDefault — иначе React сбрасывает все поля формы после отправки.
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const input: VehicleFormInput = {
      plate_number: String(formData.get("plate_number")),
      vehicle_type: String(formData.get("vehicle_type")) as VehicleFormInput["vehicle_type"],
      vehicle_class: String(formData.get("vehicle_class")) as VehicleFormInput["vehicle_class"],
      make: String(formData.get("make") ?? ""),
      model: String(formData.get("model") ?? ""),
      year: formData.get("year") ? Number(formData.get("year")) : null,
      vin: String(formData.get("vin") ?? "") || null,
      current_odometer: Number(formData.get("current_odometer") ?? 0),
      last_service_odometer: Number(formData.get("last_service_odometer") ?? 0),
      service_interval_km: Number(formData.get("service_interval_km") ?? 15000),
      status: String(formData.get("status")) as VehicleFormInput["status"],
      fuel_type: String(formData.get("fuel_type") || "diesel") as VehicleFuelType,
      avg_fuel_consumption: formData.get("avg_fuel_consumption")
        ? Number(formData.get("avg_fuel_consumption"))
        : null,
      assigned_employee_id: String(formData.get("assigned_employee_id") || "") || null,
      ...(newTour
        ? { new_tour_number: String(formData.get("new_tour_number") ?? "") || null }
        : { tour_id: tourId || null }),
      postal_code: String(formData.get("postal_code") ?? "") || null,
      geo_zone: String(formData.get("geo_zone") ?? "") || null,
      warranty_expires_at: String(formData.get("warranty_expires_at") ?? "") || null,
      warranty_dealer_name: String(formData.get("warranty_dealer_name") ?? "") || null,
      has_scanner: formData.get("has_scanner") === "on",
      has_fire_extinguisher: formData.get("has_fire_extinguisher") === "on",
      has_cargo_net: formData.get("has_cargo_net") === "on",
      has_blaue_mappe: formData.get("has_blaue_mappe") === "on",
    };

    if (typeof input.year === "number" && (input.year < 1900 || input.year > 2100)) {
      setError(t("yearInvalid"));
      return;
    }

    setError(null);
    startTransition(async () => {
      const res = vehicle ? await updateVehicle(vehicle.id, input) : await createVehicle(input);
      if (res.ok) {
        router.push(`/fleet/${res.id ?? vehicle?.id}`);
        return;
      }
      const msg = res.error ?? "";
      const occupied = msg.match(/^DRIVER_OCCUPIED::(.+)$/);
      // Показываем реальную причину (RLS/ограничение), а не общий текст.
      setError(occupied ? fmt("driverOccupied", { fleet: occupied[1] }) : msg || t("saveFailed"));
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid gap-3">
        {/* Номер в парке выдаёт БД (1, 2, 3… по порядку добавления) и не меняется. */}
        <div>
          <Label>{t("fleetNumber")}</Label>
          <p className="flex min-h-11 items-center rounded-xl border border-border bg-muted px-3 text-sm text-muted-foreground">
            {vehicle ? `№ ${vehicle.fleet_number}` : t("fleetNumberAuto")}
          </p>
        </div>
        <div>
          <Label htmlFor="plate_number">{t("plateNumber")}</Label>
          <Input id="plate_number" name="plate_number" defaultValue={vehicle?.plate_number} required />
        </div>

        {/* Марка / модель / поколение — каскадные списки из каталога (без опечаток),
            с переключением на ручной ввод для авто не из списка. */}
        {manual ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="make">{t("make")}</Label>
                <Input id="make" name="make" defaultValue={vehicle?.make ?? ""} />
              </div>
              <div>
                <Label htmlFor="model">{t("model")}</Label>
                <Input id="model" name="model" defaultValue={vehicle?.model ?? ""} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="year">{t("year")}</Label>
                <Input id="year" name="year" type="number" min={1900} max={2100} defaultValue={vehicle?.year ?? ""} />
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => setManual(false)}
                  className="text-sm text-accent underline-offset-2 hover:underline"
                >
                  ← {t("make")} / {t("model")}
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="make">{t("make")}</Label>
                <Select id="make" name="make" value={make} onChange={(e) => onMakeChange(e.target.value)}>
                  <option value="">—</option>
                  {MAKES.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                  <option value={OTHER}>{t("optionOther")}…</option>
                </Select>
              </div>
              <div>
                <Label htmlFor="model">{t("model")}</Label>
                <Select
                  id="model"
                  name="model"
                  value={model}
                  onChange={(e) => onModelChange(e.target.value)}
                  disabled={!make}
                >
                  <option value="">—</option>
                  {models.map((m) => (
                    <option key={m.name} value={m.name}>{m.name}</option>
                  ))}
                  {make && <option value={OTHER}>{t("optionOther")}…</option>}
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="generation">{t("generation")}</Label>
                <Select
                  id="generation"
                  onChange={(e) => onGenChange(e.target.value)}
                  disabled={!gens.length}
                  defaultValue=""
                >
                  <option value="">—</option>
                  {gens.map((gen, i) => (
                    <option key={i} value={i}>{generationLabel(gen)}</option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="year">{t("year")}</Label>
                <Input
                  id="year"
                  name="year"
                  type="number"
                  min={1900}
                  max={2100}
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                />
              </div>
            </div>
          </>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="fuel_type">{t("fuelType")}</Label>
            <Select
              id="fuel_type"
              name="fuel_type"
              value={fuel}
              onChange={(e) => setFuel(e.target.value as VehicleFuelType)}
            >
              <option value="diesel">{t("fuelDiesel")}</option>
              <option value="petrol">{t("fuelPetrol")}</option>
              <option value="electric">{t("fuelElectric")}</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="vehicle_type">{t("vehicleType")}</Label>
            <Select id="vehicle_type" name="vehicle_type" defaultValue={vehicle?.vehicle_type ?? "van"}>
              <option value="van">{t("typeVan")}</option>
              <option value="truck_small">{t("typeTruckSmall")}</option>
              <option value="truck_large">{t("typeTruckLarge")}</option>
              <option value="other">{t("optionOther")}</option>
            </Select>
          </div>
        </div>
        <div>
          <Label htmlFor="vehicle_class">{t("vehicleClass")}</Label>
          <Select id="vehicle_class" name="vehicle_class" defaultValue={vehicle?.vehicle_class ?? "N1"}>
            <option value="N1">N1 (≤ 3.5 t)</option>
            <option value="N2">N2 (3.5–12 t)</option>
            <option value="N3">N3 (&gt; 12 t)</option>
            <option value="M1">M1</option>
            <option value="other">{t("optionOther")}</option>
          </Select>
        </div>
        <div>
          <Label htmlFor="status">{t("status")}</Label>
          <Select id="status" name="status" defaultValue={vehicle?.status ?? "at_base"}>
            <option value="active">{t("active")}</option>
            <option value="at_base">{t("atBase")}</option>
            <option value="in_maintenance">{t("inMaintenance")}</option>
            <option value="out_of_service">{t("outOfService")}</option>
            <option value="reserved">{t("reserved")}</option>
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="current_odometer">{t("odometer")}</Label>
            <Input id="current_odometer" name="current_odometer" type="number" defaultValue={vehicle?.current_odometer ?? 0} />
          </div>
          <div>
            <Label htmlFor="last_service_odometer">{t("lastServiceKm")}</Label>
            <Input id="last_service_odometer" name="last_service_odometer" type="number" defaultValue={vehicle?.last_service_odometer ?? 0} />
          </div>
        </div>
        <div>
          <Label htmlFor="service_interval_km">{t("serviceInterval")}</Label>
          <Input id="service_interval_km" name="service_interval_km" type="number" defaultValue={vehicle?.service_interval_km ?? 15000} />
        </div>
        <div>
          <Label htmlFor="avg_fuel_consumption">{t("avgConsumption")}</Label>
          <Input id="avg_fuel_consumption" name="avg_fuel_consumption" type="number" step="0.1" defaultValue={vehicle?.avg_fuel_consumption ?? ""} />
        </div>
        <div>
          <Label htmlFor="assigned_employee_id">{t("driver")}</Label>
          <Select id="assigned_employee_id" name="assigned_employee_id" defaultValue={vehicle?.assigned_employee_id ?? ""}>
            <option value="">—</option>
            {employees.map((e) => {
              const occ = occupiedBy[e.id];
              return (
                <option key={e.id} value={e.id} disabled={Boolean(occ)}>
                  {e.full_name}
                  {occ ? ` — ${fmt("occupiedByVehicle", { fleet: occ })}` : ""}
                </option>
              );
            })}
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor={newTour ? "new_tour_number" : "tour_id"}>{t("tour")}</Label>
            {newTour ? (
              <div className="space-y-2">
                <Input id="new_tour_number" name="new_tour_number" placeholder="6402" />
                <button
                  type="button"
                  onClick={() => setNewTour(false)}
                  className="text-sm text-accent underline-offset-2 hover:underline"
                >
                  ← {t("tour")}
                </button>
              </div>
            ) : (
              <Select
                id="tour_id"
                value={tourId}
                onChange={(e) => {
                  if (e.target.value === OTHER) {
                    setNewTour(true);
                    return;
                  }
                  setTourId(e.target.value);
                }}
              >
                <option value="">—</option>
                {tours.map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {tr.tour_number}
                    {tr.zone ? ` · ${tr.zone}` : ""}
                  </option>
                ))}
                <option value={OTHER}>＋ {t("createNewTour")}…</option>
              </Select>
            )}
          </div>
          <div>
            <Label htmlFor="postal_code">{t("postalCode")}</Label>
            <Input id="postal_code" name="postal_code" defaultValue={vehicle?.postal_code ?? ""} />
          </div>
        </div>
        <div>
          <Label htmlFor="geo_zone">{t("geoZone")}</Label>
          <Input id="geo_zone" name="geo_zone" defaultValue={vehicle?.geo_zone ?? ""} placeholder={t("geoZoneAuto")} />
        </div>
        <div className="rounded-2xl border border-border p-4">
          <p className="mb-3 text-sm font-semibold">{t("equipment")}</p>
          <div className="space-y-2">
            <Checkbox name="has_scanner" label={t("scanner")} defaultChecked={vehicle?.has_scanner} />
            <Checkbox name="has_fire_extinguisher" label={t("fireExtinguisher")} defaultChecked={vehicle?.has_fire_extinguisher} />
            <Checkbox name="has_cargo_net" label={t("cargoNet")} defaultChecked={vehicle?.has_cargo_net} />
            <Checkbox name="has_blaue_mappe" label={t("blaueMappe")} defaultChecked={vehicle?.has_blaue_mappe} />
          </div>
        </div>
        <div className="rounded-2xl border border-border p-4">
          <p className="mb-3 text-sm font-semibold">{t("warranty")}</p>
          <div className="space-y-3">
            <div>
              <Label htmlFor="warranty_expires_at">{t("warrantyExpires")}</Label>
              <Input id="warranty_expires_at" name="warranty_expires_at" type="date" defaultValue={vehicle?.warranty_expires_at ?? ""} />
            </div>
            <div>
              <Label htmlFor="warranty_dealer_name">{t("warrantyDealer")}</Label>
              <Input id="warranty_dealer_name" name="warranty_dealer_name" defaultValue={vehicle?.warranty_dealer_name ?? ""} />
            </div>
          </div>
        </div>
      </div>
      {error && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setError(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-card p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-base font-semibold text-danger">
              <AppIcon name="warn" className="inline size-4 -translate-y-px" /> {t("saveFailed")}
            </p>
            <p className="mt-2 break-words text-sm text-foreground">{error}</p>
            <button
              type="button"
              onClick={() => setError(null)}
              className="mt-4 w-full rounded-full bg-accent px-3 py-2.5 text-sm font-medium text-accent-foreground"
            >
              OK
            </button>
          </div>
        </div>
      )}
      <Button type="submit" loading={pending} className="w-full">
        {t("save")}
      </Button>
    </form>
  );
}
