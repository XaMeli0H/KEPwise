// src/components/pqkep/nachweis-card.tsx — одна карточка справки в реестре Nachweise
// (/pqkep/documents): имя+цикл+бейдж, свежайшая(-ие) запись(-и) по label, история
// прежних версий (delete только admin) и форма загрузки. Серверный компонент —
// сами server actions вызываются напрямую из <form action={...}>.
import { Input, Label } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { t, type Locale } from "@/lib/i18n/messages";
import { addPqDocument, deletePqDocument } from "@/lib/actions/pqkep";
import {
  NACHWEIS_RULES,
  PQ_DOC_NAME_KEY,
  latestByTypeAndLabel,
  nachweisStatus,
  nachweisValidUntil,
  worstNachweisStatus,
  type NachweisStatus,
} from "@/lib/pqkep/nachweise";
import type { PqDocument, PqDocumentType } from "@/types/database";

const CYCLE_KEY = {
  quarterly: "maCycleQuarterly",
  yearly: "maCycleYearly",
  on_change: "maCycleOnChange",
  until_expiry: "maCycleUntilExpiry",
} as const;

const STATUS_BADGE: Record<NachweisStatus, string> = {
  ok: "bg-success/15 text-success",
  expiring: "bg-warning/15 text-warning",
  expired: "bg-danger/15 text-danger",
  missing: "bg-danger/15 text-danger",
  not_required: "bg-muted text-muted-foreground",
};

const STATUS_LABEL_KEY: Record<NachweisStatus, string> = {
  ok: "maStOk",
  expiring: "maStExpiring",
  expired: "maStExpired",
  missing: "maStMissing",
  not_required: "maStNotRequired",
};

export function NachweisCard({
  locale,
  docType,
  entries,
  required,
  today,
  signedUrls,
  showValidUntil,
  showLabel,
  canEdit,
  isAdmin,
}: {
  locale: Locale;
  docType: PqDocumentType;
  /** Все записи организации этого doc_type, свежие первыми (issued_on desc, created_at desc). */
  entries: PqDocument[];
  required: boolean;
  today: string;
  signedUrls: Map<string, string>;
  showValidUntil: boolean;
  showLabel: boolean;
  canEdit: boolean;
  isAdmin: boolean;
}) {
  // Свежайшая запись на (тип, label) — Krankenkasse может иметь несколько касс
  // одновременно, остальные типы — один label = "". entries уже отфильтрованы
  // по единственному docType, так что ключ latestByTypeAndLabel вырождается
  // в дедуп по label ровно как раньше.
  const latestByLabel = latestByTypeAndLabel(entries);
  const latestList = [...latestByLabel.values()];
  const historyList = entries.filter((e) => latestByLabel.get(`${e.doc_type}:${e.label ?? ""}`) !== e);

  const cardStatus =
    latestList.length === 0
      ? nachweisStatus(null, today, required)
      : worstNachweisStatus(latestList.map((e) => nachweisStatus(e, today, required)));

  return (
    <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">{t(locale, PQ_DOC_NAME_KEY[docType])}</p>
          <p className="text-xs text-muted-foreground">
            {t(locale, CYCLE_KEY[NACHWEIS_RULES[docType].cycle])}
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${STATUS_BADGE[cardStatus]}`}>
          {t(locale, STATUS_LABEL_KEY[cardStatus])}
        </span>
      </div>

      {latestList.length === 0 ? (
        <p className="text-sm text-muted-foreground">—</p>
      ) : (
        <ul className="space-y-2">
          {latestList.map((doc) => {
            const validUntil = nachweisValidUntil(doc);
            const url = doc.file_path ? signedUrls.get(doc.file_path) : null;
            return (
              <li key={doc.id} className="rounded-xl border border-border p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <p className="min-w-0 truncate">
                    {doc.label && <span className="font-medium">{doc.label}</span>}
                    {doc.label && " · "}
                    {t(locale, "maDocIssuedOn")}: {doc.issued_on}
                  </p>
                  {url && (
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 text-xs font-medium text-accent hover:underline"
                    >
                      {t(locale, "maDocOpenFile")}
                    </a>
                  )}
                </div>
                {validUntil && (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {t(locale, "maDocValidUntilLabel")}: {validUntil}
                  </p>
                )}
                {doc.note && <p className="mt-1 text-xs text-muted-foreground">{doc.note}</p>}
              </li>
            );
          })}
        </ul>
      )}

      {historyList.length > 0 && (
        <details className="rounded-xl border border-border p-2 text-sm">
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
            {t(locale, "maDocHistory")} ({historyList.length})
          </summary>
          <ul className="mt-2 space-y-2">
            {historyList.map((doc) => {
              const url = doc.file_path ? signedUrls.get(doc.file_path) : null;
              async function remove() {
                "use server";
                await deletePqDocument({ id: doc.id });
              }
              return (
                <li
                  key={doc.id}
                  className="flex items-center justify-between gap-2 border-t border-border pt-2 first:border-t-0 first:pt-0"
                >
                  <p className="min-w-0 truncate text-xs">
                    {doc.label ? `${doc.label} · ` : ""}
                    {doc.issued_on}
                  </p>
                  <div className="flex shrink-0 items-center gap-2">
                    {url && (
                      <a
                        href={url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-medium text-accent hover:underline"
                      >
                        {t(locale, "maDocOpenFile")}
                      </a>
                    )}
                    {isAdmin && (
                      <form action={remove}>
                        <button type="submit" className="text-xs text-muted-foreground hover:text-red-600">
                          ✕ {t(locale, "maDocDelete")}
                        </button>
                      </form>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </details>
      )}

      {canEdit && (
        <form action={addPqDocument} className="space-y-2 border-t border-border pt-3">
          <input type="hidden" name="doc_type" value={docType} />
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor={`issued-${docType}`}>{t(locale, "maDocIssuedOn")}</Label>
              <Input id={`issued-${docType}`} name="issued_on" type="date" required />
            </div>
            {showValidUntil && (
              <div>
                <Label htmlFor={`valid-${docType}`}>{t(locale, "maDocValidUntilLabel")}</Label>
                {/* Для until_expiry-типов дата обязательна: без неё цикл
                    истечения молча отключается (status ok навсегда). */}
                <Input id={`valid-${docType}`} name="valid_until" type="date" required />
              </div>
            )}
          </div>
          {showLabel && (
            <div>
              <Label htmlFor={`label-${docType}`}>{t(locale, "maDocKkLabel")}</Label>
              <Input id={`label-${docType}`} name="label" />
            </div>
          )}
          <div>
            <Label htmlFor={`note-${docType}`}>{t(locale, "note")}</Label>
            <Input id={`note-${docType}`} name="note" />
          </div>
          <div>
            <Label htmlFor={`file-${docType}`}>{t(locale, "maDocFileLabel")}</Label>
            <input
              id={`file-${docType}`}
              type="file"
              name="file"
              accept="application/pdf,image/*"
              className="block w-full text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-xs file:font-medium"
            />
          </div>
          <SubmitButton variant="secondary" className="w-full">
            {t(locale, "maDocUpload")}
          </SubmitButton>
        </form>
      )}
    </section>
  );
}
