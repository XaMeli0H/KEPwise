// Форма позиции склада (создание/правка). Совместимость — галочки по моделям
// фактического парка орги; пусто = универсальная позиция (подходит всем).
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { addStockItem, updateStockItem } from "@/lib/actions/workshop";
import { WS_CATEGORY_KEY, WS_UNIT_KEY } from "@/lib/workshop/labels";
import { Spinner } from "@/components/ui/spinner";
import {
  WORKSHOP_ITEM_CATEGORIES,
  WORKSHOP_ITEM_UNITS,
  type CompatibleModel,
  type WorkshopItem,
  type WorkshopItemCategory,
  type WorkshopItemUnit,
} from "@/types/database";

const modelKey = (m: CompatibleModel) => `${m.make.toLowerCase()}|${m.model.toLowerCase()}`;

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
  const [selected, setSelected] = useState<Set<string>>(
    new Set((item?.compatible_models ?? []).map(modelKey)),
  );
  const [note, setNote] = useState(item?.note ?? "");
  const [error, setError] = useState<string | null>(null);

  const toggle = (m: CompatibleModel) => {
    const key = modelKey(m);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setError(null);
    const input = {
      name,
      category,
      unit,
      partNumber,
      minQuantity: Number(minQuantity) || 0,
      compatibleModels: models.filter((m) => selected.has(modelKey(m))),
      note,
    };
    start(async () => {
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
        setSelected(new Set());
        setNote("");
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
        {models.length === 0 && <p className="text-sm text-muted-foreground">{t("wsNoModelsHint")}</p>}
        <div className="flex flex-wrap gap-1.5">
          {models.map((m) => {
            const active = selected.has(modelKey(m));
            return (
              <button
                key={modelKey(m)}
                type="button"
                onClick={() => toggle(m)}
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
