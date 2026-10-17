"use client";

import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { useState } from "react";
import { fuelUnitKeys } from "@/lib/fuel/units";
import { createPortal } from "react-dom";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useLeave } from "@/components/layout/use-leave";
import Link from "next/link";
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
import type { Vehicle, VehicleFuelType } from "@/types/database";
import { MAX_ODOMETER } from "@/lib/fleet/odometer-point";
import { TANK_MIN_LITERS, tankMax, tankRefusal } from "@/lib/telematics/tank-range";

const OTHER = "__other__";
const MAKES = listMakes();
const inCatalog = (make: string | undefined | null) => !!make && MAKES.includes(make);

export function VehicleForm({
  vehicle,
  employees,
  occupiedBy = {},
  statusHeld = false,
  statusUnknown = false,
}: {
  vehicle?: Vehicle;
  /** Только выпадающий список водителей — реквизиты сотрудника сюда не тянем. */
  employees: { id: string; full_name: string }[];
  /** employeeId -> fleet_number авто, за которым он уже закреплён (без текущего). */
  occupiedBy?: Record<string, string>;
  /** У машины есть открытый ремонт: статус держит он (триггер 248), форма его не меняет. */
  statusHeld?: boolean;
  /** Ремонты не загрузились: селект выключен с этим пояснением. */
  statusUnknown?: boolean;
}) {
  const { t, tError } = useI18n();
  const leave = useLeave();
  const [pending, startTransition] = useGuardedSubmit();
  const [error, setError] = useState<string | null>(null);
  const errorBackdrop = useBackdropDismiss(() => setError(null));
  // Пробег ниже текущего чинят аннулированием ошибочной точки на карточке обхода
  // (M5): туда ведёт ссылка из окна отказа.
  const [errorHref, setErrorHref] = useState<string | null>(null);
  const fmt = (key: string, vars: Record<string, string>) =>
    Object.entries(vars).reduce((s, [k, val]) => s.replace(`{${k}}`, val), t(key));

  // Каскад марка → модель → поколение. Если авто не из каталога (старая запись
  // с произвольной маркой) — стартуем в ручном режиме.
  const catalogVehicle = inCatalog(vehicle?.make);
  const [manual, setManual] = useState(!!vehicle?.make && !catalogVehicle);
  const [make, setMake] = useState(catalogVehicle ? vehicle!.make : "");
  const [model, setModel] = useState(catalogVehicle ? vehicle!.model : "");
  const [year, setYear] = useState(vehicle?.year ? String(vehicle.year) : "");
  // Исполнение («рестайлинг»): выбор поколения из каталога заполняет подпись,
  // руками можно поправить или вписать своё (L2H2, Facelift).
  const [trim, setTrim] = useState(vehicle?.trim ?? "");
  const [fuel, setFuel] = useState<VehicleFuelType>(vehicle?.fuel_type ?? "diesel");
  // Класс нужен полю «Объём бака»: у фургона потолок 200 л, у грузовика — 2000.
  const [vehicleClass, setVehicleClass] = useState<string>(vehicle?.vehicle_class ?? "N1");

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
    if (gen) {
      setYear(String(gen.to ?? gen.from));
      setTrim(generationLabel(gen));
    }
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
      trim: String(formData.get("trim") ?? "").trim() || null,
      vin: String(formData.get("vin") ?? "") || null,
      current_odometer: Number(formData.get("current_odometer") ?? 0),
      last_service_odometer: Number(formData.get("last_service_odometer") ?? 0),
      service_interval_km: Number(formData.get("service_interval_km") ?? 15000),
      // У существующей машины статус меняется только через «Изменить статус»
      // (событие в истории); форма шлёт прежний, сервер его всё равно не пишет.
      status: (vehicle ? vehicle.status : String(formData.get("status"))) as VehicleFormInput["status"],
      fuel_type: String(formData.get("fuel_type") || "diesel") as VehicleFuelType,
      avg_fuel_consumption: formData.get("avg_fuel_consumption")
        ? Number(formData.get("avg_fuel_consumption"))
        : null,
      // Объём бака: у электро поля нет, и ключ не шлём — выбор модели сам
      // переключает топливо, скрытое поле не должно стирать объём. У остальных
      // пустое поле — честное «стёрли».
      ...(String(formData.get("fuel_type") || "diesel") === "electric"
        ? {}
        : { tank_liters: formData.get("tank_liters") ? Number(formData.get("tank_liters")) : null }),
      // Поля видны только своему топливу (см. разметку ниже), поэтому у чужого
      // типа они просто отсутствуют в formData — и корректно уходят в null.
      battery_kwh: formData.get("battery_kwh") ? Number(formData.get("battery_kwh")) : null,
      avg_kwh_consumption: formData.get("avg_kwh_consumption")
        ? Number(formData.get("avg_kwh_consumption"))
        : null,
      // Бак AdBlue из формы убран (решение владельца 12.10): ключ не шлём вовсе,
      // чтобы сохранение не обнуляло уже введённое — оно ещё нужно аудиту.
      avg_adblue_consumption: formData.get("avg_adblue_consumption")
        ? Number(formData.get("avg_adblue_consumption"))
        : null,
      assigned_employee_id: String(formData.get("assigned_employee_id") || "") || null,
      has_fire_extinguisher: formData.get("has_fire_extinguisher") === "on",
      has_cargo_net: formData.get("has_cargo_net") === "on",
      has_blaue_mappe: formData.get("has_blaue_mappe") === "on",
      has_warning_triangle: formData.get("has_warning_triangle") === "on",
      has_first_aid_kit: formData.get("has_first_aid_kit") === "on",
      has_hand_truck: formData.get("has_hand_truck") === "on",
      has_safety_shoes: formData.get("has_safety_shoes") === "on",
      has_safety_vest: formData.get("has_safety_vest") === "on",
      gross_weight_kg: formData.get("gross_weight_kg") ? Number(formData.get("gross_weight_kg")) : null,
      in_fleet_since: String(formData.get("in_fleet_since") ?? "") || null,
      ownership: (String(formData.get("ownership") ?? "") || null) as VehicleFormInput["ownership"],
      used_for_kep: formData.get("used_for_kep") === "on",
    };

    if (typeof input.year === "number" && (input.year < 1900 || input.year > 2100)) {
      setError(t("yearInvalid"));
      return;
    }

    // Границы объёма бака — против опечаток; сервер проверяет то же. Старое
    // значение из импорта вне границ не трогаем, пока его не меняют.
    if (input.tank_liters !== undefined && input.tank_liters !== (vehicle?.tank_liters ?? null)) {
      const tankError = tankRefusal(input.tank_liters, input.vehicle_class);
      if (tankError) {
        setError(tError(tankError));
        return;
      }
    }

    setError(null);
    setErrorHref(null);
    startTransition(async () => {
      const res = vehicle ? await updateVehicle(vehicle.id, input) : await createVehicle(input);
      if (res.ok) {
        // Объём сохранён, но до KEPgeo не дошёл — карточка скажет об этом прямо.
        // Форма уходит из истории (17.10): с push «Назад» с карточки снова открывал её.
        // Новая машина — карточка вместо формы; правка — шаг назад к карточке под формой.
        const card = `/fleet/${res.id ?? vehicle?.id}`;
        if (!vehicle) leave.to(`${card}${res.tankPending ? "?tank=pending" : ""}`);
        else if (res.tankPending) leave.backTo(`${card}?tank=pending`);
        else leave.back(card, { refresh: true });
        return;
      }
      const msg = res.error ?? "";
      const occupied = msg.match(/^DRIVER_OCCUPIED::(.+)$/);
      // Понятную причину показываем только для распознанных кодов; сырые ошибки БД
      // (constraint/RLS) не выводим — это утечка схемы и текст не локализован.
      // tError: известный код → объяснение, всё прочее → общий текст (сырое не течёт).
      setError(occupied ? fmt("driverOccupied", { fleet: occupied[1] }) : tError(msg || "saveFailed"));
      if (msg === "odoBelowCurrent" && vehicle) setErrorHref(`/inspection/${vehicle.id}`);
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
            <div>
              <Label htmlFor="trim">{t("trim")}</Label>
              <Input id="trim" name="trim" value={trim} onChange={(e) => setTrim(e.target.value)} placeholder="Facelift 2021 · L2H2" />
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
          <Select id="vehicle_class" name="vehicle_class" value={vehicleClass} onChange={(e) => setVehicleClass(e.target.value)}>
            <option value="N1">N1 (≤ 3.5 t)</option>
            <option value="N2">N2 (3.5–12 t)</option>
            <option value="N3">N3 (&gt; 12 t)</option>
            <option value="M1">M1</option>
            <option value="other">{t("optionOther")}</option>
          </Select>
        </div>
        {/* Marktzugang (210): класс ≤/>3,5 т по полной массе, «в парке с» — для
            численности парка по годам в Eigenerklärung PQ-KEP. */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="gross_weight_kg">{t("vehGrossWeight")}</Label>
            <Input id="gross_weight_kg" name="gross_weight_kg" type="number" inputMode="numeric" min={300} max={60000} step={1} placeholder="3500" defaultValue={vehicle?.gross_weight_kg ?? ""} />
          </div>
          <div>
            <Label htmlFor="in_fleet_since">{t("vehInFleetSince")}</Label>
            <Input id="in_fleet_since" name="in_fleet_since" type="date" defaultValue={vehicle?.in_fleet_since ?? ""} />
          </div>
          <div>
            <Label htmlFor="ownership">{t("vehOwnership")}</Label>
            <Select id="ownership" name="ownership" defaultValue={vehicle?.ownership ?? ""}>
              <option value="">—</option>
              <option value="own">{t("vehOwnershipOwn")}</option>
              <option value="leasing">{t("vehOwnershipLeasing")}</option>
              <option value="rent">{t("vehOwnershipRent")}</option>
            </Select>
          </div>
          <div className="flex items-end">
            <Checkbox name="used_for_kep" label={t("vehUsedForKep")} defaultChecked={vehicle?.used_for_kep ?? true} />
          </div>
        </div>
        {/* Статус задаётся при заведении машины; дальше — только «⋯ → Изменить
            статус», чтобы смена попала в историю (M5, 27.09). */}
        {vehicle && statusHeld ? (
          <div>
            <Label htmlFor="status">{t("status")}</Label>
            <Select id="status" name="status" value={vehicle.status} disabled aria-describedby="status-held">
              <option value="active">{t("active")}</option>
              <option value="at_base">{t("atBase")}</option>
              <option value="in_maintenance">{t("inMaintenance")}</option>
              <option value="out_of_service">{t("outOfService")}</option>
              <option value="reserved">{t("reserved")}</option>
            </Select>
            <p id="status-held" className="mt-1 text-xs text-muted-foreground">{t(statusUnknown ? "repairOpenLoadFailed" : "repairStatusHeld")}</p>
          </div>
        ) : vehicle ? (
          <p className="text-xs text-muted-foreground">{t("vehStatusViaMenu")}</p>
        ) : (
          <div>
            <Label htmlFor="status">{t("status")}</Label>
            <Select id="status" name="status" defaultValue="at_base">
              <option value="active">{t("active")}</option>
              <option value="at_base">{t("atBase")}</option>
              <option value="in_maintenance">{t("inMaintenance")}</option>
              <option value="out_of_service">{t("outOfService")}</option>
              <option value="reserved">{t("reserved")}</option>
            </Select>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="current_odometer">{t("odometer")}</Label>
            <Input id="current_odometer" name="current_odometer" type="number" min={0} max={MAX_ODOMETER} defaultValue={vehicle?.current_odometer ?? 0} />
          </div>
          <div>
            <Label htmlFor="last_service_odometer">{t("lastServiceKm")}</Label>
            <Input id="last_service_odometer" name="last_service_odometer" type="number" min={0} defaultValue={vehicle?.last_service_odometer ?? 0} />
          </div>
        </div>
        <div>
          <Label htmlFor="service_interval_km">{t("serviceInterval")}</Label>
          <Input id="service_interval_km" name="service_interval_km" type="number" min={1} defaultValue={vehicle?.service_interval_km ?? 15000} />
        </div>
        <div>
          {/* Единица берётся по типу топлива, а не зашита литрами: у электро
              расход меряется в кВт·ч, и подпись «л/100км» заставляла вписывать
              литры в электромашину — дальше это число разошлось бы с топливными
              картами, где единица уже считается по типу. Подпись меняется сразу
              при переключении типа, до сохранения. */}
          <Label htmlFor="avg_fuel_consumption">
            {t("avgConsumption")} ({t(fuelUnitKeys(fuel).per100)})
          </Label>
          <Input id="avg_fuel_consumption" name="avg_fuel_consumption" type="number" min={0} step="0.1" defaultValue={vehicle?.avg_fuel_consumption ?? ""} />
        </div>
        {/* Объём бака: по нему KEPgeo считает литры у машин, которые отдают по шине
            только проценты (Sprinter, Transit, Citan). Вводится один раз — здесь;
            в KEPgeo приезжает сам. У электро «бак» — батарея, поля ниже. */}
        {fuel !== "electric" && (
          <div>
            <Label htmlFor="tank_liters">{t("tankLiters")}</Label>
            {/* Без min/max/step: границы проверяет handleSubmit и сервер — и только
                когда число меняют. Атрибуты браузер проверял бы сам, до нашего
                кода: машина с импортным значением вне границ не дала бы сохранить
                НИКАКУЮ правку, а отказ был бы пузырём на языке браузера. */}
            <Input
              id="tank_liters"
              name="tank_liters"
              type="number"
              inputMode="numeric"
              step="any"
              placeholder={`${TANK_MIN_LITERS}–${tankMax(vehicleClass)}`}
              defaultValue={vehicle?.tank_liters ?? ""}
            />
            <p className="mt-1 text-xs text-muted-foreground">{t("tankLitersHint")}</p>
          </div>
        )}
        {/* Ёмкость и норма по продукту (157): у электро свой бак — батарея, у
            дизеля рядом с топливом идёт ещё норма AdBlue. Бак AdBlue из формы
            убран 12.10: колонка и её значения живут дальше (импорт, аудит). */}
        {fuel === "electric" && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="battery_kwh">{t("batteryKwh")}</Label>
              <Input id="battery_kwh" name="battery_kwh" type="number" min={0} step="0.1" defaultValue={vehicle?.battery_kwh ?? ""} />
            </div>
            <div>
              <Label htmlFor="avg_kwh_consumption">{t("avgKwhConsumption")}</Label>
              <Input id="avg_kwh_consumption" name="avg_kwh_consumption" type="number" min={0} step="0.1" defaultValue={vehicle?.avg_kwh_consumption ?? ""} />
            </div>
          </div>
        )}
        {fuel === "diesel" && (
          <div>
            <Label htmlFor="avg_adblue_consumption">{t("avgAdblueConsumption")}</Label>
            <Input id="avg_adblue_consumption" name="avg_adblue_consumption" type="number" min={0} step="0.1" defaultValue={vehicle?.avg_adblue_consumption ?? ""} />
          </div>
        )}
        <div>
          <Label htmlFor="assigned_employee_id">{t("driver")}</Label>
          {vehicle ? (
            // Смена водителя на существующей машине — только через передачу
            // (осмотр повреждений + подписи + одометр), не прямой правкой поля.
            <div className="flex items-center gap-2">
              <p className="flex min-h-11 flex-1 items-center rounded-xl border border-border bg-muted px-3 text-sm text-muted-foreground">
                {employees.find((e) => e.id === vehicle.assigned_employee_id)?.full_name ?? t("noDriver")}
              </p>
              <Link prefetch="auto"
                href={`/fleet/replace?vehicle=${vehicle.id}`}
                className="flex min-h-11 items-center rounded-xl border border-border px-3 text-sm font-medium"
              >
                <AppIcon name="key" className="inline size-4 -translate-y-px" /> {t("handoverButton")}
              </Link>
            </div>
          ) : (
            <>
            {employees.length === 0 && (
              <p className="mb-1 text-sm text-muted-foreground">{t("emptyNoEmployeesHint")}</p>
            )}
            <Select id="assigned_employee_id" name="assigned_employee_id" defaultValue="">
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
            </>
          )}
        </div>
        {/* Тур и индекс у машины НЕ редактируются: водитель — якорь, тур (и его
            индекс) закрепляются за сотрудником и подтягиваются от водителя. */}
        <div className="rounded-2xl border border-border p-4">
          <p className="mb-3 text-sm font-semibold">{t("equipment")}</p>
          <div className="space-y-2">
            <Checkbox name="has_fire_extinguisher" label={t("fireExtinguisher")} defaultChecked={vehicle?.has_fire_extinguisher} />
            <Checkbox name="has_cargo_net" label={t("cargoNet")} defaultChecked={vehicle?.has_cargo_net} />
            <Checkbox name="has_blaue_mappe" label={t("blaueMappe")} defaultChecked={vehicle?.has_blaue_mappe} />
            <Checkbox name="has_warning_triangle" label={t("inspWarningTriangle")} defaultChecked={vehicle?.has_warning_triangle} />
            <Checkbox name="has_first_aid_kit" label={t("inspFirstAidKit")} defaultChecked={vehicle?.has_first_aid_kit} />
            <Checkbox name="has_hand_truck" label={t("inspHandTruck")} defaultChecked={vehicle?.has_hand_truck} />
            <Checkbox name="has_safety_shoes" label={t("inspSafetyShoes")} defaultChecked={vehicle?.has_safety_shoes} />
            <Checkbox name="has_safety_vest" label={t("inspSafetyVest")} defaultChecked={vehicle?.has_safety_vest} />
          </div>
        </div>
      </div>
      {error &&
        // Портал в body: в режиме редактирования форма стоит в карточке, а её
        // content-visibility (тема «стекло») делает карточку containing block
        // для fixed — модалка иначе сжималась в неё же.
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
            {...errorBackdrop}
          >
            <div
              className="w-full max-w-sm rounded-2xl bg-card p-5 shadow-xl"
            >
              <p className="text-base font-semibold text-danger">
                <AppIcon name="warn" className="inline size-4 -translate-y-px" /> {t("saveFailed")}
              </p>
              <p className="mt-2 break-words text-sm text-foreground">{error}</p>
              {errorHref && (
                <Link href={errorHref} className="mt-2 inline-block text-sm font-medium text-accent underline">
                  {t("odoOpenJournal")}
                </Link>
              )}
              <button
                type="button"
                onClick={() => setError(null)}
                className="mt-4 w-full rounded-full bg-accent px-3 py-2.5 text-sm font-medium text-accent-foreground"
              >
                OK
              </button>
            </div>
          </div>,
          document.body,
        )}
      <Button type="submit" loading={pending} className="w-full">
        {t("save")}
      </Button>
    </form>
  );
}
