// Форма вещи «Инвентаря» (спек 6.1, 8): вид — первым, потом название, номер,
// место; остальное по желанию и свёрнуто. Одна форма на создание и правку.
//
// Правка не трогает:
//   • вид — после создания не меняется (invErrKindImmutable);
//   • количество — только «Приход / Расход / Поправить» на карточке: журнал и
//     Inventursperre (updateItem откажет на другом числе);
//   • место — кнопкой «Переместить» (событие `moved` с деловой датой).
// В правку уходят только изменённые поля.
//
// Фото при создании: папка файла — папка вещи (`<org>/inventory/<id>/`), а id
// появляется только после записи. Поэтому фото держится в браузере и грузится
// сразу после createItem; не загрузилось — вещь уже есть, карточка скажет, что
// фото надо добавить заново. Чек — на карточке после создания (спек 6.1).
"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useLeave } from "@/components/layout/use-leave";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { createItem, setItemFile, updateItem } from "@/lib/actions/inventory";
import { itemInputErrorKey } from "@/lib/inventory/error-keys";
import { prepareItemInput, prepareItemPatch } from "@/lib/inventory/input";
import { valueClassHint, type ItemInput } from "@/lib/inventory/logic";
import { inventoryItemFolder } from "@/lib/inventory/paths";
import {
  INV_CATEGORY_KEY,
  INV_CONDITION_KEY,
  INV_KIND_KEY,
  INV_UNIT_KEY,
  INV_VALUE_CLASS_KEY,
} from "@/lib/inventory/labels";
import { uploadErrorKey, uploadThenSave } from "@/lib/storage/direct-upload";
import { checkUploadFile, UPLOAD_ACCEPT_ATTR } from "@/lib/storage/upload-rules";
import { AppIcon } from "@/components/ui/app-icon";
import { Spinner } from "@/components/ui/spinner";
import { PlacePicker, type PickerTree } from "@/components/inventory/place-picker";
import { pickerOptions, type PickerLocation } from "@/lib/inventory/place-options";
import {
  ITEM_CATEGORIES,
  ITEM_CONDITIONS,
  ITEM_UNITS,
  type InventoryItem,
  type ItemCategory,
  type ItemCondition,
  type ItemKind,
  type ItemUnit,
} from "@/types/inventory";
import { DateField } from "@/components/ui/date-field";

/** Строка вещи для правки: количество может быть скрыто слепым счётом. */
export type EditableItem = Omit<InventoryItem, "quantity"> & { quantity: number | null };

type Text = Record<
  | "name" | "inventory_number" | "manufacturer" | "model" | "serial_number" | "place_detail"
  | "quantity" | "min_quantity" | "purchased_on" | "unit_cost_net" | "supplier" | "invoice_number"
  | "warranty_until" | "note" | "legacy_label",
  string
>;

const str = (v: string | number | null | undefined) => (v == null ? "" : String(v));

/** «12,5» и «12.5» — одно число; пусто — null; мусор — NaN (проверка скажет «не число»). */
function parseNum(v: string): number | null {
  const s = v.trim().replace(/\s/g, "").replace(",", ".");
  if (s === "") return null;
  return /^-?\d*\.?\d+$/.test(s) ? Number(s) : Number.NaN;
}

const nullable = (v: string) => (v.trim() === "" ? null : v);

export function ItemForm({
  orgId,
  tree,
  locations,
  item,
}: {
  /** Головная организация фирмы: файлы вещи лежат под ней (240). */
  orgId: string;
  /** Дерево мест для выбора (только новая вещь; правка места не меняет). */
  tree?: PickerTree;
  /** Места-локации, куда можно завести комнату прямо в списке. */
  locations?: PickerLocation[];
  /** Есть — правка; нет — новая вещь. */
  item?: EditableItem;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const leave = useLeave();
  const [pending, start] = useGuardedSubmit();
  const editing = Boolean(item);

  const [kind, setKind] = useState<ItemKind | null>(item?.kind ?? null);
  const [category, setCategory] = useState<ItemCategory>(item?.category ?? "office");
  const [condition, setCondition] = useState<ItemCondition>(item?.condition ?? "good");
  const [unit, setUnit] = useState<ItemUnit>(item?.unit ?? "pcs");
  const [placeId, setPlaceId] = useState(() => {
    const options = tree ? pickerOptions(tree) : [];
    return options.length === 1 ? options[0].id : "";
  });
  const [text, setText] = useState<Text>({
    name: str(item?.name),
    inventory_number: str(item?.inventory_number),
    manufacturer: str(item?.manufacturer),
    model: str(item?.model),
    serial_number: str(item?.serial_number),
    place_detail: str(item?.place_detail),
    quantity: str(item?.quantity),
    min_quantity: str(item?.min_quantity),
    purchased_on: str(item?.purchased_on),
    unit_cost_net: str(item?.unit_cost_net),
    supplier: str(item?.supplier),
    invoice_number: str(item?.invoice_number),
    warranty_until: str(item?.warranty_until),
    note: str(item?.note),
    legacy_label: str(item?.legacy_label),
  });
  const [photo, setPhoto] = useState<File | null>(null);
  // Превью выбранного фото: ссылка на файл в памяти браузера, снимается при смене файла.
  const photoUrl = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);
  const [fieldError, setFieldError] = useState<{ field: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => () => {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
  }, [photoUrl]);

  const set = (k: keyof Text) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setText((prev) => ({ ...prev, [k]: e.target.value }));

  const isPiece = kind === "piece";
  const cost = parseNum(text.unit_cost_net);
  const gwg = isPiece && cost != null && Number.isFinite(cost) ? valueClassHint({ kind: "piece", unit_cost_net: cost }) : null;

  function buildInput(k: ItemKind): ItemInput {
    return {
      kind: k,
      name: text.name,
      inventory_number: nullable(text.inventory_number),
      category,
      manufacturer: nullable(text.manufacturer),
      model: nullable(text.model),
      serial_number: k === "piece" ? nullable(text.serial_number) : null,
      place_detail: nullable(text.place_detail),
      condition,
      unit: k === "piece" ? "pcs" : unit,
      quantity: k === "piece" ? null : parseNum(text.quantity),
      min_quantity: k === "piece" ? null : parseNum(text.min_quantity),
      purchased_on: nullable(text.purchased_on),
      unit_cost_net: parseNum(text.unit_cost_net),
      supplier: nullable(text.supplier),
      invoice_number: nullable(text.invoice_number),
      warranty_until: nullable(text.warranty_until),
      note: nullable(text.note),
      legacy_label: nullable(text.legacy_label),
    };
  }

  /** Текущее состояние строки как вход формы — база для «что изменилось». */
  function currentInput(i: EditableItem): ItemInput {
    return {
      kind: i.kind,
      name: i.name,
      inventory_number: i.inventory_number,
      category: i.category,
      manufacturer: i.manufacturer,
      model: i.model,
      serial_number: i.serial_number,
      place_detail: i.place_detail,
      condition: i.condition,
      unit: i.unit,
      // Скрытый слепым счётом остаток неизвестен — проверке нужно любое число.
      quantity: i.quantity ?? (i.kind === "piece" ? 1 : 0),
      min_quantity: i.min_quantity,
      purchased_on: i.purchased_on,
      unit_cost_net: i.unit_cost_net,
      supplier: i.supplier,
      invoice_number: i.invoice_number,
      warranty_until: i.warranty_until,
      note: i.note,
      legacy_label: i.legacy_label,
    };
  }

  const fail = (field: string, code: string) => setFieldError({ field, text: t(itemInputErrorKey(code)) });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFieldError(null);
    if (!kind) {
      setFieldError({ field: "kind", text: t("invPickKindFirst") });
      return;
    }
    const input = buildInput(kind);

    if (item) {
      const current = currentInput(item);
      // Только изменённые поля: количество и место сюда не входят никогда.
      const changes: Partial<ItemInput> = {};
      for (const key of Object.keys(input) as (keyof ItemInput)[]) {
        if (key === "kind" || key === "quantity" || key === "place_detail") continue;
        if (input[key] !== current[key]) (changes as Record<string, unknown>)[key] = input[key];
      }
      const checked = prepareItemPatch(current, changes);
      if (!checked.ok) {
        fail(checked.field, checked.code);
        return;
      }
      start(async () => {
        try {
          if (Object.keys(changes).length) await updateItem(item.id, changes);
          // Правка — отдельный экран поверх карточки: шаг назад к ней. replace клал карточку в
          // историю второй раз, и первое «Назад» с неё стояло на месте (17.10).
          leave.back(`/inventory/${item.id}`, { refresh: true });
        } catch (err) {
          setError(tError(errorCode(err)));
        }
      });
      return;
    }

    const checked = prepareItemInput(input);
    if (!checked.ok) {
      fail(checked.field, checked.code);
      return;
    }
    if (!placeId) {
      setFieldError({ field: "place", text: t("invPickPlaceFirst") });
      return;
    }
    start(async () => {
      let created: { id: string; inventory_number: string };
      try {
        created = await createItem({ ...input, place_id: placeId });
      } catch (err) {
        setError(tError(errorCode(err)));
        return;
      }
      let photoFailed = false;
      if (photo) {
        try {
          await uploadThenSave({
            file: photo,
            folder: inventoryItemFolder(orgId, created.id),
            accept: "image",
            target: "inventory_file",
            entityId: created.id,
            save: async (u) => {
              if (u) await setItemFile(created.id, "photo", u.path);
            },
          });
        } catch (err) {
          console.error("[inventory] photo after create:", uploadErrorKey(err) ?? errorCode(err));
          photoFailed = true;
        }
      }
      router.replace(`/inventory/${created.id}?created=1${photoFailed ? "&photo=failed" : ""}`);
    });
  };

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";
  const labelCls = "block space-y-1 text-xs text-muted-foreground";
  const errAt = (f: string) =>
    fieldError?.field === f ? <span className="block text-xs text-danger">{fieldError.text}</span> : null;
  const hasDetails = Boolean(text.manufacturer || text.model || text.serial_number || text.legacy_label);
  const hasPurchase = Boolean(
    text.purchased_on || text.unit_cost_net || text.supplier || text.invoice_number || text.warranty_until,
  );

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {/* 1. Вид — первым: от него зависят количество, единица и серийный номер. */}
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">{t("invKindLabel")}</legend>
        {editing ? (
          <p className="text-sm">
            {t(INV_KIND_KEY[item!.kind])}
            <span className="block text-xs text-muted-foreground">{t("invKindFixedHint")}</span>
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {(["piece", "stock"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setKind(k);
                  if (k === "piece") setUnit("pcs");
                  setFieldError(null);
                }}
                aria-pressed={kind === k}
                className={`rounded-2xl border p-3 text-left transition ${
                  kind === k ? "border-accent bg-accent/10" : "border-border bg-card"
                }`}
              >
                <span className="block text-sm font-semibold">{t(INV_KIND_KEY[k])}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {t(k === "piece" ? "invKindPieceHint" : "invKindStockHint")}
                </span>
              </button>
            ))}
          </div>
        )}
        {errAt("kind")}
      </fieldset>

      {kind && (
        <>
          <label className={labelCls}>
            {t("invName")}
            <input value={text.name} onChange={set("name")} maxLength={120} className={field} required />
            {errAt("name")}
          </label>

          <label className={labelCls}>
            {t("invNumber")}
            <input
              value={text.inventory_number}
              onChange={set("inventory_number")}
              maxLength={40}
              placeholder={editing ? undefined : t("invNumberPlaceholder")}
              className={`${field} font-mono`}
              autoCapitalize="characters"
            />
            <span className="block">{t(editing ? "invNumberEditHint" : "invNumberHint")}</span>
            {errAt("inventory_number")}
          </label>

          {!editing && tree && (
            <div className="space-y-1 text-xs text-muted-foreground">
              <label htmlFor="inv-place">{t("invPlace")}</label>
              <PlacePicker
                tree={tree}
                allowCreate={{ locations: locations ?? [] }}
                value={placeId}
                onChange={(id) => {
                  setPlaceId(id);
                  setFieldError(null);
                }}
              />
              {errAt("place")}
              <label className={labelCls}>
                {t("invPlaceDetail")}
                <input
                  value={text.place_detail}
                  onChange={set("place_detail")}
                  maxLength={80}
                  placeholder={t("invPlaceDetailPlaceholder")}
                  className={field}
                />
                {errAt("place_detail")}
              </label>
            </div>
          )}
          {editing && <p className="text-xs text-muted-foreground">{t("invEditPlaceHint")}</p>}

          {kind === "stock" && (
            <div className="grid grid-cols-2 gap-2">
              {!editing && (
                <label className={labelCls}>
                  {t("invQuantity")}
                  <input
                    value={text.quantity}
                    onChange={set("quantity")}
                    inputMode="decimal"
                    className={field}
                    required
                  />
                  {errAt("quantity")}
                </label>
              )}
              <label className={labelCls}>
                {t("invUnit")}
                <select value={unit} onChange={(e) => setUnit(e.target.value as ItemUnit)} className={field}>
                  {ITEM_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {t(INV_UNIT_KEY[u])}
                    </option>
                  ))}
                </select>
                {errAt("unit")}
              </label>
              <label className={labelCls}>
                {t("invMinQuantity")}
                <input
                  value={text.min_quantity}
                  onChange={set("min_quantity")}
                  inputMode="decimal"
                  placeholder={t("invMinQuantityPlaceholder")}
                  className={field}
                />
                {errAt("min_quantity")}
              </label>
            </div>
          )}
          {editing && kind === "stock" && <p className="text-xs text-muted-foreground">{t("invEditQuantityHint")}</p>}

          <div className="grid grid-cols-2 gap-2">
            <label className={labelCls}>
              {t("invCategory")}
              <select value={category} onChange={(e) => setCategory(e.target.value as ItemCategory)} className={field}>
                {ITEM_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {t(INV_CATEGORY_KEY[c])}
                  </option>
                ))}
              </select>
            </label>
            <label className={labelCls}>
              {t("invCondition")}
              <select
                value={condition}
                onChange={(e) => setCondition(e.target.value as ItemCondition)}
                className={field}
              >
                {ITEM_CONDITIONS.map((c) => (
                  <option key={c} value={c}>
                    {t(INV_CONDITION_KEY[c])}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {!editing && <PhotoField file={photo} previewUrl={photoUrl} onPick={setPhoto} />}

          <details className="group rounded-2xl border border-border p-3" open={hasDetails || undefined}>
            <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-medium [&::-webkit-details-marker]:hidden">
              {t("invSectionDetails")}
              <span className="text-xs text-muted-foreground transition group-open:rotate-90">›</span>
            </summary>
            <div className="mt-3 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <label className={labelCls}>
                  {t("invManufacturer")}
                  <input value={text.manufacturer} onChange={set("manufacturer")} maxLength={80} className={field} />
                  {errAt("manufacturer")}
                </label>
                <label className={labelCls}>
                  {t("invModel")}
                  <input value={text.model} onChange={set("model")} maxLength={80} className={field} />
                  {errAt("model")}
                </label>
              </div>
              {isPiece && (
                <label className={labelCls}>
                  {t("invSerial")}
                  <input value={text.serial_number} onChange={set("serial_number")} maxLength={80} className={field} />
                  {errAt("serial_number")}
                </label>
              )}
              <label className={labelCls}>
                {t("invLegacyLabel")}
                <input value={text.legacy_label} onChange={set("legacy_label")} maxLength={80} className={field} />
                <span className="block">{t("invLegacyLabelHint")}</span>
                {errAt("legacy_label")}
              </label>
            </div>
          </details>

          <details className="group rounded-2xl border border-border p-3" open={hasPurchase || undefined}>
            <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-medium [&::-webkit-details-marker]:hidden">
              {t("invSectionPurchase")}
              <span className="text-xs text-muted-foreground transition group-open:rotate-90">›</span>
            </summary>
            <div className="mt-3 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <label className={labelCls}>
                  {t("invPurchasedOn")}
                  <DateField value={text.purchased_on} onChange={set("purchased_on")} className={field} />
                  {errAt("purchased_on")}
                </label>
                <label className={labelCls}>
                  {t(isPiece ? "invUnitCostPiece" : "invUnitCostStock")}
                  <input
                    value={text.unit_cost_net}
                    onChange={set("unit_cost_net")}
                    inputMode="decimal"
                    className={field}
                  />
                  {errAt("unit_cost_net")}
                </label>
              </div>
              {gwg && (
                <p className="rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">
                  {t(INV_VALUE_CLASS_KEY[gwg])} {t("invGwgOnlyHint")}
                </p>
              )}
              <div className="grid grid-cols-2 gap-2">
                <label className={labelCls}>
                  {t("invSupplier")}
                  <input value={text.supplier} onChange={set("supplier")} maxLength={120} className={field} />
                  {errAt("supplier")}
                </label>
                <label className={labelCls}>
                  {t("invInvoiceNumber")}
                  <input
                    value={text.invoice_number}
                    onChange={set("invoice_number")}
                    maxLength={80}
                    className={field}
                  />
                  {errAt("invoice_number")}
                </label>
              </div>
              <label className={labelCls}>
                {t("invWarrantyUntil")}
                <DateField value={text.warranty_until} onChange={set("warranty_until")} className={field} />
                {errAt("warranty_until")}
              </label>
              {!editing && <p className="text-xs text-muted-foreground">{t("invReceiptLaterHint")}</p>}
            </div>
          </details>

          <label className={labelCls}>
            {t("note")}
            <textarea
              value={text.note}
              onChange={set("note")}
              maxLength={1000}
              rows={2}
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm"
            />
            {errAt("note")}
          </label>
        </>
      )}

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending || !kind}
        aria-busy={pending || undefined}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98] disabled:opacity-50"
      >
        {pending && <Spinner />}
        {editing ? t("save") : t("invAddItem")}
      </button>
      {!editing && kind && !text.inventory_number.trim() && (
        <p className="text-center text-xs text-muted-foreground">{t("invWillGetNumber")}</p>
      )}
    </form>
  );
}

/** Одно фото вещи: камера сразу или из галереи; файл ждёт создания вещи. */
function PhotoField({
  file,
  previewUrl,
  onPick,
}: {
  file: File | null;
  previewUrl: string | null;
  onPick: (f: File | null) => void;
}) {
  const { t } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    e.target.value = "";
    setError(null);
    if (!f) return;
    const problem = checkUploadFile(f, "image");
    if (problem) {
      setError(t(problem === "file_too_large" ? "errFileTooLarge" : "docFileUnsupported"));
      return;
    }
    onPick(f);
  };
  const tile =
    "flex size-16 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-border text-[10px] text-muted-foreground";
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">{t("invPhoto")}</p>
      <div className="flex items-center gap-2">
        {file && previewUrl ? (
          <div className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previewUrl} alt="" className="size-16 rounded-lg border border-border object-cover" />
            <button
              type="button"
              onClick={() => onPick(null)}
              className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-danger text-xs text-white"
              aria-label={t("delete")}
            >
              ✕
            </button>
          </div>
        ) : (
          <>
            <label className={tile}>
              <AppIcon name="camera" className="size-5" />
              {t("photoCamera")}
              <input type="file" accept={UPLOAD_ACCEPT_ATTR.image} capture="environment" className="hidden" onChange={pick} />
            </label>
            <label className={tile}>
              <AppIcon name="image" className="size-5" />
              {t("photoGallery")}
              <input type="file" accept={UPLOAD_ACCEPT_ATTR.image} className="hidden" onChange={pick} />
            </label>
          </>
        )}
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
