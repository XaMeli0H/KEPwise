// src/components/marktzugang/nachweis-card.tsx — одна карточка справки в реестре
// Nachweise (/marktzugang/documents): имя+цикл+бейдж, свежайшая запись, копии
// (просмотр+скачивание у каждой, delete только admin) и форма загрузки. Серверный
// компонент — сами server actions вызываются напрямую из <form action={...}>.
import { Input, Label } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { t, type Locale } from "@/lib/i18n/messages";
import { addMaDocument, deleteMaDocument } from "@/lib/actions/marktzugang";
import { downloadUrl, displayFileName } from "@/lib/marktzugang/files";
import {
  NACHWEIS_RULES,
  MA_DOC_NAME_KEY,
  nachweisStatus,
  nachweisValidUntil,
  type NachweisStatus,
} from "@/lib/marktzugang/nachweise";
import type { MaDocument, MaDocumentType } from "@/types/database";

const CYCLE_KEY = {
  quarterly: "maCycleQuarterly",
  yearly: "maCycleYearly",
  on_change: "maCycleOnChange",
  until_expiry: "maCycleUntilExpiry",
} as const;

// Типы, чей срок обновления — конвенция KEPwise, а не требование закона.
// zuverlaessigkeitsnachweis сюда НЕ входит: там двенадцать месяцев — прямая
// норма § 6 Abs. 4 S. 2, подпись про конвенцию была бы неправдой.
const CONVENTION_TYPES: MaDocumentType[] = [
  "schuldnerverzeichnis",
  "finanzamt",
  "gemeindesteueramt",
  "fuehrungszeugnis",
];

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

function FileLinks({ doc, url, locale }: { doc: MaDocument; url: string | null; locale: Locale }) {
  if (!url) return null;
  const name = displayFileName(doc.file_name, doc.file_path, doc.id);
  return (
    <span className="flex shrink-0 items-center gap-3">
      <a href={url} target="_blank" rel="noreferrer" className="text-xs font-medium text-accent hover:underline">
        {t(locale, "maDocOpenFile")}
      </a>
      {/* download= в подписанной ссылке переводит просмотр в скачивание
          под исходным именем; в пути имя санитизировано (см. files.ts). */}
      <a href={downloadUrl(url, name)} className="text-xs font-medium text-accent hover:underline">
        {t(locale, "maDocDownload")}
      </a>
    </span>
  );
}

export function NachweisCard({
  locale,
  docType,
  entries,
  required,
  routeLabelKey,
  today,
  signedUrls,
  showValidUntil,
  canEdit,
  isAdmin,
}: {
  locale: Locale;
  docType: MaDocumentType;
  /** Все записи организации этого doc_type, свежие первыми (issued_on desc, created_at desc). */
  entries: MaDocument[];
  required: boolean;
  /** i18n-ключ маршрута освобождения — показывается только при статусе not_required. */
  routeLabelKey: string;
  today: string;
  signedUrls: Map<string, string>;
  showValidUntil: boolean;
  canEdit: boolean;
  isAdmin: boolean;
}) {
  // На тип теперь всегда одна свежайшая запись, остальные — копии (история версий).
  const [latest, ...copies] = entries;
  const cardStatus = nachweisStatus(latest ?? null, today, required);
  const validUntil = latest ? nachweisValidUntil(latest) : null;
  const latestUrl = latest?.file_path ? signedUrls.get(latest.file_path) ?? null : null;

  return (
    <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">{t(locale, MA_DOC_NAME_KEY[docType])}</p>
          <p className="text-xs text-muted-foreground">
            {t(locale, CYCLE_KEY[NACHWEIS_RULES[docType].cycle])}
          </p>
          {CONVENTION_TYPES.includes(docType) && (
            <p className="text-[11px] text-muted-foreground">{t(locale, "maCycleConvention")}</p>
          )}
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${STATUS_BADGE[cardStatus]}`}>
          {t(locale, STATUS_LABEL_KEY[cardStatus])}
        </span>
      </div>

      {!latest ? (
        cardStatus === "not_required" ? (
          <p className="text-xs text-muted-foreground">{t(locale, routeLabelKey)}</p>
        ) : (
          <p className="text-xs text-muted-foreground">{t(locale, "maDocNoneYet")}</p>
        )
      ) : (
        <div className="rounded-xl border border-border p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <p className="min-w-0 truncate">
              {t(locale, "maDocIssuedOn")}: {latest.issued_on}
            </p>
            <FileLinks doc={latest} url={latestUrl} locale={locale} />
          </div>
          {validUntil && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t(locale, "maDocValidUntilLabel")}: {validUntil}
            </p>
          )}
          {cardStatus === "not_required" && (
            <p className="mt-0.5 text-xs text-muted-foreground">{t(locale, routeLabelKey)}</p>
          )}
          {latest.note && <p className="mt-1 text-xs text-muted-foreground">{latest.note}</p>}
        </div>
      )}

      {copies.length > 0 && (
        <details className="rounded-xl border border-border p-2 text-sm">
          <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
            {t(locale, "maDocCopies")} ({copies.length})
          </summary>
          <ul className="mt-2 space-y-2">
            {copies.map((doc) => {
              const url = doc.file_path ? signedUrls.get(doc.file_path) ?? null : null;
              async function remove() {
                "use server";
                await deleteMaDocument({ id: doc.id });
              }
              return (
                <li
                  key={doc.id}
                  className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 first:border-t-0 first:pt-0"
                >
                  <p className="min-w-0 truncate text-xs">{doc.issued_on}</p>
                  <div className="flex shrink-0 items-center gap-2">
                    <FileLinks doc={doc} url={url} locale={locale} />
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
        <form action={addMaDocument} className="space-y-2 border-t border-border pt-3">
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
