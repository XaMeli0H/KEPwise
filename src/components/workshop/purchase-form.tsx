// Форма «＋ Закупка» (252): позиция — одно поле со списком склада, дальше как приход в
// карточке позиции. После сохранения форма остаётся открытой с той же датой и поставщиком:
// счёт из восьми строк — это восемь закупок подряд, и набирать поставщика восемь раз незачем.
"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLeave } from "@/components/layout/use-leave";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { addMovement } from "@/lib/actions/workshop";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { Spinner } from "@/components/ui/spinner";
import { WS_UNIT_KEY } from "@/lib/workshop/labels";
import { olderThanAYear } from "@/lib/workshop/logic";
import { qtyStep, qtyValid } from "@/lib/workshop/repair-ui";
import type { WorkshopItemUnit } from "@/types/database";
import { ReceiptExtras } from "./receipt-extras";
import { DateField } from "@/components/ui/date-field";

export type PurchaseFormItem = { id: string; name: string; partNumber: string; unit: WorkshopItemUnit; lastSupplier: string };

export function PurchaseForm({
  items,
  initialItemId,
  orgToday,
  suppliers,
  closeHref,
}: {
  /** Активные позиции склада (в архивную не закупают). */
  items: PurchaseFormItem[];
  initialItemId?: string;
  orgToday: string;
  suppliers: string[];
  closeHref: string;
}) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const leave = useLeave();
  const [pending, start] = useGuardedSubmit();
  const first = items.find((i) => i.id === initialItemId);
  const [itemId, setItemId] = useState(first?.id ?? "");
  const [quantity, setQuantity] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  const [occurredOn, setOccurredOn] = useState(orgToday);
  const [supplier, setSupplier] = useState(first?.lastSupplier ?? "");
  const [isAdjustment, setIsAdjustment] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(0);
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

  const item = items.find((i) => i.id === itemId);
  const field = "min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm text-foreground";
  const label = "block space-y-1 text-xs text-muted-foreground";

  if (items.length === 0) {
    return (
      <div className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm text-muted-foreground">{t("wsPurchaseNoItems")}</p>
        <Link href="/workshop/stock?add=1" prefetch={false} className="inline-flex min-h-11 items-center text-sm font-medium text-accent">
          {t("wsAddItem")} ›
        </Link>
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

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = Number(quantity);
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

  return (
    <form onSubmit={submit} noValidate className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-base font-semibold">{t("wsPurchaseNewTitle")}</p>
      <div className={label}>
        <span>{t("wsPurchaseItem")}</span>
        <div className="text-foreground">
          <Combobox options={options} value={itemId} onChange={pickItem} placeholder={t("repairStockSearch")} />
        </div>
      </div>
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
          {t("wsPurchaseSave")}
        </button>
      </div>
    </form>
  );
}
