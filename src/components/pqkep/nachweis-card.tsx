// src/components/pqkep/nachweis-card.tsx — одна карточка справки в реестре Nachweise
// (/pqkep/documents): имя+цикл+бейдж, свежайшая(-ие) запись(-и) по label, история
// прежних версий (delete только admin) и форма загрузки. Серверный компонент —
// сами server actions вызываются напрямую из <form action={...}>.
import { Input, Label } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { t, type Locale } from "@/lib/i18n/messages";
import { addPqDocument, deletePqDocument } from "@/lib/actions/pqkep";
import { NACHWEIS_RULES, nachweisStatus, nachweisValidUntil, type NachweisStatus } from "@/lib/pqkep/nachweise";
import type { PqDocument, PqDocumentType } from "@/types/database";

const DOC_NAME_KEY: Record<PqDocumentType, string> = {
  handelsregister: "pqDocHandelsregister",
  gewerbeanmeldung: "pqDocGewerbeanmeldung",
  bnetza: "pqDocBnetza",
  ihk: "pqDocIhk",
  finanzamt: "pqDocFinanzamt",
  krankenkasse: "pqDocKrankenkasse",
  bg_verkehr: "pqDocBgVerkehr",
  gzr: "pqDocGzr",
  eigenerklaerungen: "pqDocEigenerklaerungen",
  gueterkraft_lizenz: "pqDocGueterkraft",
};

const CYCLE_KEY = {
  quarterly: "pqCycleQuarterly",
  yearly: "pqCycleYearly",
  on_change: "pqCycleOnChange",
  until_expiry: "pqCycleUntilExpiry",
} as const;

const STATUS_BADGE: Record<NachweisStatus, string> = {
  ok: "bg-success/15 text-success",
  expiring: "bg-warning/15 text-warning",
  expired: "bg-danger/15 text-danger",
  missing: "bg-danger/15 text-danger",
  not_required: "bg-muted text-muted-foreground",
};

const STATUS_LABEL_KEY: Record<NachweisStatus, string> = {
  ok: "pqStOk",
  expiring: "pqStExpiring",
  expired: "pqStExpired",
  missing: "pqStMissing",
  not_required: "pqStNotRequired",
};

// Приоритет для сведения статусов нескольких (label-)записей одного типа
// (Krankenkasse — несколько касс) в один общий бейдж карточки: худший побеждает.
const STATUS_PRIORITY: Record<NachweisStatus, number> = {
  expired: 4,
  missing: 3,
  expiring: 2,
  ok: 1,
  not_required: 0,
};

function worstStatus(list: NachweisStatus[]): NachweisStatus {
  return list.reduce<NachweisStatus>(
    (worst, s) => (STATUS_PRIORITY[s] > STATUS_PRIORITY[worst] ? s : worst),
    "not_required",
  );
}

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
  // одновременно, остальные типы — один label = "".
  const latestByLabel = new Map<string, PqDocument>();
  for (const e of entries) {
    const key = e.label ?? "";
    if (!latestByLabel.has(key)) latestByLabel.set(key, e);
  }
  const latestList = [...latestByLabel.values()];
  const historyList = entries.filter((e) => latestByLabel.get(e.label ?? "") !== e);

  const cardStatus =
    latestList.length === 0
      ? nachweisStatus(null, today, required)
      : worstStatus(latestList.map((e) => nachweisStatus(e, today, required)));

  return (
    <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">{t(locale, DOC_NAME_KEY[docType])}</p>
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
                    {t(locale, "pqDocIssuedOn")}: {doc.issued_on}
                  </p>
                  {url && (
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="shrink-0 text-xs font-medium text-accent hover:underline"
                    >
                      {t(locale, "pqDocOpenFile")}
                    </a>
                  )}
                </div>
                {validUntil && (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {t(locale, "pqDocValidUntilLabel")}: {validUntil}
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
            {t(locale, "pqDocHistory")} ({historyList.length})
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
                        {t(locale, "pqDocOpenFile")}
                      </a>
                    )}
                    {isAdmin && (
                      <form action={remove}>
                        <button type="submit" className="text-xs text-muted-foreground hover:text-red-600">
                          ✕ {t(locale, "pqDocDelete")}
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
              <Label htmlFor={`issued-${docType}`}>{t(locale, "pqDocIssuedOn")}</Label>
              <Input id={`issued-${docType}`} name="issued_on" type="date" required />
            </div>
            {showValidUntil && (
              <div>
                <Label htmlFor={`valid-${docType}`}>{t(locale, "pqDocValidUntilLabel")}</Label>
                {/* Для until_expiry-типов дата обязательна: без неё цикл
                    истечения молча отключается (status ok навсегда). */}
                <Input id={`valid-${docType}`} name="valid_until" type="date" required />
              </div>
            )}
          </div>
          {showLabel && (
            <div>
              <Label htmlFor={`label-${docType}`}>{t(locale, "pqDocKkLabel")}</Label>
              <Input id={`label-${docType}`} name="label" />
            </div>
          )}
          <div>
            <Label htmlFor={`note-${docType}`}>{t(locale, "note")}</Label>
            <Input id={`note-${docType}`} name="note" />
          </div>
          <div>
            <Label htmlFor={`file-${docType}`}>{t(locale, "pqDocFileLabel")}</Label>
            <input
              id={`file-${docType}`}
              type="file"
              name="file"
              accept="application/pdf,image/*"
              className="block w-full text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-xs file:font-medium"
            />
          </div>
          <SubmitButton variant="secondary" className="w-full">
            {t(locale, "pqDocUpload")}
          </SubmitButton>
        </form>
      )}
    </section>
  );
}
