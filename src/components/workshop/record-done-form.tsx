// Уже сделанная работа (спек 3.5; с 17.10 — режим «Работа уже сделана» формы «Добавить ремонт»,
// см. repair-add-form.tsx): запись сразу «Завершён», статус машины не трогается, дата и пробег
// могут быть в прошлом. Одна форма: машина, дата, пробег, суть, причина (обязательна, 264),
// запчасти (со склада и разовые), сервис, гарантия, список с галочками.
"use client";

import { useState, type ReactNode } from "react";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { useOrgToday } from "@/lib/hooks/use-org-today";
import { beforeVehicleFloor, liveOrgToday } from "@/lib/workshop/work-date";
import { errorCode } from "@/lib/i18n/action-errors";
import { recordDoneWork, type RecordDonePartInput } from "@/lib/actions/repairs";
import { TrackerOdometerNote } from "@/components/fleet/tracker-odometer-note";
import { filledFlag, initialOdometerValue } from "@/lib/telematics/tracker-note";
import { Spinner } from "@/components/ui/spinner";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { WS_UNIT_KEY } from "@/lib/workshop/labels";
import {
  formatQty,
  goesNegative,
  partCandidates,
  planState,
  qtyStep,
  qtyValid,
  toResetRows,
  type StockPartOption,
} from "@/lib/workshop/repair-ui";
import { resetChoices } from "@/lib/workshop/reset-plan";
import type { VehicleLite } from "@/lib/workshop/service-plan";
import { REPAIR_CAUSE_KEY, REPAIR_CAUSES } from "@/lib/workshop/repair-cause";
import { WORKSHOP_ITEM_UNITS, type RepairCause, type ServicePlanItem, type VehicleServicePoint, type WorkshopItemUnit } from "@/types/database";
import { DoneFields, ResetChecklist, fieldCls, labelCls, type DoneFieldsValue } from "./repair-done-fields";
import { NoVehicles, VehiclePicker, initialVehicle, odometerHint, type RepairFormVehicle } from "./repair-new-form";

type StockRow = { key: number; itemId: string; quantity: string };
type OneOffRow = {
  key: number;
  name: string;
  quantity: string;
  unit: WorkshopItemUnit;
  unitPrice: string;
  supplier: string;
};

export function RecordDoneForm({
  vehicleId,
  initialVehicleId,
  onVehicleChange,
  modeToggle,
  vehicles,
  planItems,
  points,
  stock,
  orgToday: serverToday,
  timezone,
  onDone,
  onCancel,
}: {
  /** Часовой пояс компании — для времени показания трекера. */
  timezone?: string | null;
  /** Машина задана заранее (адрес, карточка машины) — выбор заблокирован. */
  vehicleId?: string;
  /** Машина, уже выбранная в соседнем режиме формы (`RepairAddForm`), — выбор открыт. */
  initialVehicleId?: string;
  /** Сообщает выбор машины наружу: при переключении режима он не теряется. */
  onVehicleChange?: (id: string) => void;
  /** Галочка «Работа уже сделана» под заголовком: с ней заголовок — «Добавить ремонт», пояснение — под галочкой. */
  modeToggle?: ReactNode;
  vehicles: RepairFormVehicle[];
  /** Регламент фирмы и точки отсчёта машин — для списка с галочками. */
  planItems: ServicePlanItem[];
  points: VehicleServicePoint[];
  /** Позиции склада для запчастей. */
  stock: StockPartOption[];
  /** Сегодня в часовом поясе ФИРМЫ (с сервера): дата работы по умолчанию и верхняя граница. */
  orgToday: string;
  /** Запись создана: `id` ремонта. */
  onDone: (repairId: string) => void;
  onCancel?: () => void;
}) {
  const { t, tf, tError, locale } = useI18n();
  // «Сегодня» фирмы живое: форма, открытая через полночь, не держит вчерашний день.
  const orgToday = useOrgToday(serverToday, timezone);
  const [pending, start] = useGuardedSubmit();
  const initial = initialVehicle(vehicles, vehicleId, initialVehicleId);
  const [selected, setSelected] = useState(initial?.vehicleId ?? "");
  const [odometerEdit, setOdometerEdit] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  // Причина обязательна и без подстановки (264), как у нового ремонта.
  const [cause, setCause] = useState<RepairCause | "">("");
  const [fields, setFields] = useState<DoneFieldsValue>(() => ({
    occurredOn: orgToday,
    isExternal: false,
    serviceName: "",
    invoiceNumber: "",
    underWarranty: false,
    workWarrantyUntil: "",
  }));
  const [counter, setCounter] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [stockRows, setStockRows] = useState<StockRow[]>([]);
  const [oneOffRows, setOneOffRows] = useState<OneOffRow[]>([]);
  const [seq, setSeq] = useState(1);
  const [error, setError] = useState<string | null>(null);
  // Ошибка строки запчасти: показывается под самой строкой (ключ s<key> / o<key>).
  const [rowErr, setRowErr] = useState<Record<string, string>>({});

  const vehicle = vehicles.find((v) => v.vehicleId === selected);
  // Подстановка с трекера — только когда работа сегодняшняя; дату сменили на прошлую —
  // число возвращается к текущему пробегу, если его не правили руками.
  const odometer =
    odometerEdit ??
    (vehicle
      ? initialOdometerValue(vehicle.prefill, odometerHint(vehicle.currentOdometer), fields.occurredOn, orgToday)
      : "");
  const lite: VehicleLite | null = vehicle
    ? { id: vehicle.vehicleId, make: vehicle.make, model: vehicle.model, year: vehicle.year, current_odometer: vehicle.currentOdometer }
    : null;
  const choices = lite ? toResetRows(resetChoices(planItems, points, lite, orgToday)) : [];
  const listState = planState(planItems, lite, choices.length);

  const pickVehicle = (id: string) => {
    setSelected(id);
    onVehicleChange?.(id);
    setPicked(new Set());
    setStockRows([]);
    setOdometerEdit(null);
  };

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Один товар в нескольких строках: минус считаем по сумме.
  const wanted = new Map<string, number>();
  for (const r of stockRows) wanted.set(r.itemId, (wanted.get(r.itemId) ?? 0) + (Number(r.quantity) || 0));
  const itemById = new Map(stock.map((i) => [i.id, i]));
  const { fitting } = partCandidates(stock, lite, "");
  const otherOptions = stock.filter((i) => !fitting.some((f) => f.id === i.id));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const km = Number(odometer);
    if (!vehicle) {
      setError(t("repairPickVehicle"));
      return;
    }
    if (!description.trim() || !fields.occurredOn || odometer === "" || !Number.isFinite(km) || km < 0) {
      setError(tError("errFieldMissing"));
      return;
    }
    // Пересчёт в момент отправки: часы могли перейти полночь после последнего тика.
    const nowToday = liveOrgToday(orgToday, timezone);
    if (fields.occurredOn > nowToday) {
      setError(tf("repairDateFuture", { date: nowToday }));
      return;
    }
    // Нижняя граница — год выпуска машины (опечатка в годе); сервер проверяет то же.
    if (vehicle && beforeVehicleFloor(fields.occurredOn, vehicle.year)) {
      setError(tf("repairDateBeforeVehicle", { n: String(vehicle.year) }));
      return;
    }
    if (!cause) {
      setError(t("repairPickCause"));
      return;
    }
    const parts: RecordDonePartInput[] = [];
    const errs: Record<string, string> = {};
    for (const r of stockRows) {
      const item = itemById.get(r.itemId);
      // Совсем пустая строка (ни позиции, ни количества) — игнорируем.
      if (!r.itemId && r.quantity.trim() === "") continue;
      if (!item) {
        errs[`s${r.key}`] = t("repairRowNeedItem");
        continue;
      }
      const q = Number(r.quantity);
      if (!(q > 0)) errs[`s${r.key}`] = t("wsErrQuantity");
      else if (!qtyValid(item.unit, q)) errs[`s${r.key}`] = t("repairQtyWhole");
      else parts.push({ source: "stock", itemId: r.itemId, quantity: q });
    }
    for (const r of oneOffRows) {
      if (!r.name.trim() && r.quantity.trim() === "" && r.unitPrice.trim() === "" && !r.supplier.trim()) continue;
      if (!r.name.trim()) {
        errs[`o${r.key}`] = t("repairRowNeedName");
        continue;
      }
      const q = Number(r.quantity);
      if (!(q > 0)) errs[`o${r.key}`] = t("wsErrQuantity");
      else if (!qtyValid(r.unit, q)) errs[`o${r.key}`] = t("repairQtyWhole");
      else {
        parts.push({
          source: "one_off",
          name: r.name.trim(),
          quantity: q,
          unit: r.unit,
          unitPrice: r.unitPrice === "" ? null : Number(r.unitPrice),
          supplier: r.supplier.trim(),
        });
      }
    }
    setRowErr(errs);
    if (Object.keys(errs).length > 0) {
      setError(Object.values(errs)[0]);
      return;
    }
    setError(null);
    start(async () => {
      try {
        const { id } = await recordDoneWork({
          vehicleId: vehicle.vehicleId,
          occurredOn: fields.occurredOn,
          odometer: Math.round(km),
          description: description.trim(),
          cause,
          trackerToken: vehicle.prefill?.token,
          // Дата не сегодня — подстановки не было, а совпавшее число случайно.
          trackerFilled: fields.occurredOn === orgToday && filledFlag(vehicle.prefill, odometer),
          isExternal: fields.isExternal,
          serviceName: fields.isExternal ? fields.serviceName.trim() : "",
          invoiceNumber: fields.isExternal ? fields.invoiceNumber.trim() : "",
          underWarranty: fields.underWarranty,
          workWarrantyUntil: fields.workWarrantyUntil || null,
          resetCounter: counter,
          resetItemIds: [...picked],
          parts,
        });
        onDone(id);
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  const unitLabel = (i: StockPartOption) => t(WS_UNIT_KEY[i.unit]);
  const num = (n: number) => formatQty(n, locale);
  const stockOption = (i: StockPartOption, fits: boolean): ComboboxOption => ({
    value: i.id,
    label: `${i.name} · ${num(i.balance)} ${unitLabel(i)}`,
    searchText: `${i.name} ${i.partNumber}`.toLowerCase(),
    // Подсказка «подходят этой машине» — только когда есть и другие: иначе она шум.
    hint: fits && otherOptions.length > 0 && lite ? t("repairStockFitting") : undefined,
  });
  const stockOptions: ComboboxOption[] = [...fitting.map((i) => stockOption(i, true)), ...otherOptions.map((i) => stockOption(i, false))];

  if (vehicles.length === 0) return <NoVehicles onCancel={onCancel} />;

  return (
    <form onSubmit={submit} noValidate className="space-y-4 rounded-2xl bg-card p-4 shadow-sm">
      {modeToggle ? (
        <>
          <h2 className="text-base font-semibold">{t("repairAdd")}</h2>
          {modeToggle}
        </>
      ) : (
        <div>
          <h2 className="text-base font-semibold">{t("repairRecordDone")}</h2>
          <p className="text-xs text-muted-foreground">{t("repairRecordedHint")}</p>
        </div>
      )}
      <VehiclePicker
        vehicles={vehicles}
        value={selected}
        onChange={pickVehicle}
        locked={Boolean(vehicleId) && vehicles.some((v) => v.vehicleId === vehicleId)}
      />
      <label className={labelCls}>
        {t("repairDescription")}
        <input value={description} onChange={(e) => setDescription(e.target.value)} className={fieldCls} required maxLength={2000} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={labelCls}>
          {t("odometer")} (km)
          <input
            type="number"
            min="0"
            step="1"
            inputMode="numeric"
            value={odometer}
            onChange={(e) => setOdometerEdit(e.target.value)}
            className={fieldCls}
            required
          />
        </label>
        <label className={labelCls}>
          {t("repairCause")}
          <select
            value={cause}
            onChange={(e) => setCause(e.target.value as RepairCause | "")}
            className={fieldCls}
            required
          >
            <option value="" disabled>
              {t("repairCausePick")}
            </option>
            {REPAIR_CAUSES.map((c) => (
              <option key={c} value={c}>
                {t(REPAIR_CAUSE_KEY[c])}
              </option>
            ))}
          </select>
        </label>
      </div>
      {vehicle && (
        <TrackerOdometerNote
          prefill={vehicle.prefill}
          value={odometer}
          currentOdometer={vehicle.currentOdometer}
          eventDate={fields.occurredOn}
          today={orgToday}
          timezone={timezone}
        />
      )}
      <DoneFields value={fields} onChange={setFields} maxDate={orgToday} />

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("repairParts")}</legend>
        {stockRows.map((r) => {
          const item = itemById.get(r.itemId);
          const need = item ? (wanted.get(item.id) ?? 0) : 0;
          return (
            <div key={r.key} className="space-y-1 rounded-xl border border-border bg-background p-3">
              <div className="grid grid-cols-[1fr_6rem_auto] items-end gap-2">
                <div className={labelCls}>
                  <span>{t("repairPartAddStock")}</span>
                  {/* Поиск по любой части названия или артикула (владелец 01.11): нативный
                      <select> на iPhone листать по 300 позициям нельзя. Сначала «подходят
                      этой машине», затем остальные — порядок тот же, что был у групп. */}
                  <div className="text-foreground">
                    <Combobox
                      options={stockOptions}
                      value={r.itemId}
                      onChange={(id) => setStockRows((rows) => rows.map((x) => (x.key === r.key ? { ...x, itemId: id } : x)))}
                      placeholder={t("repairStockSearch")}
                    />
                  </div>
                </div>
                <label className={labelCls}>
                  {t("wsMoveQuantity")}
                  <input
                    type="number"
                    min="0"
                    step={item ? qtyStep(item.unit) : "1"}
                    inputMode="decimal"
                    value={r.quantity}
                    onChange={(e) =>
                      setStockRows((rows) => rows.map((x) => (x.key === r.key ? { ...x, quantity: e.target.value } : x)))
                    }
                    className={fieldCls}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setStockRows((rows) => rows.filter((x) => x.key !== r.key))}
                  className="min-h-11 rounded-xl border border-border px-3 text-sm text-danger"
                >
                  {t("repairPartRemove")}
                </button>
              </div>
              {rowErr[`s${r.key}`] && (
                <p role="alert" className="text-sm text-danger">
                  {rowErr[`s${r.key}`]}
                </p>
              )}
              {item && goesNegative(item.balance, need) && (
                <p role="alert" className="text-sm text-warning">
                  {tf("repairStockNegative", { have: num(item.balance), need: num(need), unit: unitLabel(item) })}
                </p>
              )}
            </div>
          );
        })}
        {oneOffRows.map((r) => {
          const upd = (patch: Partial<OneOffRow>) =>
            setOneOffRows((rows) => rows.map((x) => (x.key === r.key ? { ...x, ...patch } : x)));
          return (
            <div key={r.key} className="space-y-2 rounded-xl border border-border bg-background p-3">
              <label className={labelCls}>
                {t("partName")}
                <input value={r.name} onChange={(e) => upd({ name: e.target.value })} className={fieldCls} maxLength={200} />
              </label>
              <div className="grid grid-cols-3 gap-2">
                <label className={labelCls}>
                  {t("wsMoveQuantity")}
                  <input
                    type="number"
                    min="0"
                    step={qtyStep(r.unit)}
                    inputMode="decimal"
                    value={r.quantity}
                    onChange={(e) => upd({ quantity: e.target.value })}
                    className={fieldCls}
                  />
                </label>
                <label className={labelCls}>
                  {t("wsUnit")}
                  <select value={r.unit} onChange={(e) => upd({ unit: e.target.value as WorkshopItemUnit })} className={fieldCls}>
                    {WORKSHOP_ITEM_UNITS.map((u) => (
                      <option key={u} value={u}>
                        {t(WS_UNIT_KEY[u])}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={labelCls}>
                  {t("wsUnitPrice")}
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={r.unitPrice}
                    onChange={(e) => upd({ unitPrice: e.target.value })}
                    className={fieldCls}
                  />
                </label>
              </div>
              <label className={labelCls}>
                {t("partSupplier")}
                <input value={r.supplier} onChange={(e) => upd({ supplier: e.target.value })} className={fieldCls} maxLength={200} />
              </label>
              {rowErr[`o${r.key}`] && (
                <p role="alert" className="text-sm text-danger">
                  {rowErr[`o${r.key}`]}
                </p>
              )}
              <button
                type="button"
                onClick={() => setOneOffRows((rows) => rows.filter((x) => x.key !== r.key))}
                className="min-h-11 rounded-xl border border-border px-3 text-sm text-danger"
              >
                {t("repairPartRemove")}
              </button>
            </div>
          );
        })}
        {stock.length === 0 && stockRows.length === 0 && (
          <p className="text-xs text-muted-foreground">{t("repairStockEmpty")}</p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            disabled={stock.length === 0}
            onClick={() => {
              setStockRows((rows) => [...rows, { key: seq, itemId: "", quantity: "" }]);
              setSeq(seq + 1);
            }}
            className="min-h-11 flex-1 rounded-xl border border-border bg-background px-3 text-sm font-medium disabled:opacity-50"
          >
            {t("repairPartAddStock")}
          </button>
          <button
            type="button"
            onClick={() => {
              setOneOffRows((rows) => [...rows, { key: seq, name: "", quantity: "", unit: "pcs", unitPrice: "", supplier: "" }]);
              setSeq(seq + 1);
            }}
            className="min-h-11 flex-1 rounded-xl border border-border bg-background px-3 text-sm font-medium"
          >
            {t("repairPartAddOneOff")}
          </button>
        </div>
        <p className="text-xs text-muted-foreground">{t("repairPartsMistake")}</p>
      </fieldset>

      <ResetChecklist
        choices={choices}
        state={listState}
        counter={counter}
        onCounter={setCounter}
        selected={picked}
        onToggle={toggle}
      />

      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex gap-2">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            disabled={pending}
            className="min-h-12 flex-1 rounded-xl border border-border bg-background px-3 text-sm font-medium disabled:opacity-50"
          >
            {t("cancel")}
          </button>
        )}
        <button
          type="submit"
          disabled={pending}
          aria-busy={pending || undefined}
          className="inline-flex min-h-12 flex-[2] items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-semibold text-accent-foreground transition-transform duration-100 active:scale-[0.98] disabled:opacity-50"
        >
          {pending && <Spinner />}
          {t("repairRecordedSubmit")}
        </button>
      </div>
    </form>
  );
}
