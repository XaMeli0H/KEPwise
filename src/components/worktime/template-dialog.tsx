"use client";

// «Заполнить будни» (спек 2026-10-08 § 3.4): одно число — часы на будний день →
// пустые рабочие дни месяца в занятости, кроме дней из KEPwise (отпуск, больничный,
// праздник). Разбор — тот же, что у строки дня: «8,3» спрашивает 8:18 или 8:30.
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { MAX_DAY_MINUTES } from "@/lib/worktime/model";
import { formatMinutes, parseDuration } from "@/lib/worktime/parse";
import { WtModal, modalButton, modalPrimary } from "./modal";

export function TemplateDialog({
  onSubmit,
  onClose,
}: {
  /** Записать минуты на день. null — готово (закрыть), строка — ошибка (показать в окне), false — отменили причину. */
  onSubmit: (minutes: number) => Promise<string | null | false>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [hours, setHours] = useState("");
  const [choice, setChoice] = useState<number | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const p = parseDuration(hours);
  const minutes = p.ok
    ? p.value
    : p.reason === "ambiguous" && choice !== null && p.options?.includes(choice)
      ? choice
      : null;
  const ambiguous = !p.ok && p.reason === "ambiguous" && minutes === null;
  const error = !p.ok && p.reason === "invalid"
    ? "wtHintUnreadable"
    : ambiguous
      ? "wtErrPickOption"
      : minutes !== null && minutes > MAX_DAY_MINUTES
        ? "errWorktimeDurationTooLong"
        : null;
  const ready = minutes !== null && minutes > 0 && !error;

  const submit = async () => {
    setTried(true);
    if (!ready || minutes === null) return;
    setBusy(true);
    setServerError(null);
    const res = await onSubmit(minutes);
    setBusy(false);
    if (res === null) onClose();
    else if (res !== false) setServerError(res);
  };

  return (
    <WtModal title={t("wtTemplateTitle")} onClose={onClose}>
      <p className="mb-3 text-xs text-muted-foreground">{t("wtTemplateHint")}</p>
      <label className="block max-w-48 text-xs text-muted-foreground">
        {t("wtTemplateHours")}
        <input
          value={hours}
          autoFocus
          inputMode="decimal"
          autoComplete="off"
          onChange={(e) => {
            setHours(e.target.value);
            setChoice(null);
            setServerError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            }
          }}
          aria-invalid={Boolean(error) || undefined}
          className={`mt-0.5 min-h-11 w-full rounded-lg border bg-card px-2 text-base tabular-nums text-foreground outline-none ring-blue-500 focus:ring-2 ${
            error && error !== "wtErrPickOption" ? "border-danger" : "border-border"
          }`}
        />
      </label>
      <div className="mt-0.5 min-h-4 text-[11px]">
        {!p.ok && p.reason === "ambiguous" && p.options ? (
          <span className="flex flex-wrap items-center gap-1">
            <span className="text-warning">{t("wtPickOne")}</span>
            {p.options.map((v) => (
              <button
                key={v}
                type="button"
                tabIndex={-1}
                onClick={() => setChoice(v)}
                className={`rounded-md border px-1.5 py-0.5 font-medium text-foreground ${
                  choice === v ? "border-accent bg-accent/10" : "border-warning/60"
                }`}
              >
                {formatMinutes(v)}
              </button>
            ))}
          </span>
        ) : minutes !== null && !error ? (
          <span className="text-muted-foreground">= {formatMinutes(minutes)}</span>
        ) : null}
      </div>
      {(tried || error === "errWorktimeDurationTooLong" || error === "wtHintUnreadable") && error ? (
        <p role="alert" className="mt-1 text-xs font-medium text-danger">
          {t(error)}
        </p>
      ) : null}
      {serverError ? (
        <p role="alert" className="mt-1 text-xs font-medium text-danger">
          {serverError}
        </p>
      ) : null}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={modalButton}>
          {t("cancel")}
        </button>
        <button type="button" onClick={() => void submit()} disabled={busy || !ready} className={modalPrimary}>
          {busy ? "…" : t("wtTemplateApply")}
        </button>
      </div>
    </WtModal>
  );
}
