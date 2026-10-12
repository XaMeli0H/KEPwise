"use client";

import { useState, useTransition } from "react";
import { addMinimumWageRate, voidMinimumWageRate } from "@/lib/actions/platform-minimum-wage";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { isFirstOfMonth, isIsoDate, parseEuroCents } from "@/lib/worktime/rate-input";
import { DateField } from "@/components/ui/date-field";

export interface RateRow {
  id: string;
  validFromLabel: string;
  wageLabel: string;
  minijobLabel: string;
  source: string;
  voided: { atLabel: string; reason: string } | null;
  active: boolean;
}

const inputCls = "min-h-10 w-full rounded-lg border border-border bg-card px-2 text-sm";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

export function MinimumWageSection({ rows, nextYear }: { rows: RateRow[]; nextYear: number }) {
  const { t, tf, tError } = useI18n();
  const [pending, start] = useTransition();
  const [validFrom, setValidFrom] = useState(`${nextYear}-01-01`);
  const [wage, setWage] = useState("");
  const [minijob, setMinijob] = useState("");
  const [source, setSource] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [voidId, setVoidId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [voidError, setVoidError] = useState<string | null>(null);

  function add() {
    setError(null);
    const wageCents = parseEuroCents(wage);
    const minijobLimitCents = parseEuroCents(minijob);
    if (!validFrom || wageCents === null || minijobLimitCents === null) {
      setError(tError("errWageRateInvalid"));
      return;
    }
    // Месяц учёта считается по ставке на 1-е число: ставка «с 15-го» пропала бы на месяц.
    if (isIsoDate(validFrom) && !isFirstOfMonth(validFrom)) {
      setError(tError("errWageRateFirstOfMonth"));
      return;
    }
    start(async () => {
      try {
        await addMinimumWageRate({ validFrom, wageCents, minijobLimitCents, source });
        setWage("");
        setMinijob("");
        setSource("");
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  }

  function voidRate(id: string) {
    setVoidError(null);
    if (!reason.trim()) {
      setVoidError(tError("errReasonRequired"));
      return;
    }
    start(async () => {
      try {
        await voidMinimumWageRate(id, reason);
        setVoidId(null);
        setReason("");
      } catch (e) {
        setVoidError(tError(errorCode(e)));
      }
    });
  }

  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <h2 className="text-sm font-semibold">{t("minWageAddTitle")}</h2>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t("minWageValidFrom")}>
            <DateField value={validFrom} onChange={(e) => setValidFrom(e.target.value)} className={inputCls} />
          </Field>
          <Field label={t("minWageWage")}>
            <input inputMode="decimal" value={wage} onChange={(e) => setWage(e.target.value)} placeholder="13,90" className={inputCls} />
          </Field>
          <Field label={t("minWageMinijob")}>
            <input inputMode="decimal" value={minijob} onChange={(e) => setMinijob(e.target.value)} placeholder="603" className={inputCls} />
          </Field>
          <Field label={t("minWageSource")}>
            <input value={source} onChange={(e) => setSource(e.target.value)} maxLength={500} className={inputCls} />
          </Field>
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
        <button
          type="button"
          disabled={pending || !wage.trim() || !minijob.trim()}
          onClick={add}
          className="mt-3 min-h-11 w-full rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
        >
          {t("minWageSave")}
        </button>
      </section>

      <section className="space-y-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("minWageHistory")}</h2>
        {rows.length === 0 ? (
          <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{t("minWageEmpty")}</p>
        ) : (
          <ul className="space-y-2">
            {rows.map((r) => (
              <li key={r.id} className={`rounded-2xl bg-card p-3 shadow-sm ${r.voided ? "opacity-60" : ""}`}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <span className={`text-sm font-semibold tabular-nums ${r.voided ? "line-through" : ""}`}>{r.validFromLabel}</span>
                  <span className={`text-sm tabular-nums ${r.voided ? "line-through" : ""}`}>
                    {r.wageLabel} · {r.minijobLabel}
                  </span>
                </div>
                {r.active && <p className="mt-1 text-xs font-medium text-success">{t("minWageActive")}</p>}
                {r.source && <p className="mt-1 break-all text-xs text-muted-foreground">{r.source}</p>}
                {r.voided && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {tf("minWageVoidedAt", { date: r.voided.atLabel, reason: r.voided.reason })}
                  </p>
                )}
                {!r.voided && voidId !== r.id && (
                  <button
                    type="button"
                    onClick={() => {
                      setVoidId(r.id);
                      setReason("");
                      setVoidError(null);
                    }}
                    className="mt-2 min-h-9 text-xs font-medium text-danger hover:underline"
                  >
                    {t("minWageVoid")}
                  </button>
                )}
                {!r.voided && voidId === r.id && (
                  <div className="mt-2 space-y-2">
                    <input
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      maxLength={500}
                      placeholder={t("minWageVoidReason")}
                      aria-label={t("minWageVoidReason")}
                      className={inputCls}
                      autoFocus
                    />
                    {voidError && <p role="alert" className="text-sm text-danger">{voidError}</p>}
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => voidRate(r.id)}
                        className="min-h-10 flex-1 rounded-xl bg-danger px-3 text-sm font-medium text-white disabled:opacity-50"
                      >
                        {t("minWageVoid")}
                      </button>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => setVoidId(null)}
                        className="min-h-10 rounded-xl bg-muted px-4 text-sm font-medium"
                      >
                        {t("cancel")}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
