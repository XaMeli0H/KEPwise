"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Label, Select } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n/context";
import {
  createVehicle,
  updateVehicle,
  type VehicleFormInput,
} from "@/lib/actions/fleet";
import type { Employee, Vehicle } from "@/types/database";

export function VehicleForm({
  vehicle,
  employees,
}: {
  vehicle?: Vehicle;
  employees: Employee[];
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function handleSubmit(formData: FormData) {
    const input: VehicleFormInput = {
      fleet_number: String(formData.get("fleet_number")),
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
      avg_fuel_consumption: formData.get("avg_fuel_consumption")
        ? Number(formData.get("avg_fuel_consumption"))
        : null,
      assigned_employee_id: String(formData.get("assigned_employee_id") || "") || null,
      gls_tour_number: String(formData.get("gls_tour_number") ?? "") || null,
      postal_code: String(formData.get("postal_code") ?? "") || null,
      geo_zone: String(formData.get("geo_zone") ?? "") || null,
      warranty_expires_at: String(formData.get("warranty_expires_at") ?? "") || null,
      warranty_dealer_name: String(formData.get("warranty_dealer_name") ?? "") || null,
      has_scanner: formData.get("has_scanner") === "on",
      has_fire_extinguisher: formData.get("has_fire_extinguisher") === "on",
      has_cargo_net: formData.get("has_cargo_net") === "on",
      has_blaue_mappe: formData.get("has_blaue_mappe") === "on",
    };

    startTransition(async () => {
      if (vehicle) {
        await updateVehicle(vehicle.id, input);
        router.push(`/fleet/${vehicle.id}`);
      } else {
        const id = await createVehicle(input);
        router.push(`/fleet/${id}`);
      }
    });
  }

  return (
    <form action={handleSubmit} className="space-y-4">
      <div className="grid gap-3">
        <div>
          <Label htmlFor="fleet_number">{t("fleetNumber")}</Label>
          <Input id="fleet_number" name="fleet_number" defaultValue={vehicle?.fleet_number} required />
        </div>
        <div>
          <Label htmlFor="plate_number">{t("plateNumber")}</Label>
          <Input id="plate_number" name="plate_number" defaultValue={vehicle?.plate_number} required />
        </div>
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
            <Input id="year" name="year" type="number" defaultValue={vehicle?.year ?? ""} />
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
            {employees.map((e) => (
              <option key={e.id} value={e.id}>{e.full_name}</option>
            ))}
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="gls_tour_number">{t("tour")}</Label>
            <Input id="gls_tour_number" name="gls_tour_number" defaultValue={vehicle?.gls_tour_number ?? ""} />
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
      <Button type="submit" disabled={pending} className="w-full">
        {pending ? "…" : t("save")}
      </Button>
    </form>
  );
}
