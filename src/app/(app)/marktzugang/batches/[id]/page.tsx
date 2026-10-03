// src/app/(app)/marktzugang/batches/[id]/page.tsx — итог распознавания пакета
// (ТЗ v2 § 7, этап 3): «Распознано N: X ок, Y проверить, Z не распознаны»,
// документы пакета с кнопкой «Подтвердить» у каждого, «Повторить» для упавшего
// или зависшего пакета, «Отменить пакет», пока ничего не подтверждено.
import Link from "next/link";
import { notFound } from "next/navigation";
import { FocusScreen } from "@/components/ui/focus-screen";
import { MaNoAccess, MaReadOnlyNotice } from "@/components/marktzugang/read-only-notice";
import { COLOR_BADGE, Disclaimer } from "@/components/marktzugang/status";
import { MaBatchCancel, MaBatchRetry, MaQuickConfirm } from "@/components/marktzugang/batch-actions";
import { maAiAvailability, maPageContext } from "@/lib/marktzugang/page-context";
import { instanceLabel } from "@/lib/marktzugang/query";
import { batchIsStale } from "@/lib/marktzugang/recognition";
import { createClient } from "@/lib/supabase/server";
import { formatDate, formatDateTime } from "@/lib/i18n/datetime";
import { t, tFormat } from "@/lib/i18n/messages";
import type { MaUploadBatch } from "@/types/database";


const BUCKET_KEY = { ok: "maBucketOk", check: "maBucketCheck", unknown: "maBucketUnknown" } as const;
const BUCKET_COLOR = { ok: COLOR_BADGE.green, check: COLOR_BADGE.yellow, unknown: COLOR_BADGE.gray } as const;

export default async function MaBatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { session, locale, state, canEdit, userId, editElsewhere } = await maPageContext();
  if (!state.rights.canRead) return <MaNoAccess locale={locale} />;
  const supabase = await createClient();
  const { data } = await supabase
    .from("ma_upload_batches")
    .select("id, organization_id, file_path, file_name, file_hash, pages, status, result, discarded_at, created_by, created_at, updated_at")
    .eq("id", id)
    .eq("organization_id", state.rights.companyId)
    .maybeSingle();
  const batch = data as MaUploadBatch | null;
  if (!batch || batch.discarded_at) notFound();

  const docs = state.documents
    .filter((d) => d.batch_id === batch.id)
    .sort((a, b) => (a.page_from ?? 0) - (b.page_from ?? 0));
  const r = batch.result ?? {};
  const stale = batchIsStale(batch);
  const retryable =
    canEdit && batch.file_path !== null && (batch.status === "failed" || stale) && !docs.some((d) => d.status === "ok");
  // «Повторить» — только если ИИ сейчас доступен; иначе причина, как в форме загрузки.
  const ai = retryable ? await maAiAvailability(session) : null;
  const canRetry = retryable && Boolean(ai?.ready);
  const AI_REASON = { no_access: "maAiReasonNoAccess", not_configured: "maAiReasonNotConfigured", limit: "maAiReasonLimit", support: "maAiSupportClosed", off: "aiDisabledByOrg" } as const;
  const anyConfirmed = docs.some((d) => d.status === "ok");
  const hiddenCount = docs.filter((d) => d.hiddenRestricted).length;
  const own = batch.created_by === userId;
  // Как на сервере: чужой пакет с закрытыми документами отменяет только тот,
  // кому закрытое открыто, — провайдер в сеансе поддержки кнопки не видит (R3).
  const canCancel =
    canEdit && !anyConfirmed && batch.status !== "processing" && (state.rights.isCompanyAdmin || own) && (own || hiddenCount === 0);

  return (
    <FocusScreen title={t(locale, "maBatchTitle")} subtitle={batch.file_name || null}>
      <MaReadOnlyNotice session={session} locale={locale} canEdit={canEdit} editElsewhere={editElsewhere} />

      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        {batch.status === "done" ? (
          <>
            <p className="text-base font-semibold">
              {tFormat(locale, "maBatchSummary", { total: r.total ?? docs.length, ok: r.ok ?? 0, check: r.check ?? 0, unknown: r.unknown ?? 0 })}
            </p>
            <p className="text-xs text-muted-foreground">
              {tFormat(locale, "maBatchMeta", { pages: r.pages ?? batch.pages ?? 1 })} · {formatDateTime(batch.created_at, session.organization?.timezone, locale)}
            </p>
            {hiddenCount > 0 && <p className="text-sm">{tFormat(locale, "maBatchRestrictedToAdmin", { count: hiddenCount })}</p>}
            <p className="text-xs text-muted-foreground">{t(locale, "maBatchConfirmHint")}</p>
          </>
        ) : batch.status === "failed" || stale ? (
          <>
            <p className="text-sm font-semibold text-danger">{t(locale, stale ? "maBatchStale" : "maBatchFailed")}</p>
            {r.error === "pdf_encrypted" && <p className="text-sm">{t(locale, "maAiPdfEncrypted")}</p>}
            <p className="text-xs text-muted-foreground">{t(locale, "maAiFailed")}</p>
            {canRetry && <MaBatchRetry batchId={batch.id} />}
            {ai && !ai.ready && <p className="text-xs text-muted-foreground">{t(locale, AI_REASON[ai.reason])}</p>}
          </>
        ) : (
          <p className="text-sm">{t(locale, "maBatchProcessing")}</p>
        )}
      </section>

      {docs.length > 0 && (
        <ul className="space-y-2">
          {docs.map((d) => {
            const type = state.catalog.docTypes.get(d.doc_type);
            const inst = type ? instanceLabel(type.instance_kind, d.instance_key, state.catalog, state.directors) : "";
            const bucket = ((d.extracted as { bucket?: string } | null)?.bucket ?? "check") as keyof typeof BUCKET_KEY;
            const pages =
              d.page_from && d.page_to && d.page_to !== d.page_from ? `${d.page_from}–${d.page_to}` : d.page_from ? `${d.page_from}` : null;
            const needsInstance = type && type.instance_kind !== "none" && !d.instance_key;
            const quickOk =
              canEdit &&
              batch.status === "done" &&
              !d.hiddenRestricted &&
              d.status === "needs_confirmation" &&
              d.doc_type !== "OTHER" &&
              !needsInstance &&
              (type?.validity_source === "explicit_until" ? Boolean(d.valid_until) : Boolean(d.issued_on)) &&
              // Срок раньше выдачи сервер отклонит — такую пару даты правят в карточке.
              !(d.issued_on && d.valid_until && d.valid_until < d.issued_on);
            return (
              <li key={d.id} className="rounded-2xl bg-card p-3 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    {d.hiddenRestricted ? (
                      <p className="text-sm font-medium">{type?.name_de ?? d.doc_type} 🔒</p>
                    ) : (
                      <Link prefetch={false} href={`/marktzugang/documents/${d.id}`} className="text-sm font-medium hover:underline">
                        {d.doc_type === "OTHER" ? t(locale, "maBucketUnknown") : (type?.name_de ?? d.doc_type)}
                        {inst ? ` · ${inst}` : ""}
                      </Link>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {/* Одностраничный пакет — без номера страницы и без висящего « · » (QA 29.09, L2). */}
                      {[
                        pages ? `${t(locale, "maPages")} ${pages}` : "",
                        d.issued_on ? `${t(locale, "maDocIssuedOn")}: ${formatDate(d.issued_on, null, locale)}` : "",
                        d.valid_until ? `${t(locale, "maDocValidUntilLabel")}: ${formatDate(d.valid_until, null, locale)}` : "",
                        d.confidence !== null ? `${Math.round(Number(d.confidence) * 100)} %` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {(() => {
                      const n = state.findings.filter((f) => f.documentId === d.id && !f.dismissal).length;
                      return n > 0 && !d.hiddenRestricted ? (
                        <p className="text-xs text-warning">⚠ {tFormat(locale, "maAiNoticed", { count: n })}</p>
                      ) : null;
                    })()}
                    {needsInstance && !d.hiddenRestricted && (
                      <p className="text-xs text-warning">{t(locale, "maBatchNeedsInstance")}</p>
                    )}
                    {d.hiddenRestricted && <p className="text-xs text-muted-foreground">{t(locale, "maRestrictedAdminOnly")}</p>}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {d.status === "ok" ? (
                      <span className={`rounded-full px-2 py-0.5 text-xs ${COLOR_BADGE.green}`}>{t(locale, "maConfirmed")}</span>
                    ) : (
                      <span className={`rounded-full px-2 py-0.5 text-xs ${BUCKET_COLOR[bucket] ?? COLOR_BADGE.gray}`}>
                        {t(locale, BUCKET_KEY[bucket] ?? "maBucketCheck")}
                      </span>
                    )}
                    {quickOk && (
                      <MaQuickConfirm
                        doc={{
                          id: d.id,
                          doc_type: d.doc_type,
                          instance_key: d.instance_key,
                          issued_on: d.issued_on,
                          valid_until: d.valid_until,
                          note: d.note ?? "",
                        }}
                      />
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {canCancel && <MaBatchCancel batchId={batch.id} />}
      {canEdit && anyConfirmed && docs.some((d) => d.status === "needs_confirmation") && (
        <p className="text-xs text-muted-foreground">{t(locale, "maBatchCancelBlocked")}</p>
      )}
      <Disclaimer locale={locale} />
    </FocusScreen>
  );
}
