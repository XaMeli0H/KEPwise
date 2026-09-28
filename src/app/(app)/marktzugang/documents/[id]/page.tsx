// src/app/(app)/marktzugang/documents/[id]/page.tsx — карточка документа
// (ТЗ v2 § 7): данные, срок по каждому списку, файл, правка/подтверждение,
// «ещё документ из этого файла», версии, снять подтверждение, отозвать/удалить.
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { FocusScreen } from "@/components/ui/focus-screen";
import { MaReadOnlyNotice } from "@/components/marktzugang/read-only-notice";
import { COLOR_BADGE, Disclaimer, StateBadge } from "@/components/marktzugang/status";
import { MaDocumentForm } from "@/components/marktzugang/document-form";
import { MaDocActions } from "@/components/marktzugang/doc-actions";
import { MaRestrictedOpen } from "@/components/marktzugang/restricted-open";
import { documentFormOptions, maPageContext } from "@/lib/marktzugang/page-context";
import { instanceLabel, signMaFiles } from "@/lib/marktzugang/query";
import { listShortName, usageByDoc } from "@/lib/marktzugang/trackers";
import { displayFileName, downloadUrl } from "@/lib/marktzugang/files";
import { formatDate, formatDateTime } from "@/lib/i18n/datetime";
import { t, tFormat } from "@/lib/i18n/messages";

export default async function MaDocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { session, locale, state, canEdit, companyId, isCompanyAdmin, userId } = await maPageContext();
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
  const unconfirmed = doc.status === "needs_confirmation";
  const own = doc.created_by === userId;
  const options = documentFormOptions(state);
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
      <MaReadOnlyNotice session={session} locale={locale} canEdit={canEdit} />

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
              <dt className="text-muted-foreground">{t(locale, "maPages")}</dt>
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
                href={doc.page_from ? `${url}#page=${doc.page_from}` : url}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-accent hover:underline"
              >
                {t(locale, "maDocOpenFile")}
              </a>
              <a href={downloadUrl(url, fileName)} className="font-medium text-accent hover:underline">
                {t(locale, "maDocDownload")}
              </a>
            </>
          ) : (
            <span className="text-muted-foreground">{t(locale, "maNoFile")}</span>
          )}
        </div>
      </section>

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
        <details open={unconfirmed} className="rounded-2xl bg-card p-4 shadow-sm">
          <summary className="cursor-pointer text-sm font-semibold">
            {unconfirmed ? t(locale, "maConfirmTitle") : t(locale, "maEditTitle")}
          </summary>
          <div className="mt-3">
            <MaDocumentForm
              mode={{ kind: "edit", docId: doc.id, confirm: unconfirmed, restricted: doc.restricted, pages: batch?.pages ?? null }}
              initial={initial}
              {...options}
              companyId={companyId}
              isCompanyAdmin={isCompanyAdmin}
              back={`/marktzugang/documents/${doc.id}`}
            />
          </div>
        </details>
      )}

      {batch && (batch.pages ?? 0) > 1 && (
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
