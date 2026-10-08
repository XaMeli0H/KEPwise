"use client";

// Кнопки шапки месяца: «Дата выплаты», «Добавить в месяц» (T11). Брутто вносится
// колонкой на доске месяца (month-board.tsx, спек § 3.9).
// Обе записи идут через один useWorktimeWrite: у выгруженного месяца причина
// спрашивается до записи и уходит в журнал для Zoll. Без права «изменять» кнопок нет;
// подписка в режиме чтения — кнопки видны, но выключены, с причиной рядом.
import { useMemo, useState } from "react";
import { useSettledRefresh } from "@/components/ui/use-settled-refresh";
import { useI18n } from "@/lib/i18n/context";
import { AddToMonthDialog } from "./add-to-month-dialog";
import { modalButton } from "./modal";
import { PaidOnDialog } from "./paid-on-dialog";
import { useWorktimeWrite } from "./use-worktime-write";

type Open = "paidOn" | "add" | null;

export function MonthActions({
  month,
  inMonthIds,
  paidOn,
  needsReason,
  subscriptionReadOnly,
}: {
  month: string;
  /** Все, кто уже в месяце (таблица и «учёт не ведётся») — их в «добавить» не предлагаем. */
  inMonthIds: string[];
  paidOn: string | null;
  /** Месяц выгружен или изменён после выгрузки — записи нужна причина. */
  needsReason: boolean;
  /** Право есть, а подписка в «только чтение»: кнопки выключены. */
  subscriptionReadOnly: boolean;
}) {
  const { t } = useI18n();
  const { run, dialog } = useWorktimeWrite(needsReason);
  const { refresh } = useSettledRefresh();
  const [open, setOpen] = useState<Open>(null);
  const inMonth = useMemo(() => new Set(inMonthIds), [inMonthIds]);
  const close = () => setOpen(null);
  const disabled = subscriptionReadOnly;

  const button = (key: Exclude<Open, null>, label: string) => (
    <button type="button" disabled={disabled} onClick={() => setOpen(key)} className={modalButton}>
      {label}
    </button>
  );

  return (
    <>
      {button("paidOn", t("wtActPaidOn"))}
      {button("add", t("wtActAdd"))}
      {disabled && <span className="text-xs text-muted-foreground">{t("billingReadOnlyBanner")}</span>}

      {open === "paidOn" && <PaidOnDialog month={month} paidOn={paidOn} write={run} onWritten={refresh} onClose={close} />}
      {open === "add" && (
        <AddToMonthDialog month={month} inMonthIds={inMonth} write={run} onWritten={refresh} onClose={close} />
      )}
      {dialog}
    </>
  );
}
