"use client";

import { useState, useTransition } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { useI18n } from "@/lib/i18n/context";
import { addSubscriptionCharge, deleteSubscriptionCharge, setSubscriptionChargeStatus } from "@/lib/actions/platform";
import { useConfirm } from "@/components/ui/confirm-dialog";
import type { ChargeStatus, SubscriptionCharge } from "@/types/database";
import { intlLocale } from "@/lib/i18n/datetime";
import { DateField } from "@/components/ui/date-field";

const inputCls = "min-h-9 rounded-lg border border-border bg-card px-2 text-sm";
const STATUSES: ChargeStatus[] = ["paid", "pending", "refunded", "failed"];
const STATUS_KEY: Record<ChargeStatus, string> = {
  paid: "chargeStatusPaid",
  pending: "chargeStatusPending",
  refunded: "chargeStatusRefunded",
  failed: "chargeStatusFailed",
};
const STATUS_COLOR: Record<ChargeStatus, string> = {
  paid: "text-success",
  pending: "text-warning",
  refunded: "text-muted-foreground",
  failed: "text-danger",
};

export function ChargesList({
  orgId,
  charges,
  locale,
}: {
  orgId: string;
  charges: SubscriptionCharge[];
  locale: string;
}) {
  const { t, tError } = useI18n();
  const { confirm, dialog } = useConfirm();
  const [pending, start] = useTransition();
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const [status, setStatus] = useState<ChargeStatus>("paid");
  const [note, setNote] = useState("");

  const euro = (cents: number, cur: string) =>
    (cents / 100).toLocaleString(locale, { style: "currency", currency: cur });
  const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(intlLocale(locale));

  return (
    <details className="mt-3 border-t border-border pt-3">
      {dialog}
      <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
        <AppIcon name="chart" className="inline size-3 -translate-y-px" /> {t("chargesSection")} ({charges.length})
      </summary>

      <div className="mt-2 space-y-2">
        {/* Добавить платёж (вручную) */}
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t("chargeAmount")} (€)
            <input type="number" min={0} step={0.01} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="249" className={`${inputCls} w-24`} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t("chargeDate")}
            <DateField value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t("subStatus")}
            <select value={status} onChange={(e) => setStatus(e.target.value as ChargeStatus)} className={inputCls}>
              {STATUSES.map((st) => (
                <option key={st} value={st}>
                  {t(STATUS_KEY[st])}
                </option>
              ))}
            </select>
          </label>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("chargeNote")} className={`${inputCls} min-w-0 flex-1`} />
          <button
            type="button"
            disabled={pending || !amount}
            onClick={() =>
              start(async () => {
                const r = await addSubscriptionCharge(orgId, {
                  amountCents: Math.round((Number(amount) || 0) * 100),
                  chargedAt: date ? new Date(`${date}T12:00:00.000Z`).toISOString() : null,
                  status,
                  note: note || null,
                });
                if (!r.ok) alert(tError(r.error));
                else {
                  setAmount("");
                  setNote("");
                }
              })
            }
            className="min-h-9 rounded-lg bg-accent px-3 text-xs font-medium text-accent-foreground disabled:opacity-50"
          >
            {t("chargeAdd")}
          </button>
        </div>

        {/* Список */}
        {charges.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("chargeEmpty")}</p>
        ) : (
          <ul className="space-y-1 text-xs">
            {charges.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2">
                <span className="truncate">
                  <span className="tabular-nums">{fmtDate(c.charged_at)}</span> ·{" "}
                  <span className="font-semibold">{euro(c.amount_cents, c.currency)}</span>
                  {c.note ? " · " : ""}
                  {c.note && <span className="text-muted-foreground">{c.note}</span>}
                </span>
                {/* Статус меняется на месте (qa 01.10): «ожидает» → «оплачено» без удаления. */}
                <select
                  value={c.status}
                  disabled={pending}
                  aria-label={t("subStatus")}
                  onChange={(e) => {
                    const next = e.target.value;
                    start(async () => {
                      const r = await setSubscriptionChargeStatus(c.id, next);
                      if (!r.ok) alert(tError(r.error));
                    });
                  }}
                  className={`${inputCls} shrink-0 ${STATUS_COLOR[c.status]}`}
                >
                  {STATUSES.map((st) => (
                    <option key={st} value={st}>{t(STATUS_KEY[st])}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={pending}
                  onClick={async () => {
                    // Удаление — с подтверждением: строку видит и клиент, а вернуть её нечем.
                    if (!(await confirm(t("chargeDeleteConfirm").replace("{sum}", euro(c.amount_cents, c.currency))))) return;
                    start(async () => {
                      const r = await deleteSubscriptionCharge(c.id);
                      if (!r.ok) alert(tError(r.error));
                    });
                  }}
                  className="min-h-9 shrink-0 px-2 text-danger hover:underline disabled:opacity-50"
                  aria-label={t("delete")}
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}
