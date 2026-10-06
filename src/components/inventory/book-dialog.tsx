// Приход / Расход / Поправить остаток у вещи по количеству (спек 6.2).
// Поправка — это новый остаток и обязательная причина; приход и расход — число
// и деловая дата (бумагу привезли 28.12, внесли 05.01 — дата 28.12).
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { localToday } from "@/lib/i18n/local-date";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { bookQuantity } from "@/lib/actions/inventory";
import { formatQty, INV_UNIT_KEY } from "@/lib/inventory/labels";
import { bookingCheck } from "@/lib/inventory/logic";
import { SheetSubmit, sheetField, sheetLabel } from "@/components/inventory/sheet-parts";
import type { ItemUnit } from "@/types/inventory";

export type BookKind = "in" | "out" | "correct";

function parseNum(v: string): number {
  const s = v.trim().replace(/\s/g, "").replace(",", ".");
  return /^\d*\.?\d+$/.test(s) ? Number(s) : Number.NaN;
}

export function BookDialog({
  itemId,
  basePath,
  initialKind,
  quantity,
  unit,
}: {
  itemId: string;
  basePath: string;
  initialKind: BookKind;
  /** Остаток сейчас. */
  quantity: number;
  unit: ItemUnit;
}) {
  const { t, tf, tError, locale } = useI18n();
  const router = useRouter();
  const [pending, start] = useGuardedSubmit();
  const [kind, setKind] = useState<BookKind>(initialKind);
  const [qty, setQty] = useState("");
  const [day, setDay] = useState(localToday);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const unitLabel = t(INV_UNIT_KEY[unit]);

  const n = parseNum(qty);
  // То же правило, что у базы: расход больше остатка кнопка не отправляет.
  const check = bookingCheck(kind, quantity, n);
  const after = Number.isFinite(n) ? (kind === "in" ? quantity + n : kind === "out" ? quantity - n : n) : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (check.error) {
      setError(t(check.error));
      return;
    }
    if (kind === "correct" && !note.trim()) {
      setError(t("invErrReasonMissing"));
      return;
    }
    setError(null);
    start(async () => {
      try {
        await bookQuantity(itemId, kind, n, day || null, note.trim() || null);
        router.replace(basePath, { scroll: false });
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  const tab = (active: boolean) =>
    `flex-1 rounded-full px-2 py-2.5 text-center text-sm font-semibold transition ${
      active ? "bg-accent text-accent-foreground" : "text-muted-foreground"
    }`;
  const label = kind === "in" ? t("invActBookIn") : kind === "out" ? t("invActBookOut") : t("invActCorrect");

  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {tf("invBalanceNow", { qty: `${formatQty(quantity, locale)} ${unitLabel}` })}
      </p>
      <div className="flex gap-1 rounded-full bg-muted/60 p-1">
        {(["in", "out", "correct"] as const).map((k) => (
          <button key={k} type="button" onClick={() => setKind(k)} className={tab(kind === k)}>
            {k === "in" ? t("invActBookIn") : k === "out" ? t("invActBookOut") : t("invActCorrect")}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className={sheetLabel}>
          {kind === "correct" ? t("invNewBalance") : t("invQuantity")}
          <input
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            inputMode="decimal"
            className={sheetField}
            required
            autoFocus
          />
        </label>
        <label className={sheetLabel}>
          {t("invOccurredOn")}
          <input type="date" value={day} max={localToday()} onChange={(e) => setDay(e.target.value)} className={sheetField} />
        </label>
      </div>
      {after != null && (
        <p className={`text-xs ${after < 0 ? "text-danger" : "text-muted-foreground"}`}>
          {tf("invBalanceAfter", { qty: `${formatQty(after, locale)} ${unitLabel}` })}
          {after < 0 && <> · {t("invErrQuantityNegative")}</>}
        </p>
      )}
      <label className={sheetLabel}>
        {kind === "correct" ? t("invCorrectReason") : t("note")}
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={kind === "correct" ? 500 : 1000}
          placeholder={kind === "correct" ? t("invCorrectReasonPlaceholder") : undefined}
          className={sheetField}
          required={kind === "correct"}
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <SheetSubmit pending={pending} label={label} disabled={check.error === "invErrQuantityNegative"} />
    </form>
  );
}
