"use client";

// «Нет в списке — добавить» на экране счёта (спек 6.1, п. 3 и 6.3, п. 2).
// Короткая форма: вид, название, свой номер или пусто, количество и единица у
// вещи по количеству, место = текущее (новое место — прямо здесь).
//
// Вещь сразу встаёт в реестр и строкой обхода в пересчёт. Номер сначала ищется
// по всей фирме: числится в другой локации — «Перенести сюда», если у
// человека там правка и вещь не в пересчёте там, иначе пометка «числится в
// локации X» (решение R5: пометка не хранится, только показывается).
// id вещи создаётся здесь и живёт до успеха: повтор после обрыва связи не
// заводит вторую вещь.
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import {
  addItemDuringCount,
  moveItemHereDuringCount,
  type AddItemDuringCountInput,
  type AddItemDuringCountResult,
} from "@/lib/actions/inventory-counts";
import { INV_UNIT_KEY } from "@/lib/inventory/labels";
import { PlacePicker, type PlaceOption } from "@/components/inventory/place-picker";
import { SheetSubmit, sheetField, sheetLabel } from "@/components/inventory/sheet-parts";
import { ITEM_UNITS, type ItemKind, type ItemUnit } from "@/types/inventory";
import { newClientId, parseQty } from "@/components/inventory/count-ids";

type OtherLocation = Extract<AddItemDuringCountResult, { otherLocation: unknown }>["otherLocation"];

export function CountAddItem({
  countId,
  places,
  placeId: initialPlace,
  onPlaceCreated,
  onDone,
  onSearch,
}: {
  countId: string;
  /** Неархивные места локации. */
  places: PlaceOption[];
  /** Текущая вкладка экрана счёта. */
  placeId: string;
  onPlaceCreated: (p: PlaceOption) => void;
  /** Вещь встала в пересчёт — имя для плашки и место, куда встала. */
  onDone: (name: string, placeId: string) => void;
  /** Номер уже в этом пересчёте — найти его поиском. */
  onSearch: (q: string) => void;
}) {
  const { t, tf, tError } = useI18n();
  const [pending, start] = useGuardedSubmit();
  const [itemId, setItemId] = useState(newClientId);
  const [kind, setKind] = useState<ItemKind | null>(null);
  const [name, setName] = useState("");
  const [number, setNumber] = useState("");
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState<ItemUnit>("pcs");
  const [placeId, setPlaceId] = useState(initialPlace);
  const [error, setError] = useState<string | null>(null);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [other, setOther] = useState<OtherLocation | null>(null);

  const input = (): AddItemDuringCountInput | null => {
    if (!kind) {
      setError(t("invPickKindFirst"));
      return null;
    }
    if (!name.trim()) {
      setError(t("invErrNameRequired"));
      return null;
    }
    if (!placeId) {
      setError(t("invPickPlaceFirst"));
      return null;
    }
    let n = 1;
    if (kind === "stock") {
      const parsed = parseQty(qty);
      if (parsed === null) {
        setError(t("invErrStockQuantityRequired"));
        return null;
      }
      // Добавляют найденное: 0 база не примет (added_line_zero) — скажем сразу.
      if (parsed <= 0) {
        setError(t("invErrFoundQtyPositive"));
        return null;
      }
      n = parsed;
    }
    return {
      countId,
      itemId,
      kind,
      name: name.trim(),
      number: number.trim(),
      qty: n,
      unit: kind === "stock" ? unit : "pcs",
      placeId,
    };
  };

  const finish = (res: AddItemDuringCountResult, value: AddItemDuringCountInput) => {
    if ("otherLocation" in res) {
      setOther(res.otherLocation);
      return;
    }
    setItemId(newClientId());
    onDone(value.name, value.placeId);
  };

  const fail = (e: unknown) => {
    const code = errorCode(e);
    setErrorKey(code);
    setError(tError(code));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setErrorKey(null);
    setOther(null);
    const value = input();
    if (!value) return;
    start(async () => {
      try {
        finish(await addItemDuringCount(value), value);
      } catch (err) {
        fail(err);
      }
    });
  };

  const moveHere = () => {
    const value = input();
    if (!value || !other) return;
    setError(null);
    start(async () => {
      try {
        const res = await moveItemHereDuringCount({ ...value, existingItemId: other.itemId });
        if ("otherLocation" in res) {
          setOther(res.otherLocation);
          return;
        }
        setOther(null);
        setItemId(newClientId());
        onDone(value.name, value.placeId);
      } catch (err) {
        fail(err);
      }
    });
  };

  const kindCard = (k: ItemKind) => (
    <button
      key={k}
      type="button"
      aria-pressed={kind === k}
      onClick={() => setKind(k)}
      className={`min-h-14 rounded-xl border px-3 py-2 text-left text-sm transition-colors ${
        kind === k ? "border-accent bg-accent/10 font-semibold" : "border-border"
      }`}
    >
      {t(k === "piece" ? "invKindPiece" : "invKindStock")}
    </button>
  );

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid grid-cols-2 gap-2">{(["piece", "stock"] as const).map(kindCard)}</div>

      <label className={sheetLabel}>
        {t("invName")}
        <input
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setOther(null);
          }}
          maxLength={120}
          className={sheetField}
        />
      </label>

      <label className={sheetLabel}>
        {t("invNumber")}
        <input
          value={number}
          onChange={(e) => {
            // Другой номер — новая попытка: ответ «числится в другой локации» к нему не относится.
            setNumber(e.target.value);
            setOther(null);
          }}
          maxLength={40}
          placeholder={t("invNumberPlaceholder")}
          className={`${sheetField} font-mono`}
          autoCapitalize="characters"
        />
      </label>

      {kind === "stock" && (
        <div className="grid grid-cols-2 gap-2">
          <label className={sheetLabel}>
            {t("invCountQtyFound")}
            <input
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              inputMode="decimal"
              className={`${sheetField} tabular-nums`}
            />
          </label>
          <label className={sheetLabel}>
            {t("invUnit")}
            <select value={unit} onChange={(e) => setUnit(e.target.value as ItemUnit)} className={sheetField}>
              {ITEM_UNITS.map((u) => (
                <option key={u} value={u}>
                  {t(INV_UNIT_KEY[u])}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      <div className={sheetLabel}>
        <span>{t("invPlace")}</span>
        <PlacePicker
          id="inv-count-add-place"
          places={places}
          value={placeId}
          onChange={setPlaceId}
          onCreated={onPlaceCreated}
        />
      </div>

      {other && (
        <div className="space-y-2 rounded-xl bg-warning/10 p-3 text-sm" role="status">
          <p>
            {other.locationLabel === null
              ? t("invCountOtherLocUnknown")
              : tf(other.canMove ? "invCountOtherLocCanMove" : "invCountOtherLocNote", {
                  label: other.locationLabel,
                })}
          </p>
          {other.canMove && (
            <button
              type="button"
              onClick={moveHere}
              disabled={pending}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-accent px-3 text-sm font-semibold text-accent-foreground disabled:opacity-50"
            >
              {t("invCountOtherLocMove")}
            </button>
          )}
        </div>
      )}

      {error && (
        <div role="alert" className="space-y-2">
          <p className="text-sm text-danger">{error}</p>
          {errorKey === "invErrNumberTakenHere" && number.trim() && (
            <button
              type="button"
              onClick={() => onSearch(number.trim())}
              className="min-h-10 rounded-lg border border-border px-3 text-sm"
            >
              {t("search")}
            </button>
          )}
        </div>
      )}

      {!other && <SheetSubmit pending={pending} label={t("invAddItem")} />}
    </form>
  );
}
