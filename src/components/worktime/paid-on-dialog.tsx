"use client";

// «Дата выплаты» фирмы за месяц (§ 6.4 спека). Одна дата на всех; у сотрудника может
// быть своя (карточка месяца). По ней считается замечание M-PAYDATE «выплата позже срока».
// Сегодняшняя дата — только подсказка кнопкой, в поле сама не встаёт: выплату не
// угадываем.
import { useState } from "react";
import { saveMonthPaidOn } from "@/lib/actions/worktime";
import { useI18n } from "@/lib/i18n/context";
import { localToday } from "@/lib/i18n/local-date";
import { WtModal, modalButton, modalPrimary } from "./modal";
import type { WriteResult } from "./use-worktime-write";
import { DateField } from "@/components/ui/date-field";

const fieldClass =
  "mt-0.5 min-h-11 w-full rounded-lg border border-border bg-card px-2 text-base text-foreground outline-none ring-blue-500 focus:ring-2";

export function PaidOnDialog({
  month,
  paidOn,
  write,
  onWritten,
  onClose,
}: {
  month: string;
  paidOn: string | null;
  write: <T>(fn: (reason?: string) => Promise<T>) => Promise<WriteResult<T>>;
  onWritten: () => void;
  onClose: () => void;
}) {
  const { t, tError } = useI18n();
  const [value, setValue] = useState(paidOn ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (next: string | null) => {
    setBusy(true);
    setError(null);
    const res = await write((reason) => saveMonthPaidOn(month, next, reason));
    setBusy(false);
    if (res.ok) {
      onWritten();
      onClose();
    } else if ("error" in res) setError(tError(res.error));
  };

  return (
    <WtModal title={t("wtPdTitle")} onClose={onClose}>
      <p className="mb-3 text-xs text-muted-foreground">{t("wtPdHint")}</p>
      <label className="block text-xs text-muted-foreground">
        {t("wtPdLabel")}
        <DateField
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && value && !busy) void save(value);
          }}
          className={fieldClass}
        />
      </label>
      <button
        type="button"
        onClick={() => setValue(localToday())}
        className="mt-1 text-xs font-medium underline underline-offset-2"
      >
        {t("wtPdToday")}
      </button>
      {error ? (
        <p role="alert" className="mt-2 text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {paidOn ? (
          <button type="button" disabled={busy} onClick={() => void save(null)} className={`${modalButton} mr-auto`}>
            {t("wtPdClear")}
          </button>
        ) : null}
        <button type="button" onClick={onClose} className={modalButton}>
          {t("cancel")}
        </button>
        <button
          type="button"
          disabled={busy || !value || value === paidOn}
          onClick={() => void save(value)}
          className={modalPrimary}
        >
          {busy ? "…" : t("save")}
        </button>
      </div>
    </WtModal>
  );
}
