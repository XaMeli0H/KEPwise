// Форма позиции склада (создание/правка). Совместимость — галочки по моделям парка
// фирмы с необязательными годами выпуска; пусто = универсальная позиция (подходит
// всем). Ключи марки/модели (`planKey`) сервер считает сам при сохранении.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { addStockItem, updateStockItem } from "@/lib/actions/workshop";
import { WS_CATEGORY_KEY, WS_UNIT_KEY } from "@/lib/workshop/labels";
import { planKey } from "@/lib/workshop/service-plan";
import {
  buildCompatibleModels,
  COMPAT_YEAR_MAX,
  COMPAT_YEAR_MIN,
  type CompatSelection,
} from "@/lib/workshop/logic";
import { Spinner } from "@/components/ui/spinner";
import {
  WORKSHOP_ITEM_CATEGORIES,
  WORKSHOP_ITEM_UNITS,
  type CompatibleModel,
  type WorkshopItem,
  type WorkshopItemCategory,
  type WorkshopItemUnit,
} from "@/types/database";

// Ключ галочки — по planKey, как у регламента: «Sprinter» и «SPRINTER» одна модель.
const modelKey = (m: Pick<CompatibleModel, "make" | "model">) => `${planKey(m.make)}|${planKey(m.model)}`;

const yearText = (n: number | undefined) => (n == null ? "" : String(n));

function selectionOf(item?: WorkshopItem): CompatSelection {
  return new Map(
    (item?.compatible_models ?? []).map((m) => [modelKey(m), { from: yearText(m.year_from), to: yearText(m.year_to) }]),
  );
}

export function StockItemForm({
  models,
  item,
  onDone,
  returnTo,
}: {
  models: CompatibleModel[];
  item?: WorkshopItem;
  onDone?: () => void;
  /** Куда уйти после записи — когда форма открыта отдельным экраном. */
  returnTo?: string;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [name, setName] = useState(item?.name ?? "");
  const [category, setCategory] = useState<WorkshopItemCategory>(item?.category ?? "consumables");
  const [unit, setUnit] = useState<WorkshopItemUnit>(item?.unit ?? "pcs");
  const [partNumber, setPartNumber] = useState(item?.part_number ?? "");
  const [minQuantity, setMinQuantity] = useState(item ? String(item.min_quantity) : "0");
  const [selected, setSelected] = useState<CompatSelection>(() => selectionOf(item));
  const [note, setNote] = useState(item?.note ?? "");
  const [error, setError] = useState<string | null>(null);

  // Модели парка + уже выбранные у позиции (модель могла уйти из парка — выбор не теряем).
  const options = (() => {
    const byKey = new Map<string, CompatibleModel>();
    for (const m of [...models, ...(item?.compatible_models ?? [])]) {
      if (!byKey.has(modelKey(m))) byKey.set(modelKey(m), m);
    }
    return [...byKey.values()];
  })();

  const toggle = (m: CompatibleModel) => {
    const key = modelKey(m);
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(key)) next.delete(key);
      else next.set(key, { from: "", to: "" });
      return next;
    });
  };

  const setYears = (m: CompatibleModel, part: "from" | "to", value: string) => {
    const key = modelKey(m);
    setSelected((prev) => {
      const cur = prev.get(key);
      if (!cur) return prev;
      return new Map(prev).set(key, { ...cur, [part]: value });
    });
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setError(null);
    const compat = buildCompatibleModels(options, selected, modelKey);
    if (!compat.ok) {
      setError(t("wsErrYearRange"));
      return;
    }
    const input = {
      name,
      category,
      unit,
      partNumber,
      minQuantity: Number(minQuantity) || 0,
      compatibleModels: compat.models,
      note,
    };
    start(async () => {
      try {
        const r = item ? await updateStockItem(item.id, input) : await addStockItem(input);
        if (!r.ok) {
          setError(tError(r.error));
          return;
        }
        if (returnTo) {
          router.push(returnTo);
          return;
        }
        router.refresh();
        onDone?.();
        if (!item) {
          setName("");
          setPartNumber("");
          setMinQuantity("0");
          setSelected(new Map());
          setNote("");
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
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("wsCategory")}
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as WorkshopItemCategory)}
            className={field}
          >
            {WORKSHOP_ITEM_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(WS_CATEGORY_KEY[c])}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("wsUnit")}
          <select
            value={unit}
            onChange={(e) => setUnit(e.target.value as WorkshopItemUnit)}
            className={field}
          >
            {WORKSHOP_ITEM_UNITS.map((u) => (
              <option key={u} value={u}>
                {t(WS_UNIT_KEY[u])}
              </option>
            ))}
          </select>
          {/* У позиции с историей цены и остаток записаны в прежней единице: после смены
              закупки сравнивали бы цену за литр с ценой за штуку. Предупреждаем, не запрещаем. */}
          {item && unit !== item.unit && <span className="block text-xs text-warning">{t("wsUnitChangeWarn")}</span>}
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("partNumber")}
          <input value={partNumber} onChange={(e) => setPartNumber(e.target.value)} className={field} />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          {t("wsMinQuantity")}
          <input
            type="number"
            min="0"
            step="0.5"
            inputMode="decimal"
            value={minQuantity}
            onChange={(e) => setMinQuantity(e.target.value)}
            className={field}
          />
        </label>
      </div>
      <fieldset className="space-y-1">
        <legend className="text-xs text-muted-foreground">
          {t("wsCompatibleModels")}{" "}
          <span className="text-muted-foreground/70">({selected.size === 0 ? t("wsAllModels") : selected.size})</span>
        </legend>
        {options.length === 0 && <p className="text-sm text-muted-foreground">{t("wsNoModelsHint")}</p>}
        <div className="flex flex-wrap gap-1.5">
          {options.map((m) => {
            const active = selected.has(modelKey(m));
            return (
              <button
                key={modelKey(m)}
                type="button"
                onClick={() => toggle(m)}
                aria-pressed={active}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? "border-accent bg-accent text-accent-foreground"
                    : "border-border bg-card text-muted-foreground"
                }`}
              >
                {m.make} {m.model}
              </button>
            );
          })}
        </div>
        {options
          .filter((m) => selected.has(modelKey(m)))
          .map((m) => {
            const years = selected.get(modelKey(m))!;
            const yearField =
              "min-h-10 w-full rounded-xl border border-border bg-card px-3 text-sm";
            return (
              <div key={modelKey(m)} className="grid grid-cols-[1fr_5.5rem_5.5rem] items-end gap-2 pt-1">
                <span className="truncate pb-2.5 text-xs font-medium">
                  {m.make} {m.model}
                </span>
                <label className="space-y-0.5 text-[11px] text-muted-foreground">
                  {t("wsYearFrom")}
                  <input
                    type="number"
                    inputMode="numeric"
                    min={COMPAT_YEAR_MIN}
                    max={COMPAT_YEAR_MAX}
                    step="1"
                    value={years.from}
                    onChange={(e) => setYears(m, "from", e.target.value)}
                    className={yearField}
                  />
                </label>
                <label className="space-y-0.5 text-[11px] text-muted-foreground">
                  {t("wsYearTo")}
                  <input
                    type="number"
                    inputMode="numeric"
                    min={COMPAT_YEAR_MIN}
                    max={COMPAT_YEAR_MAX}
                    step="1"
                    value={years.to}
                    onChange={(e) => setYears(m, "to", e.target.value)}
                    className={yearField}
                  />
                </label>
              </div>
            );
          })}
      </fieldset>
      <label className="block space-y-1 text-xs text-muted-foreground">
        {t("note")}
        <input value={note} onChange={(e) => setNote(e.target.value)} className={field} />
      </label>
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
