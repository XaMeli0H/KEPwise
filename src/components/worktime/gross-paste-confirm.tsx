"use client";

// Подтверждение вставки столбца брутто на доске месяца (спек § 3.9): «Записать N сумм:
// первый … последний?» и по каждой строке «было → стало» (прежнее брутто или «—»).
// Суммы уже разложены по строкам таблицы (spreadGross); нечитаемая строка блокирует
// запись до исправления в Excel, лишние строки — только предупреждение.
// Отказы по людям (переехал, удалён) — списком с причинами словами.
import { useState } from "react";
import { applyGrossPaste } from "@/lib/actions/worktime";
import { ActionError } from "@/lib/actions/action-error";
import { useI18n } from "@/lib/i18n/context";
import { formatCents } from "@/lib/worktime/finding-text";
import type { SpreadResult } from "@/lib/worktime/gross-column";
import { WtModal, modalButton, modalPrimary } from "./modal";
import type { WriteResult } from "./use-worktime-write";

type Failed = Awaited<ReturnType<typeof applyGrossPaste>>["failed"];

export function GrossPasteConfirm({
  month,
  spread,
  names,
  previous,
  write,
  onWritten,
  onClose,
}: {
  month: string;
  spread: SpreadResult;
  names: ReadonlyMap<string, string>;
  /** Брутто строк сейчас (до вставки); null — не внесено. */
  previous: ReadonlyMap<string, number | null>;
  write: <T>(fn: (reason?: string) => Promise<T>) => Promise<WriteResult<T>>;
  /** Что-то записано — перечитать экран. */
  onWritten: () => void;
  onClose: () => void;
}) {
  const { t, tf, tError, locale } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<Failed | null>(null);
  const { rows, bad, overflow } = spread;
  const name = (id: string) => names.get(id) ?? "—";
  const blocked = bad.length > 0 || rows.length === 0;

  const apply = async () => {
    if (blocked || busy) return;
    setBusy(true);
    setError(null);
    const res = await write(async (reason) => {
      const r = await applyGrossPaste(month, rows, reason);
      // Месяц выгрузили в соседней вкладке: база отказала всем по причине, а мы её не
      // спрашивали. Пусть общий поток спросит и повторит, а не покажет список отказов.
      if (reason === undefined && r.saved === 0 && r.failed.length > 0 && r.failed.every((f) => f.code === "errWorktimeReasonRequired")) {
        throw new ActionError("errWorktimeReasonRequired");
      }
      return r;
    });
    setBusy(false);
    if (res.ok) {
      if (res.value.saved > 0) onWritten();
      if (res.value.failed.length > 0) setFailed(res.value.failed);
      else onClose();
    } else if ("error" in res) setError(tError(res.error));
  };

  if (failed) {
    return (
      <WtModal title={t("wtColGross")} onClose={onClose}>
        <div role="alert" className="rounded-xl border border-warning/40 bg-warning/10 p-2.5 text-xs">
          <p className="font-medium">{t("wtGrossPasteFailed")}</p>
          <ul className="mt-1 space-y-0.5">
            {failed.map((f) => (
              <li key={f.employeeId}>
                {name(f.employeeId)}: {tError(f.code)}
              </li>
            ))}
          </ul>
        </div>
        <div className="mt-4 flex justify-end">
          <button type="button" onClick={onClose} className={modalPrimary} autoFocus>
            {t("wtCloseNotice")}
          </button>
        </div>
      </WtModal>
    );
  }

  return (
    <WtModal title={t("wtColGross")} onClose={onClose}>
      {rows.length > 0 && (
        <>
          <p className="text-sm font-medium">
            {tf("wtGrossPasteConfirm", {
              n: rows.length,
              first: name(rows[0].employeeId),
              last: name(rows[rows.length - 1].employeeId),
            })}
          </p>
          <ul className="mt-2 max-h-60 divide-y divide-border overflow-y-auto rounded-xl border border-border text-sm">
            {rows.map((r) => (
              <li key={r.employeeId} className="flex items-baseline justify-between gap-3 px-3 py-1.5">
                <span className="min-w-0 truncate">{name(r.employeeId)}</span>
                <span className="shrink-0 tabular-nums">
                  <span className="text-muted-foreground">
                    {previous.get(r.employeeId) == null ? "—" : formatCents(previous.get(r.employeeId), locale)}
                  </span>
                  {" → "}
                  <span className="font-medium">{formatCents(r.cents, locale)}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {bad.length > 0 && (
        <p role="alert" className="mt-2 text-xs font-medium text-danger">
          {tf("wtGrossPasteBad", { lines: bad.map((i) => i + 1).join(", ") })}
        </p>
      )}
      {overflow > 0 && <p className="mt-2 text-xs text-warning">{tf("wtGrossPasteOverflow", { n: overflow })}</p>}
      {error ? (
        <p role="alert" className="mt-2 text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={modalButton}>
          {t("cancel")}
        </button>
        <button type="button" onClick={() => void apply()} disabled={blocked || busy} className={modalPrimary} autoFocus={!blocked}>
          {busy ? "…" : t("save")}
        </button>
      </div>
    </WtModal>
  );
}
