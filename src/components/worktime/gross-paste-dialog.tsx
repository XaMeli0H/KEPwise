"use client";

// «Брутто из Excel» (§ 6.4 спека): два столбца из Excel → предпросмотр сопоставления →
// «Записать N». Разбор — чистая parseGrossPaste на клиенте, по сотрудникам месяца: что
// не опознано, видно сразу с причиной, а не после записи. Результат записи — «сохранено X,
// без изменений Y» и список отказов по людям (переехал, удалён) с причинами словами.
import { useMemo, useState } from "react";
import { applyGrossPaste } from "@/lib/actions/worktime";
import { ActionError } from "@/lib/actions/action-error";
import { useI18n } from "@/lib/i18n/context";
import { formatCents } from "@/lib/worktime/finding-text";
import { parseGrossPaste, type PasteReason } from "@/lib/worktime/gross-paste";
import { WtModal, modalButton, modalPrimary } from "./modal";
import type { WriteResult } from "./use-worktime-write";

export interface GrossMember {
  id: string;
  name: string;
  code: string | null;
  /** Уже внесённое брутто месяца — предпросмотр показывает «было», если сумма меняется. */
  grossCents: number | null;
}

type Applied = Awaited<ReturnType<typeof applyGrossPaste>>;

const REASON_KEY: Record<PasteReason, string> = {
  no_employee: "wtGpReasonNoEmployee",
  bad_amount: "wtGpReasonBadAmount",
  duplicate: "wtGpReasonDuplicate",
};

export function GrossPasteDialog({
  month,
  members,
  masked,
  write,
  onWritten,
  onClose,
}: {
  month: string;
  members: GrossMember[];
  /** Провайдеру брутто не видно — предпросмотр без «было». */
  masked: boolean;
  write: <T>(fn: (reason?: string) => Promise<T>) => Promise<WriteResult<T>>;
  /** Что-то записано — перечитать экран. */
  onWritten: () => void;
  onClose: () => void;
}) {
  const { t, tf, tError, locale } = useI18n();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState<Applied | null>(null);

  const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const preview = useMemo(() => parseGrossPaste(text, members), [text, members]);
  const hasText = text.trim() !== "";

  const apply = async () => {
    if (!preview.matched.length || busy) return;
    setBusy(true);
    setError(null);
    const rows = preview.matched.map((m) => ({ employeeId: m.employeeId, cents: m.cents }));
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
      setApplied(res.value);
      if (res.value.saved > 0) onWritten();
    } else if ("error" in res) setError(tError(res.error));
  };

  if (applied) {
    return (
      <WtModal title={t("wtGpTitle")} onClose={onClose} wide>
        <p role="status" className="text-sm font-medium">
          {tf("wtGpResult", { saved: applied.saved, unchanged: applied.unchanged })}
        </p>
        {applied.failed.length > 0 && (
          <div role="alert" className="mt-3 rounded-xl border border-warning/40 bg-warning/10 p-2.5 text-xs">
            <p className="font-medium">{t("wtGpFailed")}</p>
            <ul className="mt-1 space-y-0.5">
              {applied.failed.map((f) => (
                <li key={f.employeeId}>
                  {byId.get(f.employeeId)?.name ?? "—"}: {tError(f.code)}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="mt-4 flex justify-end">
          <button type="button" onClick={onClose} className={modalPrimary} autoFocus>
            {t("wtCloseNotice")}
          </button>
        </div>
      </WtModal>
    );
  }

  return (
    <WtModal title={t("wtGpTitle")} onClose={onClose} wide>
      <p className="mb-2 text-xs text-muted-foreground">{t("wtGpHint")}</p>
      <textarea
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={5}
        spellCheck={false}
        placeholder={t("wtGpPlaceholder")}
        aria-label={t("wtGpTextLabel")}
        className="w-full rounded-xl border border-border bg-card px-3 py-2 font-mono text-base outline-none ring-blue-500 focus:ring-2"
      />

      {hasText && (
        <div className="mt-3 space-y-3" aria-live="polite">
          {preview.matched.length > 0 && (
            <section>
              <h3 className="text-xs font-semibold">{tf("wtGpMatched", { n: preview.matched.length })}</h3>
              <ul className="mt-1 divide-y divide-border rounded-xl border border-border text-sm">
                {preview.matched.map((m) => {
                  const e = byId.get(m.employeeId);
                  const was = !masked && e?.grossCents != null && e.grossCents !== m.cents ? e.grossCents : null;
                  return (
                    <li key={m.employeeId} className="flex flex-wrap items-baseline justify-between gap-x-3 px-3 py-1.5">
                      <span className="min-w-0">
                        {e?.name ?? "—"}
                        {e?.code ? <span className="text-muted-foreground"> · {e.code}</span> : null}
                      </span>
                      <span className="tabular-nums">
                        {formatCents(m.cents, locale)}
                        {was !== null && (
                          <span className="ml-2 text-xs text-muted-foreground">
                            {tf("wtGpWas", { amount: formatCents(was, locale) })}
                          </span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {preview.unmatched.length > 0 && (
            <section>
              <h3 className="text-xs font-semibold text-danger">{tf("wtGpUnmatched", { n: preview.unmatched.length })}</h3>
              <ul className="mt-1 divide-y divide-border rounded-xl border border-danger/40 text-sm">
                {preview.unmatched.map((u) => (
                  <li key={u.line} className="px-3 py-1.5">
                    <span className="break-words font-mono text-xs">{u.text}</span>
                    <span className="block text-xs text-muted-foreground">
                      {tf("wtGpLine", { n: u.line })}: {t(REASON_KEY[u.reason])}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {error ? (
        <p role="alert" className="mt-2 text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}

      <div className="mt-4 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={modalButton}>
          {t("cancel")}
        </button>
        <button type="button" onClick={() => void apply()} disabled={busy || preview.matched.length === 0} className={modalPrimary}>
          {busy ? "…" : preview.matched.length > 0 ? tf("wtGpApply", { n: preview.matched.length }) : t("wtGpNothing")}
        </button>
      </div>
    </WtModal>
  );
}
