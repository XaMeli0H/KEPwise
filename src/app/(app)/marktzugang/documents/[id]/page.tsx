// src/app/(app)/marktzugang/documents/[id]/page.tsx — карточка документа
// (ТЗ v2 § 7): данные, срок по каждому списку, файл, правка/подтверждение,
// «ещё документ из этого файла», версии, снять подтверждение, отозвать/удалить.
import { Fragment } from "react";
import Link from "next/link";
import { MaSplitTools } from "@/components/marktzugang/split-tools";
import { notFound } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { FocusScreen } from "@/components/ui/focus-screen";
import { MaNoAccess, MaReadOnlyNotice } from "@/components/marktzugang/read-only-notice";
import { COLOR_BADGE, Disclaimer, StateBadge } from "@/components/marktzugang/status";
import { MaDocumentForm } from "@/components/marktzugang/document-form";
import { MaDocActions } from "@/components/marktzugang/doc-actions";
import { MaRestrictedOpen } from "@/components/marktzugang/restricted-open";
import { MaFindingsPanel } from "@/components/marktzugang/findings-panel";
import { MaFactsEditor, type FactField } from "@/components/marktzugang/facts-editor";
import { findingItems } from "@/lib/marktzugang/finding-view";
import { factFieldsFor } from "@/lib/marktzugang/rules";
import { documentFormOptions, maPageContext } from "@/lib/marktzugang/page-context";
import { instanceLabel, signMaFiles } from "@/lib/marktzugang/query";
import { listShortName, usageByDoc } from "@/lib/marktzugang/trackers";
import { displayFileName, downloadUrl } from "@/lib/marktzugang/files";
import { formatDate, formatDateTime } from "@/lib/i18n/datetime";
import { t, tFormat } from "@/lib/i18n/messages";
import { DownloadLink } from "@/components/download/download-link";

export default async function MaDocumentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ edit?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { session, locale, state, canEdit, companyId, isCompanyAdmin, userId, editElsewhere } = await maPageContext();
  // Без права на реестр — объяснение, а не «не найдено» (R6).
  if (!state.rights.canRead) return <MaNoAccess locale={locale} />;
  const doc = state.documents.find((d) => d.id === id);
  if (!doc || doc.hiddenRestricted) notFound();
  const type = state.catalog.docTypes.get(doc.doc_type);
  const inst = type ? instanceLabel(type.instance_kind, doc.instance_key, state.catalog, state.directors) : "";
  const usage = usageByDoc(state.trackers).get(doc.id) ?? [];
  const batch = doc.batch_id ? state.batches.find((b) => b.id === doc.batch_id) ?? null : null;
  const siblings = batch ? state.documents.filter((d) => d.batch_id === batch.id && d.id !== doc.id) : [];
  const versions = state.documents.filter(
    (d) => d.id !== doc.id && d.doc_type === doc.doc_type && (d.instance_key ?? "") === (doc.instance_key ?? ""),
  );
  const urls = await signMaFiles(state.rights, [doc]);
  const url = doc.file_path ? urls.get(doc.file_path) ?? null : null;
  const fileName = displayFileName(doc.file_name, doc.file_path, doc.id);
  const pages = doc.page_from ? (doc.page_to && doc.page_to !== doc.page_from ? `${doc.page_from}–${doc.page_to}` : `${doc.page_from}`) : null;
  // Кусок разрезанного ИИ пакета: файл свой, страницы — только ссылка на исходник (п. 9).
  const splitDoc = Boolean(batch?.result?.split);
  const extracted = extractedRows(doc.extracted as Record<string, unknown>, locale);
  const unconfirmed = doc.status === "needs_confirmation";
  const own = doc.created_by === userId;
  const options = documentFormOptions(state);
  const docFindings = findingItems(
    locale,
    state,
    state.findings.filter((f) => f.documentId === doc.id),
    { canEdit, canSeeRestricted: state.rights.canSeeRestricted, inSupport: Boolean(session.isPlatformAdmin && session.observerMode) },
  );
  const ex = (doc.extracted ?? {}) as Record<string, unknown>;
  const factFields: FactField[] = doc.restricted
    ? []
    : factFieldsFor(doc.doc_type).map((key) => ({
        key,
        label: t(locale, FACT_LABEL[key] ?? key),
        kind: key === "employee_count" ? "number" : key === "addressee_name" || key === "register_number" || key === "betriebsnummer" ? "text" : "bool",
        value: (ex[key] as string | number | boolean | undefined) ?? null,
      }));
  const initial = {
    doc_type: doc.doc_type,
    instance_key: doc.instance_key ?? "",
    issued_on: doc.issued_on ?? "",
    valid_until: doc.valid_until ?? "",
    page_from: doc.page_from ? String(doc.page_from) : "",
    page_to: doc.page_to ? String(doc.page_to) : "",
    note: doc.note ?? "",
  };

  return (
    <FocusScreen title={`${type?.name_de ?? doc.doc_type}${inst ? ` · ${inst}` : ""}`} subtitle={type?.issuer_hint}>
      <MaReadOnlyNotice session={session} locale={locale} canEdit={canEdit} editElsewhere={editElsewhere} />

      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-semibold">{t(locale, "maDocFacts")}</p>
          {unconfirmed ? (
            <span className={`rounded-full px-2 py-0.5 text-xs ${COLOR_BADGE.gray}`}>{t(locale, "maStateUnconfirmed")}</span>
          ) : (
            <span className={`rounded-full px-2 py-0.5 text-xs ${COLOR_BADGE.green}`}>{t(locale, "maConfirmed")}</span>
          )}
        </div>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted-foreground">{t(locale, "maDocIssuedOn")}</dt>
          <dd className="text-right">{doc.issued_on ? formatDate(doc.issued_on, null, locale) : "—"}</dd>
          <dt className="text-muted-foreground">{t(locale, "maDocValidUntilLabel")}</dt>
          <dd className="text-right">{doc.valid_until ? formatDate(doc.valid_until, null, locale) : "—"}</dd>
          {pages && (
            <>
              <dt className="text-muted-foreground">{t(locale, splitDoc ? "maPagesOfPackage" : "maPages")}</dt>
              <dd className="text-right">{pages}</dd>
            </>
          )}
          <dt className="text-muted-foreground">{t(locale, "maUploadedAt")}</dt>
          <dd className="text-right">{formatDateTime(doc.created_at, session.organization?.timezone, locale)}</dd>
        </dl>
        {doc.note && <p className="text-sm">{doc.note}</p>}
        {unconfirmed && (
          <p className="rounded-xl bg-muted px-3 py-2 text-xs">
            {doc.legacy_doc_type ? t(locale, "maLegacyConfirmHint") : t(locale, "maUnconfirmedHint")}
            {/* Что было написано в прежней записи («AOK») — иначе кассу не из чего выбрать. */}
            {doc.legacy_doc_type && doc.label ? ` ${t(locale, "maLegalFormWas")}: «${doc.label}».` : ""}
          </p>
        )}
        <div className="flex flex-wrap gap-x-4 text-sm">
          {doc.restricted && doc.file_path ? (
            isCompanyAdmin ? <MaRestrictedOpen id={doc.id} /> : null
          ) : url ? (
            <>
              <a
                href={doc.page_from && !splitDoc ? `${url}#page=${doc.page_from}` : url}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-accent hover:underline"
              >
                {t(locale, "maDocOpenFile")}
              </a>
              {/* Не переход по ссылке-вложению: на iPhone с экрана «Домой» он запирает
                  в просмотрщике без «назад» (02.10). Имя — наше, UTF-8: параметр
                  download у Storage кодируется дважды. */}
              <DownloadLink href={downloadUrl(url, fileName)} name={fileName} className="font-medium text-accent hover:underline">
                {t(locale, "maDocDownload")}
              </DownloadLink>
            </>
          ) : (
            <span className="text-muted-foreground">{t(locale, "maNoFile")}</span>
          )}
        </div>
      </section>

      <MaFindingsPanel
        items={docFindings}
        title={t(locale, "maDocChecksTitle")}
        hint={
          unconfirmed
            ? t(locale, "maDocChecksPending")
            : docFindings.length > 0 && state.findings.every((f) => f.documentId !== doc.id || f.scope === "doc")
              ? t(locale, "maDocChecksInactive")
              : undefined
        }
        showDocLink={false}
      />

      {extracted.length > 0 && (
        <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm font-semibold">{t(locale, "maRecognizedTitle")}</p>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
            {extracted.map(([label, value]) => (
              <Fragment key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="text-right">{value}</dd>
              </Fragment>
            ))}
          </dl>
          <p className="text-[11px] text-muted-foreground">{t(locale, "maRecognizedHint")}</p>
          {/* Сам блок только показывает прочитанное — править его негде, и люди искали
              (05.10). Ссылка раскрывает форму ниже, где правятся вид, даты и привязка. */}
          {canEdit && !(session.isPlatformAdmin && session.observerMode) && (
            <Link
              prefetch={false}
              replace
              href={`/marktzugang/documents/${doc.id}?edit=1#ma-confirm`}
              className="inline-block text-sm font-medium text-accent hover:underline"
            >
              {t(locale, "maRecognizedFix")} ↓
            </Link>
          )}
        </section>
      )}

      {canEdit && !(session.isPlatformAdmin && session.observerMode) && factFields.length > 0 && <MaFactsEditor id={doc.id} fields={factFields} />}

      {splitDoc && batch && (
        <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm font-semibold">{t(locale, "maSplitTitle")}</p>
          <Link prefetch={false} href={`/marktzugang/batches/${batch.id}`} className="text-sm font-medium text-accent hover:underline">
            {t(locale, "maAiOpenBatch")} →
          </Link>
          {canEdit && (
            <MaSplitTools
              id={doc.id}
              pages={
                /\.pdf$/i.test(doc.file_path ?? "") && doc.page_from && doc.page_to ? doc.page_to - doc.page_from + 1 : 1
              }
              siblings={siblings
                // Присоединить можно только свою запись или любую — админу: как
                // на сервере, иначе отказ приходил текстом про «удалить» (R4).
                .filter(
                  (s) =>
                    doc.status !== "ok" &&
                    s.status !== "ok" &&
                    !s.hiddenRestricted &&
                    s.restricted === doc.restricted &&
                    (isCompanyAdmin || s.created_by === userId),
                )
                .map((s) => ({
                  id: s.id,
                  label: `${state.catalog.docTypes.get(s.doc_type)?.name_de ?? s.doc_type}${
                    s.page_from ? ` · ${t(locale, "maPages")} ${s.page_from}${s.page_to && s.page_to !== s.page_from ? `–${s.page_to}` : ""}` : ""
                  }`,
                }))}
            />
          )}
        </section>
      )}

      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-semibold">{t(locale, "maUsageTitle")}</p>
        {usage.length === 0 ? (
          <p className="text-sm text-muted-foreground">{unconfirmed ? t(locale, "maUsageUnconfirmed") : t(locale, "maUsageNone")}</p>
        ) : (
          <ul className="space-y-1.5">
            {usage.map((u) => (
              <li key={u.listCode} className="flex items-center justify-between gap-2 text-sm">
                <Link prefetch={false} href={`/marktzugang/lists/${u.listCode}`} className="hover:underline">
                  {listShortName(u.listCode)}
                </Link>
                <span className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">
                    {u.expiresOn ? `${t(locale, "maUntilShort")} ${formatDate(u.expiresOn, null, locale)}` : t(locale, "maNoExpiry")}
                  </span>
                  <StateBadge state={u.state} locale={locale} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {canEdit && (
        <details id="ma-confirm" open={unconfirmed || sp.edit === "1"} className="scroll-mt-24 rounded-2xl bg-card p-4 shadow-sm">
          <summary className="cursor-pointer text-sm font-semibold">
            {unconfirmed ? t(locale, "maConfirmTitle") : t(locale, "maEditTitle")}
          </summary>
          <div className="mt-3">
            <MaDocumentForm
              mode={{
                kind: "edit",
                docId: doc.id,
                confirm: unconfirmed,
                restricted: doc.restricted,
                pages: batch?.pages ?? null,
                ownFile: splitDoc,
              }}
              initial={initial}
              {...options}
              companyId={companyId}
              isCompanyAdmin={isCompanyAdmin}
              back={`/marktzugang/documents/${doc.id}`}
            />
          </div>
        </details>
      )}

      {batch && !splitDoc && batch.file_path && (batch.pages ?? 0) > 1 && (
        <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm font-semibold">{t(locale, "maSameFileTitle")}</p>
          <p className="text-xs text-muted-foreground">
            {tFormat(locale, "maSameFileHint", { count: batch.pages ?? 0 })}
          </p>
          {siblings.length > 0 && (
            <ul className="space-y-1 text-sm">
              {siblings.map((s) => (
                <li key={s.id}>
                  <Link prefetch={false} href={`/marktzugang/documents/${s.id}`} className="hover:underline">
                    {state.catalog.docTypes.get(s.doc_type)?.name_de ?? s.doc_type}
                    {s.page_from ? ` · ${t(locale, "maPages")} ${s.page_from}${s.page_to && s.page_to !== s.page_from ? `–${s.page_to}` : ""}` : ""}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {canEdit && (
            <Link
              href={`/marktzugang/documents/new?batch=${batch.id}`}
              className="inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline"
            >
              <AppIcon name="plus" className="size-4" /> {t(locale, "maAddFromSameFile")}
            </Link>
          )}
        </section>
      )}

      {versions.length > 0 && (
        <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm font-semibold">{t(locale, "maHistory")}</p>
          <ul className="space-y-1 text-sm">
            {versions.map((v) => (
              <li key={v.id} className="flex justify-between gap-2">
                <Link prefetch={false} href={`/marktzugang/documents/${v.id}`} className="hover:underline">
                  {v.issued_on ? formatDate(v.issued_on, null, locale) : "—"}
                  {v.valid_until ? ` → ${formatDate(v.valid_until, null, locale)}` : ""}
                </Link>
                <span className="text-xs text-muted-foreground">
                  {v.status === "ok" ? t(locale, "maConfirmed") : t(locale, "maStateUnconfirmed")}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {canEdit && (
        <MaDocActions
          id={doc.id}
          canUnconfirm={doc.status === "ok"}
          canDelete={
            doc.restricted ? isCompanyAdmin : state.rights.isCompanyAdmin || own
          }
          own={own && !isCompanyAdmin}
        />
      )}
      {canEdit && !state.rights.isCompanyAdmin && !own && (
        <p className="text-xs text-muted-foreground">{t(locale, "maDeleteRuleHint")}</p>
      )}
      <Disclaimer locale={locale} />
    </FocusScreen>
  );
}

const EXTRACTED_LABELS: [string, string][] = [
  ["addressee_name", "maExAddressee"],
  ["addressee_address", "maExAddress"],
  ["insurer_name", "maExInsurer"],
  ["person_name", "maExPerson"],
  ["employee_count", "maExEmployees"],
  ["betriebsnummer", "maExBetriebsnummer"],
  ["register_number", "maExRegister"],
  ["reference_number", "maExReference"],
  ["lohnsumme_eur", "maExLohnsumme"],
  ["tax_types", "maExTaxTypes"],
  ["has_arrears", "maExArrears"],
  ["has_entries", "maExEntries"],
  ["contributions_paid", "maExContributionsPaid"],
  ["original_only", "maExOriginalOnly"],
  ["signed", "maExSigned"],
  ["payments_late", "maExPaymentsLate"],
  ["tax_penalties", "maExTaxPenalties"],
  ["legal_form_text", "maExLegalForm"],
  ["directors", "maExDirectors"],
  ["unreadable", "maExUnreadable"],
  ["gemeinde", "maInstanceGemeinde"],
  ["note", "note"],
];

const FACT_LABEL: Record<string, string> = Object.fromEntries(EXTRACTED_LABELS);

/** Распознанные ИИ поля — для сверки глазами (этап 4 сверит сам). */
function extractedRows(ex: Record<string, unknown> | null, locale: Parameters<typeof t>[0]): [string, string][] {
  if (!ex) return [];
  const rows: [string, string][] = [];
  for (const [key, label] of EXTRACTED_LABELS) {
    const v = ex[key];
    if (v === undefined || v === null || v === "") continue;
    const text =
      typeof v === "boolean"
        ? t(locale, v ? "yes" : "no")
        : Array.isArray(v)
          ? v.join(", ")
          : typeof v === "number" && key === "lohnsumme_eur"
            ? `${v.toLocaleString("de-DE")} €`
            : String(v);
    rows.push([t(locale, label), text]);
  }
  if (rows.length && typeof ex.model === "string") rows.push([t(locale, "maExModel"), String(ex.model)]);
  return rows;
}
