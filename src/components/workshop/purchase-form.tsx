// Форма «＋ Закупка» (252): позиция — одно поле со списком склада, дальше как приход в
// карточке позиции. После сохранения форма остаётся открытой с той же датой и поставщиком:
// счёт из восьми строк — это восемь закупок подряд, и набирать поставщика восемь раз незачем.
// Режим правки (279, `edit`): та же форма с текущими значениями, позиция текстом (не та позиция —
// удалить и внести заново); количество ниже уже списанного — предупреждение, не отказ.
"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLeave } from "@/components/layout/use-leave";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { addMovement, editPurchase } from "@/lib/actions/workshop";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { Spinner } from "@/components/ui/spinner";
import { WS_UNIT_KEY } from "@/lib/workshop/labels";
import { olderThanAYear } from "@/lib/workshop/logic";
import { formatQty, qtyStep, qtyValid } from "@/lib/workshop/repair-ui";
import type { WorkshopItemUnit } from "@/types/database";
import { ReceiptExtras } from "./receipt-extras";
import { InvoiceSheet } from "./invoice-sheet";
import { DateField } from "@/components/ui/date-field";
import { FormSheet } from "@/components/ui/form-sheet";

export type PurchaseFormItem = { id: string; name: string; partNumber: string; unit: WorkshopItemUnit; lastSupplier: string };

/** Правка закупки: текущие значения и что из неё уже списано. */
export type PurchaseEdit = {
  movementId: string;
  itemName: string;
  unit: WorkshopItemUnit;
  quantity: number;
  unitPrice: number | null;
  occurredOn: string;
  supplier: string;
  isAdjustment: boolean;
  note: string;
  takenQty: number;
  takenRepairs: string[];
};

export function PurchaseForm({
  items,
  initialItemId,
  orgToday,
  suppliers,
  closeHref,
  edit,
  sheet = false,
  companyId,
  aiInvoice = false,
}: {
  /** Активные позиции склада (в архивную не закупают). */
  items: PurchaseFormItem[];
  initialItemId?: string;
  orgToday: string;
  suppliers: string[];
  closeHref: string;
  edit?: PurchaseEdit;
  /** Головная фирма — для окна «Из счёта» (папка загрузки); без неё кнопка не показывается. */
  companyId?: string;
  /** Право ИИ у сотрудника и включённый ключ фирмы: без них «Из счёта» не показываем (17.11.2026). */
  aiInvoice?: boolean;
  /**
   * Всплывающим окном поверх списка (29.10, владелец: форма над списком толкала его вниз).
   * Тап по затемнению — то же, что «Отмена» / «Готово».
   */
  sheet?: boolean;
}) {
  const { t, tf, tError, locale } = useI18n();
  const router = useRouter();
  const leave = useLeave();
  const [pending, start] = useGuardedSubmit();
  const first = items.find((i) => i.id === initialItemId);
  const [itemId, setItemId] = useState(first?.id ?? "");
  const [quantity, setQuantity] = useState(edit ? String(edit.quantity) : "");
  const [unitPrice, setUnitPrice] = useState(edit?.unitPrice != null ? String(edit.unitPrice) : "");
  const [occurredOn, setOccurredOn] = useState(edit?.occurredOn ?? orgToday);
  const [supplier, setSupplier] = useState(edit?.supplier ?? first?.lastSupplier ?? "");
  const [isAdjustment, setIsAdjustment] = useState(edit?.isAdjustment ?? false);
  const [note, setNote] = useState(edit?.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(0);
  // Окно «Из счёта» (только при закупке, не правке): поверх формы, ИИ разбирает счёт.
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  // Год последней записанной закупки: список под формой показывает один год, и закупка
  // другим годом (в январе экран открыт на прошлом) иначе не появилась бы в нём — человек
  // решил бы, что не записалось, и внёс её второй раз.
  const [savedYear, setSavedYear] = useState<string | null>(null);

  // «Готово» и «Отмена» — шаг назад к списку, из которого открыли форму (17.10). Ссылка с
  // replace оставляла в истории два списка подряд: первое «Назад» после формы стояло на месте.
  // Закупка записана другим годом, чем открытый список, — список этого года вместо прежнего.
  const close = () => {
    const listYear = new URLSearchParams(closeHref.split("?")[1] ?? "").get("year");
    if (savedYear && savedYear !== listYear) leave.backTo(`/workshop/purchases?year=${savedYear}`);
    else leave.back(closeHref, { refresh: saved > 0 });
  };

  const item = edit ? { id: "", name: edit.itemName, partNumber: "", unit: edit.unit, lastSupplier: "" } : items.find((i) => i.id === itemId);
  const field = "min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground";

  const label = "block space-y-1 text-xs text-muted-foreground";
  // В окне карточка-подложка не нужна: фон даёт само окно.
  const wrap = (node: ReactNode) =>
    sheet ? (
      <FormSheet label={t(edit ? "wsPurchaseEditTitle" : "wsPurchaseNewTitle")} onClose={pending ? undefined : close}>
        {node}
      </FormSheet>
    ) : (
      node
    );
  const box = sheet ? "" : "rounded-2xl bg-card p-4 shadow-sm";

  if (!edit && items.length === 0) {
    // Пустой склад — именно здесь счёт заводит позиции с нуля (находка прогулки № 12):
    // кнопку «Из счёта» показываем и без единой позиции.
    return wrap(
      <div className={`space-y-2 ${box}`}>
        <p className="text-sm text-muted-foreground">{t("wsPurchaseNoItems")}</p>
        {companyId && aiInvoice && (
          <button
            type="button"
            onClick={() => setInvoiceOpen(true)}
            className="inline-flex min-h-11 items-center gap-1 rounded-full border border-accent/40 px-3 text-sm font-medium text-accent"
          >
            {t("wsInvoiceFromInvoice")}
          </button>
        )}
        <Link href="/workshop/stock?add=1" prefetch={false} className="inline-flex min-h-11 items-center text-sm font-medium text-accent">
          {t("wsAddItem")} ›
        </Link>
        {invoiceOpen && companyId && aiInvoice && (
          <InvoiceSheet
            items={[]}
            suppliers={suppliers}
            companyId={companyId}
            orgToday={orgToday}
            onClose={() => {
              setInvoiceOpen(false);
              router.refresh();
            }}
          />
        )}
      </div>
    );
  }

  const options: ComboboxOption[] = items.map((i) => ({
    value: i.id,
    label: i.partNumber ? `${i.name} · ${i.partNumber}` : i.name,
    searchText: `${i.name} ${i.partNumber}`.toLowerCase(),
  }));

  const pickItem = (id: string) => {
    setItemId(id);
    const next = items.find((i) => i.id === id);
    // Поставщика позиции подставляем, только пока человек не набрал своего.
    if (next?.lastSupplier && !supplier.trim()) setSupplier(next.lastSupplier);
  };

  // Правка: количество ниже уже списанного — лишние списания останутся без закупки (279).
  const q = Number(quantity);
  const shrink = edit && q > 0 && q < edit.takenQty ? Math.round((edit.takenQty - q) * 100) / 100 : 0;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!item) {
      setError(t("wsPurchasePickItem"));
      return;
    }
    if (!occurredOn) return;
    if (occurredOn > orgToday) {
      setError(tf("wsDateFuture", { date: orgToday }));
      return;
    }
    if (!(q > 0)) {
      setError(t("wsErrQuantity"));
      return;
    }
    if (!qtyValid(item.unit, q)) {
      setError(t("repairQtyWhole"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        if (edit) {
          const r = await editPurchase({
            movementId: edit.movementId,
            quantity: q,
            unitPrice: unitPrice === "" ? null : Number(unitPrice),
            occurredOn,
            note,
            supplier: isAdjustment ? undefined : supplier,
            isAdjustment,
          });
          if (!r.ok) {
            setError(tError(r.error));
            return;
          }
          leave.back(closeHref, { refresh: true });
          return;
        }
        const r = await addMovement({
          itemId: item.id,
          kind: "in",
          quantity: q,
          unitPrice: unitPrice === "" ? null : Number(unitPrice),
          occurredOn,
          note,
          supplier: isAdjustment ? undefined : supplier,
          isAdjustment,
        });
        if (!r.ok) {
          setError(tError(r.error));
          return;
        }
        // Следующая строка того же счёта: дата, поставщик и вид прихода остаются.
        setItemId("");
        setQuantity("");
        setUnitPrice("");
        setNote("");
        setSaved((n) => n + 1);
        const y = occurredOn.slice(0, 4);
        setSavedYear(y);
        router.replace(`/workshop/purchases?year=${y}&add=1`);
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  return wrap(
    <form onSubmit={submit} noValidate className={`space-y-3 ${box}`}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-base font-semibold">{t(edit ? "wsPurchaseEditTitle" : "wsPurchaseNewTitle")}</p>
        {!edit && companyId && aiInvoice && (
          <button
            type="button"
            onClick={() => setInvoiceOpen(true)}
            className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full border border-accent/40 px-3 text-xs font-medium text-accent"
          >
            {t("wsInvoiceFromInvoice")}
          </button>
        )}
      </div>
      {invoiceOpen && companyId && aiInvoice && (
        <InvoiceSheet
          items={items.map((i) => ({ id: i.id, name: i.name, partNumber: i.partNumber, unit: i.unit }))}
          suppliers={suppliers}
          companyId={companyId}
          orgToday={orgToday}
          onClose={() => {
            setInvoiceOpen(false);
            // Проведённый счёт меняет склад и закупки — список под формой обновим.
            setSaved((n) => n + 1);
            router.refresh();
          }}
        />
      )}
      {edit ? (
        <div className={label}>
          <span>{t("wsPurchaseItem")}</span>
          <p className="text-sm font-medium text-foreground">{edit.itemName}</p>
          <p className="text-xs text-muted-foreground">{t("wsPurchaseEditItemHint")}</p>
        </div>
      ) : (
        <div className={label}>
          <span>{t("wsPurchaseItem")}</span>
          <div className="text-foreground">
            <Combobox options={options} value={itemId} onChange={pickItem} placeholder={t("repairStockSearch")} />
          </div>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label className={label}>
          {t("wsMoveQuantity")}
          {item ? ` (${t(WS_UNIT_KEY[item.unit])})` : ""}
          <input
            type="number"
            min="0"
            step={item ? qtyStep(item.unit) : "1"}
            inputMode="decimal"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            className={field}
          />
        </label>
        <label className={label}>
          {t("wsUnitPrice")}
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={unitPrice}
            onChange={(e) => setUnitPrice(e.target.value)}
            className={field}
          />
        </label>
      </div>
      {shrink > 0 && edit && (
        <p role="alert" className="rounded-lg border border-warning/50 bg-warning/10 p-2 text-xs">
          {tf("wsPurchaseEditShrink", {
            qty: `${formatQty(shrink, locale)} ${t(WS_UNIT_KEY[edit.unit])}`,
            repairs: edit.takenRepairs.join(", ") || "—",
          })}
        </p>
      )}
      <label className={label}>
        {t("repairDate")}
        <DateField value={occurredOn} max={orgToday} onChange={(e) => setOccurredOn(e.target.value)} className={field} />
        {olderThanAYear(occurredOn, orgToday) && <span className="block text-xs text-warning">{t("wsDateOld")}</span>}
      </label>
      <ReceiptExtras
        supplier={supplier}
        onSupplier={setSupplier}
        suggestions={suppliers}
        isAdjustment={isAdjustment}
        onAdjustment={setIsAdjustment}
        quantity={quantity}
        unitPrice={unitPrice}
        unitLabel={item ? t(WS_UNIT_KEY[item.unit]) : ""}
        fieldCls={field}
      />
      <label className={label}>
        {t("note")}
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={field} />
      </label>
      {error && <p className="text-sm text-danger">{error}</p>}
      {saved > 0 && !error && (
        <p role="status" className="text-sm text-success">
          {tf("wsPurchaseSaved", { n: saved })}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={close}
          className="inline-flex min-h-12 flex-1 items-center justify-center rounded-xl border border-border bg-background px-3 text-sm font-medium"
        >
          {t(saved > 0 ? "wsPurchaseDone" : "cancel")}
        </button>
        <button
          type="submit"
          disabled={pending}
          aria-busy={pending || undefined}
          className="inline-flex min-h-12 flex-[2] items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-semibold text-accent-foreground transition-transform duration-100 active:scale-[0.98] disabled:opacity-50"
        >
          {pending && <Spinner />}
          {t(edit ? "save" : "wsPurchaseSave")}
        </button>
      </div>
    </form>
  );
}
