"use client";

// Блок «Оплата» сотрудника за месяц (§ 6.4, § 8 спека): история ставок и окладов
// (отменённые зачёркнуты, с причиной), добавить, отменить с причиной; брутто и дата
// выплаты месяца. Ставка только дописывается: ошибся датой или видом — отменить запись
// с причиной и внести верную (§ 9 «Ошибся»). У провайдера (маска) — «скрыто для поддержки».
import { useState } from "react";
import { addPayTerms, saveEmployeeMonth, voidPayTerms } from "@/lib/actions/worktime";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { formatDate } from "@/lib/i18n/datetime";
import { formatCents, formatIsoDate } from "@/lib/worktime/finding-text";
import { parseAmountCents } from "@/lib/worktime/money";
import { payTermFor } from "@/lib/worktime/rates";
import type { PayTermView } from "@/lib/worktime/view";
import type { AskOptions, WriteResult } from "./use-worktime-write";
import { DateField } from "@/components/ui/date-field";

const fieldClass =
  "mt-0.5 min-h-11 w-full rounded-lg border border-border bg-card px-2 text-base text-foreground outline-none ring-blue-500 focus:ring-2 disabled:opacity-60";
const smallButton =
  "min-h-9 rounded-lg border border-border px-2.5 text-xs font-medium hover:bg-muted disabled:opacity-50";

export function PayBlock({
  employeeId,
  month,
  masked,
  payTerms,
  grossCents,
  paidOn,
  companyPaidOn,
  timezone,
  canEdit,
  run,
  ask,
  refresh,
}: {
  employeeId: string;
  month: string;
  masked: boolean;
  payTerms: PayTermView[] | null;
  grossCents: number | null;
  /** Дата выплаты сотрудника (если отличается от фирмы). */
  paidOn: string | null;
  companyPaidOn: string | null;
  timezone: string | null;
  canEdit: boolean;
  run: <T>(fn: (reason?: string) => Promise<T>) => Promise<WriteResult<T>>;
  ask: (o: AskOptions) => Promise<string | null>;
  refresh: () => void;
}) {
  const { t, tf, tError, locale } = useI18n();
  const [adding, setAdding] = useState(false);
  const [validFrom, setValidFrom] = useState(`${month}-01`);
  const [kind, setKind] = useState<"hourly" | "monthly">("hourly");
  const [amount, setAmount] = useState("");
  const [gross, setGross] = useState(grossText(grossCents));
  const [paid, setPaid] = useState(paidOn ?? "");
  /** Брутто и дата с сервера, с которыми сверены поля. */
  const [base, setBase] = useState({ grossCents, paidOn });
  // Сервер прислал другие значения: поле, которое человек не трогал, берёт новое;
  // набранное и не сохранённое — остаётся. Сообщение «Сохранено» при этом не гаснет.
  if (base.grossCents !== grossCents || base.paidOn !== paidOn) {
    const g = gross.trim() === "" ? null : parseAmountCents(gross.trim());
    if (g === base.grossCents || g === grossCents) setGross(grossText(grossCents));
    if ((paid || null) === base.paidOn || (paid || null) === paidOn) setPaid(paidOn ?? "");
    setBase({ grossCents, paidOn });
  }
  const [busy, setBusy] = useState(false);
  // Сообщение — рядом с блоком: плашка вверху страницы отсюда не видна.
  const [msg, setMsg] = useState<{ tone: "ok" | "warn" | "bad"; text: string } | null>(null);
  const notify = (tone: "ok" | "warn" | "bad", text: string) => {
    setMsg({ tone, text });
  };

  if (masked || payTerms === null) {
    return (
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <h2 className="text-base font-semibold">{t("wtPayTitle")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("wtPayMasked")}</p>
      </section>
    );
  }

  const current = payTermFor(month, payTerms);
  const amountCents = parseAmountCents(amount);
  const grossTrim = gross.trim();
  const grossParsed = grossTrim === "" ? null : parseAmountCents(grossTrim);
  const grossBad = grossTrim !== "" && grossParsed === null;
  const monthDirty = grossParsed !== grossCents || (paid || null) !== paidOn;
  const sorted = [...payTerms].sort((a, b) => (b.validFrom + b.createdAt).localeCompare(a.validFrom + a.createdAt));

  const add = async () => {
    if (amountCents === null || amountCents <= 0 || !validFrom) {
      notify("bad", t("wtPayBadAmount"));
      return;
    }
    setBusy(true);
    try {
      await addPayTerms(employeeId, { validFrom, kind, amountCents });
      setAdding(false);
      setAmount("");
      notify("ok", t("wtPayAdded"));
      refresh();
    } catch (e) {
      notify("bad", tError(errorCode(e) ?? "error"));
    } finally {
      setBusy(false);
    }
  };

  const voidTerm = async (term: PayTermView) => {
    const reason = await ask({
      title: t("wtPayVoidTitle"),
      hint: t("wtPayVoidHint"),
      required: true,
      confirmLabel: t("wtPayVoidConfirm"),
    });
    if (reason === null) return;
    try {
      await voidPayTerms(term.id, reason);
      notify("ok", t("wtPayVoidedDone"));
      refresh();
    } catch (e) {
      notify("bad", tError(errorCode(e) ?? "error"));
    }
  };

  const saveMonth = async () => {
    if (grossBad) {
      notify("bad", t("wtPayBadAmount"));
      return;
    }
    const fields: { grossCents?: number | null; paidOn?: string | null } = {};
    if (grossParsed !== grossCents) fields.grossCents = grossParsed;
    if ((paid || null) !== paidOn) fields.paidOn = paid || null;
    setBusy(true);
    const res = await run((reason) => saveEmployeeMonth(employeeId, month, fields, reason));
    setBusy(false);
    if (res.ok) {
      notify("ok", t("wtSaved"));
      refresh();
    } else if ("error" in res) notify("bad", tError(res.error));
  };

  const termText = (p: PayTermView) =>
    tf(p.kind === "monthly" ? "wtPayMonthlyLine" : "wtPayHourlyLine", {
      amount: formatCents(p.amountCents, locale),
      date: formatIsoDate(p.validFrom, locale),
    });

  return (
    <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <h2 className="text-base font-semibold">{t("wtPayTitle")}</h2>
      {msg ? (
        <p role="status" className={`text-xs font-medium ${msg.tone === "bad" ? "text-danger" : msg.tone === "warn" ? "text-warning" : "text-success"}`}>
          {msg.text}
        </p>
      ) : null}

      <div>
        <h3 className="text-sm font-medium">{t("wtPayTerms")}</h3>
        {sorted.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">{t("wtPayNone")}</p>
        ) : (
          <ul className="mt-1 space-y-1.5">
            {sorted.map((p) => (
              <li key={p.id} className="flex items-start justify-between gap-2 text-sm">
                <div className="min-w-0">
                  <p className={p.voidedAt ? "text-muted-foreground line-through" : ""}>{termText(p)}</p>
                  {p.voidedAt ? (
                    <p className="text-xs text-muted-foreground">
                      {tf("wtPayVoidedOn", { date: formatDate(p.voidedAt, timezone, locale), reason: p.voidReason ?? "—" })}
                    </p>
                  ) : current?.id === p.id ? (
                    <p className="text-xs text-success">{t("wtPayCurrent")}</p>
                  ) : null}
                </div>
                {!p.voidedAt && canEdit ? (
                  <button type="button" onClick={() => void voidTerm(p)} className={smallButton}>
                    {t("wtPayVoid")}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {canEdit && !adding ? (
          <button type="button" onClick={() => setAdding(true)} className={`${smallButton} mt-2`}>
            {t("wtPayAdd")}
          </button>
        ) : null}
        {canEdit && adding ? (
          <div className="mt-2 grid grid-cols-1 gap-2 rounded-xl border border-border p-2 sm:grid-cols-3">
            <label className="block text-xs text-muted-foreground">
              {t("wtPayValidFrom")}
              <DateField value={validFrom} onChange={(e) => setValidFrom(e.target.value)} className={fieldClass} />
            </label>
            <label className="block text-xs text-muted-foreground">
              {t("wtPayKind")}
              <select value={kind} onChange={(e) => setKind(e.target.value as "hourly" | "monthly")} className={fieldClass}>
                <option value="hourly">{t("wtPayHourly")}</option>
                <option value="monthly">{t("wtPayMonthly")}</option>
              </select>
            </label>
            <label className="block text-xs text-muted-foreground">
              {kind === "hourly" ? t("wtPayAmountHourly") : t("wtPayAmountMonthly")}
              <input
                value={amount}
                inputMode="decimal"
                autoComplete="off"
                onChange={(e) => setAmount(e.target.value)}
                className={fieldClass}
              />
              <span className="block min-h-4 text-[11px]">
                {amount.trim() === "" ? null : amountCents === null ? (
                  <span className="text-danger">{t("wtPayBadAmount")}</span>
                ) : (
                  <>= {formatCents(amountCents, locale)}</>
                )}
              </span>
            </label>
            <div className="flex justify-end gap-2 sm:col-span-3">
              <button type="button" onClick={() => setAdding(false)} className={smallButton}>
                {t("cancel")}
              </button>
              <button type="button" disabled={busy} onClick={() => void add()} className={`${smallButton} bg-accent text-accent-foreground`}>
                {t("save")}
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-2 border-t border-border pt-3 sm:grid-cols-2">
        <label className="block text-xs text-muted-foreground">
          {t("wtPayGross")}
          <input
            value={gross}
            inputMode="decimal"
            autoComplete="off"
            disabled={!canEdit}
            onChange={(e) => setGross(e.target.value)}
            className={`${fieldClass} ${grossBad ? "border-danger" : ""}`}
          />
          <span className="block min-h-4 text-[11px]">
            {grossBad ? (
              <span className="text-danger">{t("wtPayBadAmount")}</span>
            ) : grossParsed !== null && grossParsed !== grossCents ? (
              <>= {formatCents(grossParsed, locale)}</>
            ) : null}
          </span>
        </label>
        <label className="block text-xs text-muted-foreground">
          {t("wtPayPaidOn")}
          <DateField value={paid} disabled={!canEdit} onChange={(e) => setPaid(e.target.value)} className={fieldClass} />
          <span className="block min-h-4 text-[11px]">
            {companyPaidOn ? tf("wtPayCompanyPaidOn", { date: formatIsoDate(companyPaidOn, locale) }) : t("wtPayPaidOnHint")}
          </span>
        </label>
        <p className="text-[11px] leading-snug text-muted-foreground sm:col-span-2">{t("wtGrossHint")}</p>
        {canEdit ? (
          <div className="sm:col-span-2">
            <button type="button" disabled={busy || !monthDirty} onClick={() => void saveMonth()} className={smallButton}>
              {t("save")}
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

/** Центы → «2500,00» для поля ввода (без знака валюты и разрядов: так его читает parseAmountCents). */
function grossText(cents: number | null): string {
  return cents === null ? "" : (cents / 100).toFixed(2).replace(".", ",");
}
