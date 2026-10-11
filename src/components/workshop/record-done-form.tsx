// «Записать выполненную работу» (спек 3.5): работа уже сделана — запись сразу «Завершён»,
// статус машины не трогается, дата и пробег могут быть в прошлом. Одна форма: машина, дата,
// пробег, суть, запчасти (со склада и разовые), стоимость, сервис, гарантия, список с галочками.
"use client";

import { useState } from "react";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { formatNumber } from "@/lib/i18n/datetime";
import { localToday } from "@/lib/i18n/local-date";
import { recordDoneWork, type RecordDonePartInput } from "@/lib/actions/repairs";
import { Spinner } from "@/components/ui/spinner";
import { WS_UNIT_KEY } from "@/lib/workshop/labels";
import { goesNegative, partCandidates, planState, toResetRows, type StockPartOption } from "@/lib/workshop/repair-ui";
import { resetChoices } from "@/lib/workshop/reset-plan";
import type { VehicleLite } from "@/lib/workshop/service-plan";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";
import { DoneFields, ResetChecklist, fieldCls, labelCls, type DoneFieldsValue } from "./repair-done-fields";
import { VehiclePicker, type RepairFormVehicle } from "./repair-new-form";

type StockRow = { key: number; itemId: string; quantity: string };
type OneOffRow = { key: number; name: string; quantity: string; unitPrice: string };

export function RecordDoneForm({
  vehicleId,
  vehicles,
  planItems,
  points,
  stock,
  onDone,
  onCancel,
}: {
  /** Машина задана заранее (адрес, карточка машины) — выбор заблокирован. */
  vehicleId?: string;
  vehicles: RepairFormVehicle[];
  /** Регламент фирмы и точки отсчёта машин — для списка с галочками. */
  planItems: ServicePlanItem[];
  points: VehicleServicePoint[];
  /** Позиции склада для запчастей. */
  stock: StockPartOption[];
  /** Запись создана: `id` ремонта. */
  onDone: (repairId: string) => void;
  onCancel?: () => void;
}) {
  const { t, tf, tError, locale } = useI18n();
  const [pending, start] = useGuardedSubmit();
  const initial = vehicles.find((v) => v.vehicleId === vehicleId) ?? (vehicles.length === 1 ? vehicles[0] : undefined);
  const [selected, setSelected] = useState(initial?.vehicleId ?? "");
  const [odometer, setOdometer] = useState(initial ? String(initial.currentOdometer) : "");
  const [description, setDescription] = useState("");
  const [fields, setFields] = useState<DoneFieldsValue>(() => ({
    occurredOn: localToday(),
    laborCost: "",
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

  const vehicle = vehicles.find((v) => v.vehicleId === selected);
  const lite: VehicleLite | null = vehicle
    ? { id: vehicle.vehicleId, make: vehicle.make, model: vehicle.model, year: vehicle.year, current_odometer: vehicle.currentOdometer }
    : null;
  const choices = lite ? toResetRows(resetChoices(planItems, points, lite, localToday())) : [];
  const listState = planState(planItems, lite, choices.length);

  const pickVehicle = (id: string) => {
    setSelected(id);
    setPicked(new Set());
    setStockRows([]);
    const v = vehicles.find((x) => x.vehicleId === id);
    if (v) setOdometer(String(v.currentOdometer));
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
    const parts: RecordDonePartInput[] = [];
    for (const r of stockRows) {
      const q = Number(r.quantity);
      if (!r.itemId) continue;
      if (!(q > 0)) {
        setError(t("wsErrQuantity"));
        return;
      }
      parts.push({ source: "stock", itemId: r.itemId, quantity: q });
    }
    for (const r of oneOffRows) {
      if (!r.name.trim()) continue;
      const q = Number(r.quantity);
      if (!(q > 0)) {
        setError(t("wsErrQuantity"));
        return;
      }
      parts.push({ source: "one_off", name: r.name.trim(), quantity: q, unitPrice: (r.unitPrice === "" ? null : Number(r.unitPrice)) as number });
    }
    setError(null);
    start(async () => {
      try {
        const { id } = await recordDoneWork({
          vehicleId: vehicle.vehicleId,
          occurredOn: fields.occurredOn,
          odometer: Math.round(km),
          description: description.trim(),
          laborCost: Number(fields.laborCost) || 0,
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
  const num = (n: number, i: StockPartOption) => formatNumber(n, locale, i.unit === "liter" ? 1 : 0);

  return (
    <form onSubmit={submit} className="space-y-4 rounded-2xl bg-card p-4 shadow-sm">
      <div>
        <h2 className="text-base font-semibold">{t("repairRecordDone")}</h2>
        <p className="text-xs text-muted-foreground">{t("repairRecordedHint")}</p>
      </div>
      <VehiclePicker
        vehicles={vehicles}
        value={selected}
        onChange={pickVehicle}
        locked={Boolean(vehicleId) && vehicles.some((v) => v.vehicleId === vehicleId)}
      />
      <label className={labelCls}>
        {t("repairDescription")}
        <input value={description} onChange={(e) => setDescription(e.target.value)} className={fieldCls} required maxLength={500} />
      </label>
      <label className={labelCls}>
        {t("odometer")} (km)
        <input
          type="number"
          min="0"
          step="1"
          inputMode="numeric"
          value={odometer}
          onChange={(e) => setOdometer(e.target.value)}
          className={fieldCls}
          required
        />
      </label>
      <DoneFields value={fields} onChange={setFields} maxDate={localToday()} />

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("repairParts")}</legend>
        {stockRows.map((r) => {
          const item = itemById.get(r.itemId);
          const need = item ? (wanted.get(item.id) ?? 0) : 0;
          return (
            <div key={r.key} className="space-y-1 rounded-xl border border-border bg-background p-3">
              <div className="grid grid-cols-[1fr_6rem_auto] items-end gap-2">
                <label className={labelCls}>
                  {t("repairPartAddStock")}
                  <select
                    value={r.itemId}
                    onChange={(e) =>
                      setStockRows((rows) => rows.map((x) => (x.key === r.key ? { ...x, itemId: e.target.value } : x)))
                    }
                    className={fieldCls}
                  >
                    <option value="" disabled>
                      {t("repairStockTitle")}
                    </option>
                    <optgroup label={t("repairStockFitting")}>
                      {fitting.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.name} · {num(i.balance, i)} {unitLabel(i)}
                        </option>
                      ))}
                    </optgroup>
                    {otherOptions.length > 0 && (
                      <optgroup label={t("repairStockOther")}>
                        {otherOptions.map((i) => (
                          <option key={i.id} value={i.id}>
                            {i.name} · {num(i.balance, i)} {unitLabel(i)}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </label>
                <label className={labelCls}>
                  {t("wsMoveQuantity")}
                  <input
                    type="number"
                    min="0"
                    step="0.5"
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
              {item && goesNegative(item.balance, need) && (
                <p role="alert" className="text-sm text-warning">
                  {tf("repairStockNegative", { have: num(item.balance, item), need: num(need, item), unit: unitLabel(item) })}
                </p>
              )}
            </div>
          );
        })}
        {oneOffRows.map((r) => (
          <div key={r.key} className="grid grid-cols-[1fr_5rem_6rem_auto] items-end gap-2 rounded-xl border border-border bg-background p-3">
            <label className={labelCls}>
              {t("partName")}
              <input
                value={r.name}
                onChange={(e) => setOneOffRows((rows) => rows.map((x) => (x.key === r.key ? { ...x, name: e.target.value } : x)))}
                className={fieldCls}
              />
            </label>
            <label className={labelCls}>
              {t("wsMoveQuantity")}
              <input
                type="number"
                min="0"
                step="0.5"
                inputMode="decimal"
                value={r.quantity}
                onChange={(e) => setOneOffRows((rows) => rows.map((x) => (x.key === r.key ? { ...x, quantity: e.target.value } : x)))}
                className={fieldCls}
              />
            </label>
            <label className={labelCls}>
              {t("wsUnitPrice")}
              <input
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={r.unitPrice}
                onChange={(e) => setOneOffRows((rows) => rows.map((x) => (x.key === r.key ? { ...x, unitPrice: e.target.value } : x)))}
                className={fieldCls}
              />
            </label>
            <button
              type="button"
              onClick={() => setOneOffRows((rows) => rows.filter((x) => x.key !== r.key))}
              className="min-h-11 rounded-xl border border-border px-3 text-sm text-danger"
            >
              {t("repairPartRemove")}
            </button>
          </div>
        ))}
        {stock.length === 0 && stockRows.length === 0 && (
          <p className="text-xs text-muted-foreground">{t("repairStockEmpty")}</p>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            disabled={stock.length === 0}
            onClick={() => {
              setStockRows((rows) => [...rows, { key: seq, itemId: "", quantity: "1" }]);
              setSeq(seq + 1);
            }}
            className="min-h-11 flex-1 rounded-xl border border-border bg-background px-3 text-sm font-medium disabled:opacity-50"
          >
            {t("repairPartAddStock")}
          </button>
          <button
            type="button"
            onClick={() => {
              setOneOffRows((rows) => [...rows, { key: seq, name: "", quantity: "1", unitPrice: "" }]);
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
