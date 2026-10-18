"use client";

// Итог поиска требования (спек «Закрытие и «кто погасил»»): «Найдено» — файл подписи
// клиента обязателен; «Потеряно» — блок «Кто погасил» (и сумма, если на бумаге её нет);
// «Отклонено» — причина обязательна; «Вернуть в поиск» — из закрытого, с подтверждением:
// доли и подпись снимаются. Набор кнопок — из allowedWarenschadenActions(status, { hasPaper }).
// Рисуется только при canEditModule("claims").
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { FileField } from "@/components/ui/file-field";
import { closeWarenschaden, reopenWarenschaden, setWarenschadenSplit } from "@/lib/actions/warenschaden";
import { uploadWarenschadenFiles } from "@/lib/warenschaden/upload";
import { allowedWarenschadenActions, type WarenschadenAction } from "@/lib/warenschaden/status";
import {
  EMPTY_SPLIT,
  parseDecimal,
  splitDraftError,
  splitDraftToInput,
  type SplitDraft,
} from "@/lib/warenschaden/form";
import type { WarenschadenStatus } from "@/types/database";
import { SplitFields } from "./split-fields";

const LABEL: Record<WarenschadenAction, string> = {
  found: "uhbActFound",
  lost: "uhbActLost",
  rejected: "uhbActRejected",
  reopen: "uhbActReopen",
};

/** Загрузка один раз на выбор файлов: action отказал — повтор не грузит их второй раз. */
function useUploadOnce(orgId: string) {
  const done = useRef<{ files: File[]; paths: string[] } | null>(null);
  return async (files: File[]): Promise<string[]> => {
    if (!files.length) return [];
    if (done.current && done.current.files === files) return done.current.paths;
    const paths = await uploadWarenschadenFiles(orgId, files);
    done.current = { files, paths };
    return paths;
  };
}

export function CloseActions({
  id,
  orgId,
  status,
  hasPaper,
  amount,
  hasDriver,
  faultRequired,
}: {
  id: string;
  orgId: string;
  status: WarenschadenStatus;
  hasPaper: boolean;
  amount: number | null;
  hasDriver: boolean;
  faultRequired: boolean;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const { confirm, dialog } = useConfirm();
  const [pending, run] = useGuardedSubmit();
  const [open, setOpen] = useState<WarenschadenAction | null>(null);
  const [note, setNote] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [split, setSplit] = useState<SplitDraft>(EMPTY_SPLIT);
  const [splitFiles, setSplitFiles] = useState<File[]>([]);
  const [amountText, setAmountText] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // FileField помнит выбранные имена сам — после успеха пересоздаём его ключом.
  const [fileKey, setFileKey] = useState(0);
  const upload = useUploadOnce(orgId);
  const uploadSplit = useUploadOnce(orgId);

  const actions = allowedWarenschadenActions(status, { hasPaper });
  if (!actions.length) return null;
  const label = "block space-y-1 text-xs text-muted-foreground";
  const typedAmount = amount ?? parseDecimal(amountText);
  const effectiveAmount = typedAmount !== null && Number.isFinite(typedAmount) && typedAmount > 0 ? typedAmount : null;

  const reset = () => {
    setOpen(null);
    setNote("");
    setFiles([]);
    setSplit(EMPTY_SPLIT);
    setSplitFiles([]);
    setAmountText("");
    setTouched(false);
    setFileKey((k) => k + 1);
  };

  const toggle = (a: WarenschadenAction) => {
    setError(null);
    setTouched(false);
    if (a === "reopen") {
      void reopen();
      return;
    }
    setOpen((cur) => (cur === a ? null : a));
  };

  const reopen = async () => {
    if (!(await confirm(t("uhbReopenConfirm"), t("uhbActReopen")))) return;
    run(async () => {
      try {
        await reopenWarenschaden(id);
        reset();
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  const submit = () => {
    if (!open || open === "reopen") return;
    setTouched(true);
    if (open === "found" && !files.length) {
      setError(t("errWarenschadenProofRequired"));
      return;
    }
    if (open === "rejected" && !note.trim()) {
      setError(t("errWarenschadenReasonRequired"));
      return;
    }
    if (open === "lost") {
      const code = splitDraftError(effectiveAmount, split, { faultRequired, hasDriver });
      if (code) {
        setError(tError(code));
        return;
      }
    }
    setError(null);
    run(async () => {
      try {
        if (open === "found") {
          await closeWarenschaden(id, { action: "found", proofPaths: await upload(files), note });
        } else if (open === "rejected") {
          await closeWarenschaden(id, { action: "rejected", note, filePaths: await upload(files) });
        } else {
          const paths = await uploadSplit(splitFiles);
          await closeWarenschaden(id, {
            action: "lost",
            split: splitDraftToInput(split, paths),
            ...(amount === null && effectiveAmount !== null ? { amountEur: effectiveAmount } : {}),
            note,
          });
        }
        reset();
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  return (
    <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <div className="flex flex-wrap gap-2">
        {actions.map((a) => (
          <button
            key={a}
            type="button"
            onClick={() => toggle(a)}
            disabled={pending && a === "reopen"}
            aria-expanded={a === "reopen" ? undefined : open === a}
            className={`min-h-11 flex-1 rounded-full px-4 text-sm font-medium disabled:opacity-50 ${
              open === a ? "bg-accent text-accent-foreground" : "border border-border bg-card"
            }`}
          >
            {t(LABEL[a])}
          </button>
        ))}
      </div>

      {open && open !== "reopen" && (
        <div className="space-y-3">
          {open === "lost" && (
            <SplitFields
              amount={amount}
              amountInput={amount === null ? { value: amountText, onChange: setAmountText } : undefined}
              hasDriver={hasDriver}
              faultRequired={faultRequired}
              draft={split}
              onDraft={setSplit}
              onFiles={setSplitFiles}
              fileKey={fileKey}
              touched={touched}
            />
          )}

          {open !== "lost" && (
            <div className={label}>
              <span className="block">{open === "found" ? t("uhbProofFile") : t("uhbFiles")}</span>
              <FileField
                key={fileKey}
                multiple
                required={open === "found"}
                accept="image/*,application/pdf"
                aria-label={open === "found" ? t("uhbProofFile") : t("uhbFiles")}
                onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
              />
            </div>
          )}

          <label className={label}>
            {open === "rejected" ? t("uhbRejectReason") : t("uhbClosingNote")}
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              maxLength={4000}
              required={open === "rejected"}
              aria-invalid={touched && open === "rejected" && !note.trim()}
              className="w-full rounded-xl border border-border bg-card px-3 py-2 text-sm"
            />
          </label>

          <button
            type="button"
            onClick={submit}
            disabled={pending}
            className="min-h-11 w-full rounded-full bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {t(LABEL[open])}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      {dialog}
    </section>
  );
}

/**
 * «Изменить доли» у закрытого «Потеряно» (ТЗ § 5.3: в конце месяца по каждому водителю).
 * Сумма уже есть (её требует закрытие), водитель — как в требовании.
 */
export function SplitEditor({
  id,
  orgId,
  amount,
  hasDriver,
  faultRequired,
  initial,
}: {
  id: string;
  orgId: string;
  amount: number | null;
  hasDriver: boolean;
  faultRequired: boolean;
  initial: SplitDraft;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, run] = useGuardedSubmit();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<SplitDraft>(initial);
  const [files, setFiles] = useState<File[]>([]);
  const [fileKey, setFileKey] = useState(0);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const upload = useUploadOnce(orgId);

  const save = () => {
    setTouched(true);
    const code = splitDraftError(amount, draft, { faultRequired, hasDriver });
    if (code) {
      setError(tError(code));
      return;
    }
    setError(null);
    run(async () => {
      try {
        await setWarenschadenSplit(id, splitDraftToInput(draft, await upload(files)));
        setOpen(false);
        setFiles([]);
        setFileKey((k) => k + 1);
        setTouched(false);
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setDraft(initial);
          setOpen(true);
        }}
        className="min-h-11 w-full rounded-full border border-border bg-card px-4 text-sm font-medium"
      >
        {t("uhbSplitEdit")}
      </button>
    );
  }
  return (
    <div className="space-y-3">
      <SplitFields
        amount={amount}
        hasDriver={hasDriver}
        faultRequired={faultRequired}
        draft={draft}
        onDraft={setDraft}
        onFiles={setFiles}
        fileKey={fileKey}
        touched={touched}
      />
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
          disabled={pending}
          className="min-h-11 flex-1 rounded-full border border-border bg-card px-4 text-sm font-medium disabled:opacity-50"
        >
          {t("cancel")}
        </button>
        <button
          type="button"
          onClick={save}
          disabled={pending}
          className="min-h-11 flex-1 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
        >
          {t("save")}
        </button>
      </div>
    </div>
  );
}
