"use client";

// «Заполнить будни» (§ 6.2 спека): Beginn / Pause / Ende один раз → рабочие дни
// месяца без записей. Разбор — тот же, что у строки дня: «7», «0,5» спрашивает.
import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { EMPTY_DRAFT, readDraft, type DraftField } from "@/lib/worktime/day-input";
import { formatMinutes } from "@/lib/worktime/parse";
import { WtModal, modalButton, modalPrimary } from "./modal";

export interface TemplateValue {
  startsAt: string;
  endsAt: string;
  pauseMinutes: number;
}

export function TemplateDialog({
  month,
  onSubmit,
  onClose,
}: {
  /** «YYYY-MM» — дата, по которой разбирается черновик (любой день месяца). */
  month: string;
  /** Записать. null — готово (закрыть), строка — ошибка (показать в окне), false — отменили причину. */
  onSubmit: (t: TemplateValue) => Promise<string | null | false>;
  onClose: () => void;
}) {
  const { t, tf } = useI18n();
  const [start, setStart] = useState("");
  const [pause, setPause] = useState("");
  const [end, setEnd] = useState("");
  const [choices, setChoices] = useState<Partial<Record<DraftField, number>>>({});
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const r = readDraft(`${month}-01`, { ...EMPTY_DRAFT, start, pause, end }, choices);
  const missing = r.fields.start.status !== "ok" || r.fields.end.status !== "ok";
  const error = r.error ?? (missing ? "wtTemplateNeedTimes" : r.netMinutes !== null && r.netMinutes <= 0 ? "errWorktimeNegativeTime" : null);

  const submit = async () => {
    setTried(true);
    if (error || !r.entry?.startsAt || !r.entry.endsAt) return;
    setBusy(true);
    setServerError(null);
    const res = await onSubmit({ startsAt: r.entry.startsAt, endsAt: r.entry.endsAt, pauseMinutes: r.entry.pauseMinutes ?? 0 });
    setBusy(false);
    if (res === null) onClose();
    else if (res !== false) setServerError(res);
  };

  const field = (key: "start" | "pause" | "end", labelKey: string, value: string, set: (v: string) => void) => {
    const s = r.fields[key];
    return (
      <label className="block min-w-0 text-xs text-muted-foreground">
        {t(labelKey)}
        <input
          value={value}
          autoFocus={key === "start"}
          inputMode="decimal"
          autoComplete="off"
          onChange={(e) => {
            set(e.target.value);
            setChoices((c) => ({ ...c, [key]: undefined }));
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            }
          }}
          className={`mt-0.5 min-h-11 w-full rounded-lg border bg-card px-2 text-base tabular-nums text-foreground outline-none ring-blue-500 focus:ring-2 ${
            s.status === "invalid" ? "border-danger" : "border-border"
          }`}
        />
        <span className="block min-h-4 text-[11px]">
          {s.status === "ok" ? (
            <>= {typeof s.value === "string" ? s.value : tf("wtPauseMin", { n: s.value })}</>
          ) : s.status === "invalid" ? (
            <span className="text-danger">{s.hint === "24" ? t("wtHint2400") : t("wtHintUnreadable")}</span>
          ) : s.status === "ambiguous" ? (
            <span className="flex flex-wrap gap-1">
              {s.options.map((v) => (
                <button
                  key={v}
                  type="button"
                  tabIndex={-1}
                  onClick={() => setChoices((c) => ({ ...c, [key]: v }))}
                  className="rounded-md border border-warning/60 px-1.5 py-0.5 font-medium text-foreground"
                >
                  {tf("wtPauseMin", { n: v })}
                </button>
              ))}
            </span>
          ) : null}
        </span>
      </label>
    );
  };

  return (
    <WtModal title={t("wtTemplateTitle")} onClose={onClose}>
      <p className="mb-3 text-xs text-muted-foreground">{t("wtTemplateHint")}</p>
      <div className="grid grid-cols-3 gap-2">
        {field("start", "wtFieldStart", start, setStart)}
        {field("pause", "wtFieldPause", pause, setPause)}
        {field("end", "wtFieldEnd", end, setEnd)}
      </div>
      {r.netMinutes !== null && r.netMinutes > 0 && !r.error ? (
        <p className="mt-1 text-sm">{tf("wtTemplateNet", { h: formatMinutes(r.netMinutes) })}</p>
      ) : null}
      {tried && error ? (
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
        <button type="button" onClick={() => void submit()} disabled={busy} className={modalPrimary}>
          {busy ? "…" : t("wtTemplateApply")}
        </button>
      </div>
    </WtModal>
  );
}
