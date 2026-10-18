"use client";

// «Оплачено фирмой за месяц» (спек «Итог месяца»): сумма из выписки Auftraggeber, дата оплаты,
// комментарий и документ. Рисуется только при canEditModule("claims"). Новый файл
// заменяет прежний (старый уберёт action, если на него больше никто не ссылается);
// без нового файла прежний остаётся.
import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { saveWarenschadenMonth } from "@/lib/actions/warenschaden";
import { uploadWarenschadenFiles } from "@/lib/warenschaden/upload";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { FileField } from "@/components/ui/file-field";

export function MonthPaidForm({
  orgId,
  month,
  initial,
}: {
  orgId: string;
  /** YYYY-MM */
  month: string;
  initial: { companyPaidEur: number | null; paidOn: string | null; note: string };
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, run] = useGuardedSubmit();
  const [amount, setAmount] = useState(initial.companyPaidEur === null ? "" : String(initial.companyPaidEur));
  const [paidOn, setPaidOn] = useState(initial.paidOn ?? "");
  const [note, setNote] = useState(initial.note);
  const [files, setFiles] = useState<File[]>([]);
  const [fileKey, setFileKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const fileId = useId();
  // Файл уже загружен, а action отказал — повтор не грузит его второй раз.
  const uploaded = useRef<string[] | null>(null);

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";
  const label = "space-y-1 text-xs text-muted-foreground";
  const value = Number(amount.replace(",", "."));
  const valid = amount.trim() !== "" && Number.isFinite(value) && value >= 0;

  const submit = () => {
    setTouched(true);
    if (!valid) return;
    setError(null);
    run(async () => {
      try {
        // Порядок «файл → action»: action принимает уже готовые пути. При отказе
        // выбранный файл остаётся в поле, текст причины — под формой.
        if (files.length && !uploaded.current) uploaded.current = await uploadWarenschadenFiles(orgId, files);
        const filePaths = files.length ? (uploaded.current ?? undefined) : undefined;
        await saveWarenschadenMonth(month, {
          companyPaidEur: Math.round(value * 100) / 100,
          paidOn: paidOn || null,
          note,
          ...(filePaths ? { filePaths } : {}),
        });
        setFiles([]);
        uploaded.current = null;
        setTouched(false);
        setFileKey((k) => k + 1);
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <label className={label}>
          {t("uhbPaidAmount")}
          <input
            type="number"
            inputMode="decimal"
            min={0}
            step={0.01}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-invalid={touched && !valid}
            className={field}
          />
          {touched && !valid && <span className="block text-danger">{t("uhbPaidAmountRequired")}</span>}
        </label>
        <label className={label}>
          {t("uhbPaidOn")}
          <DateField value={paidOn} onChange={(e) => setPaidOn(e.target.value)} className={field} />
        </label>
      </div>
      <label className={label}>
        {t("comment")}
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          maxLength={4000}
          className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm"
        />
      </label>
      <div className={label}>
        <label htmlFor={fileId} className="block">
          {t("uhbMonthFile")}
        </label>
        <FileField
          key={fileKey}
          id={fileId}
          accept="image/*,application/pdf"
          onChange={(e) => {
            uploaded.current = null;
            setFiles(Array.from(e.target.files ?? []));
          }}
        />
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      <Button type="button" onClick={submit} loading={pending} className="w-full">
        {t("uhbMonthSave")}
      </Button>
    </div>
  );
}
