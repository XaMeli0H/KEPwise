// src/app/(app)/marktzugang/export/page.tsx — экспорт Marktzugang (этап 5, спек
// § 12, § 12.6): три пакета (BNetzA, PQ-KEP, Auftraggeber) с предпросмотром цифр на языке
// интерфейса, файлы по пунктам, сборные PDF, оборот и численность прошлых лет
// (админ), история выгрузок с «подано».
import Link from "next/link";
import { MaNoAccess, MaReadOnlyNotice } from "@/components/marktzugang/read-only-notice";
import { Disclaimer } from "@/components/marktzugang/status";
import {
  MaExportButton,
  MaHeadcountManualForm,
  MaMarkSubmitted,
  MaRevokeSubmission,
  MaTurnoverForm,
} from "@/components/marktzugang/export-actions";
import { maPageContext } from "@/lib/marktzugang/page-context";
import { recipientOfSnapshotKind, submissionRecipient } from "@/lib/marktzugang/export-kinds";
import { legacyClientValue } from "@/lib/org/client-legacy";
import { listShortName } from "@/lib/marktzugang/trackers";
import { EK_CATEGORIES, EK_LABEL_DE, entryNumbers, fleetEmpty, packageComplete, type PackageEntry } from "@/lib/marktzugang/export-model";
import { entryTitle, listEntries, loadExportContext, staffEmpty, type ExportContext } from "@/lib/marktzugang/export-server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatDate, formatDateTime } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";

const STATUS_KEY: Record<PackageEntry["status"], string> = {
  included: "maExportStIncluded",
  expired: "maExportStExpired",
  missing: "maExportStMissing",
  unconfirmed: "maExportStUnconfirmed",
  later: "maExportStLater",
  not_applicable: "maExportStNotApplicable",
};
const KIND_KEY: Record<string, string> = {
  bnetza_checklist: "maExportKindBnetzaChecklist",
  bnetza_file: "maExportKindFile",
  pq_ausfuellhilfe: "maExportKindAusfuellhilfe",
  pq_package: "maExportKindPackage",
  pq_file: "maExportKindFile",
  client_package: "maExportKindPackage",
  client_file: "maExportKindFile",
};
/**
 * Как получатель называется на экране (код — в базе). Старые отметки «GLS» —
 * история, показываются как были (спек Р.5); новые пишут `AUFTRAGGEBER`.
 */
const RECIPIENT_LABEL: Record<string, string> = {
  BNETZA: listShortName("BNETZA"),
  PQKEP: listShortName("PQKEP"),
  AUFTRAGGEBER: listShortName("AUFTRAGGEBER"),
  GLS: "GLS",
};

type SubmissionRow = {
  id: string;
  snapshot_id: string;
  submitted_on: string;
  recipient: string;
  note: string;
  revoked_at: string | null;
  revoke_reason: string;
  ma_export_snapshots: { file_name: string; kind: string } | null;
};

type SnapshotRow = {
  id: string;
  kind: string;
  created_by: string | null;
  created_at: string;
  file_name: string;
  support_session: boolean;
  includes_restricted: boolean;
};

export default async function MaExportPage() {
  const { session, locale, state, canEdit, companyId, editElsewhere } = await maPageContext();
  if (!state.rights.canRead) return <MaNoAccess locale={locale} />;
  const ctx = await loadExportContext(companyId, state.today, session.company?.name ?? session.organization?.name ?? "");
  const owner = state.rights.canSeeRestricted && !(session.isPlatformAdmin && session.observerMode);
  const supabase = await createClient();
  // История — листы и пакеты; скачивания по пунктам — счётчиком: иначе
  // проход по слотам вытесняет поданное за 50-ю строку (QA этапа 5).
  const [snaps, fileCount, manual, subRes] = await Promise.all([
    supabase
      .from("ma_export_snapshots")
      .select("id, kind, created_by, created_at, file_name, support_session, includes_restricted")
      .eq("organization_id", companyId)
      .not("kind", "like", "%_file")
      .order("created_at", { ascending: false })
      .limit(50),
    supabase
      .from("ma_export_snapshots")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", companyId)
      .like("kind", "%_file"),
    supabase.from("ma_headcount_manual").select("year, category, total, kep").eq("organization_id", companyId),
    supabase
      .from("ma_export_submissions")
      .select("id, snapshot_id, submitted_on, recipient, note, revoked_at, revoke_reason, ma_export_snapshots(file_name, kind)")
      .eq("organization_id", companyId)
      .order("submitted_on", { ascending: false })
      .limit(100),
  ]);
  const snapshots = (snaps.data ?? []) as SnapshotRow[];
  const subs = (subRes.data ?? []) as unknown as SubmissionRow[];
  // Имена авторов — служебным ключом после проверки права, только нужные id.
  const authorIds = [...new Set(snapshots.map((s) => s.created_by).filter((x): x is string => Boolean(x)))];
  const { data: names } = authorIds.length
    ? await createAdminClient().from("profiles").select("id, full_name").in("id", authorIds)
    : { data: [] };
  const nameOf = (id: string | null) => (names ?? []).find((n) => n.id === id)?.full_name || "—";

  const bnetza = listEntries(ctx, "BNETZA");
  const pq = listEntries(ctx, "PQKEP");
  const clientEntries = listEntries(ctx, "AUFTRAGGEBER");
  const clientApplies = state.trackers.some((tr) => tr.list.code === "AUFTRAGGEBER");
  const [y0, y1] = ctx.years;
  const manualRows = (manual.data ?? []) as { year: number; category: string; total: number; kep: number | null }[];
  const bnetzaApplies = state.trackers.some((tr) => tr.list.code === "BNETZA");
  const pqApplies = state.trackers.some((tr) => tr.list.code === "PQKEP");

  return (
    <div className="space-y-4">
      <div>
        <h1 className="page-title">{t(locale, "maExportTitle")}</h1>
        <p className="text-xs text-muted-foreground">{t(locale, "maExportIntro")}</p>
      </div>
      <MaReadOnlyNotice session={session} locale={locale} canEdit={canEdit} editElsewhere={editElsewhere} />

      {/* ── BNetzA ── */}
      <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <PackageHead locale={locale} title="BNetzA" entries={bnetza} applies={bnetzaApplies} />
        <MaExportButton kind="bnetza_checklist" label={t(locale, "maExportBnetzaChecklist")} variant="primary" />
        <EntryList locale={locale} ctx={ctx} list="BNETZA" entries={bnetza} />
      </section>

      {/* ── PQ-KEP ── */}
      <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <PackageHead locale={locale} title="PQ-KEP" entries={pq} applies={pqApplies} />
        <p className="text-sm font-medium">{t(locale, "maExportEkTitle")}</p>
        <EkPreview locale={locale} ctx={ctx} />
        <MaExportButton
          kind="pq_ausfuellhilfe"
          label={t(locale, "maExportAusfuellhilfe")}
          variant="primary"
          after={t(locale, "maExportAusfuellhilfeAfter")}
        />
        <details className="rounded-xl border border-border p-3">
          <summary className="cursor-pointer text-sm font-medium">{t(locale, "maExportTurnoverTitle")}</summary>
          <div className="mt-3">
            {owner && canEdit ? (
              <MaTurnoverForm
                years={ctx.years}
                values={Object.fromEntries(
                  ctx.years.map((y) => {
                    const r = ctx.turnover?.find((x) => x.year === y && !x.subcontractor_id);
                    return [y, { total: r?.total_eur?.toString() ?? "", kep: r?.kep_eur?.toString() ?? "", through: r?.through_date ?? "" }];
                  }),
                )}
              />
            ) : (
              <p className="text-xs text-muted-foreground">{t(locale, owner ? "maExportTurnoverReadOnly" : "maExportTurnoverOwner")}</p>
            )}
          </div>
        </details>
        <details className="rounded-xl border border-border p-3">
          <summary className="cursor-pointer text-sm font-medium">{t(locale, "maExportManualTitle")}</summary>
          <p className="mt-2 text-xs text-muted-foreground">{t(locale, "maExportManualHint")}</p>
          {owner && canEdit ? (
            <div className="mt-3 space-y-4">
              {[y0, y1].map((y) => (
                <MaHeadcountManualForm
                  key={y}
                  year={y}
                  categories={EK_CATEGORIES.map((c) => ({ key: c, label: EK_LABEL_DE[c] }))}
                  values={Object.fromEntries(
                    manualRows
                      .filter((m) => m.year === y)
                      .map((m) => [m.category, { total: String(m.total), kep: m.kep === null ? "" : String(m.kep) }]),
                  )}
                />
              ))}
            </div>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">{t(locale, "maExportTurnoverOwner")}</p>
          )}
        </details>
        <MaExportButton kind="pq_package" label={t(locale, "maExportPackagePdf")} />
        <EntryList locale={locale} ctx={ctx} list="PQKEP" entries={pq} />
      </section>

      {/* ── Auftraggeber ── */}
      <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <PackageHead locale={locale} title="Auftraggeber" entries={clientEntries} applies={clientApplies} />
        {clientApplies ? (
          <>
            <MaExportButton kind="client_package" label={t(locale, "maExportPackagePdf")} variant="primary" />
            <EntryList locale={locale} ctx={ctx} list="AUFTRAGGEBER" entries={clientEntries} />
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t(locale, "maExportNoClient")}{" "}
            <Link href="/marktzugang/profile" className="font-medium text-accent hover:underline">
              {t(locale, "maProfileLink")}
            </Link>
          </p>
        )}
      </section>

      {/* ── Поданное: отдельно от истории, чтобы не терялось за листами ── */}
      {subs.length > 0 && (
        <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm font-semibold">{t(locale, "maExportSubmissionsTitle")}</p>
          <ul className="divide-y divide-border">
            {subs.map((x) => (
              <li key={x.id} className="py-2">
                <p className={`text-sm ${x.revoked_at ? "text-muted-foreground line-through" : ""}`}>
                  {tFormat(locale, "maExportSubmittedLine", {
                    date: formatDate(x.submitted_on, null, locale),
                    to: RECIPIENT_LABEL[x.recipient] ?? t(locale, "maExportRecipientOther"),
                  })}
                  {x.ma_export_snapshots ? ` · ${x.ma_export_snapshots.file_name}` : ""}
                </p>
                {x.note && <p className="text-xs text-muted-foreground">{x.note}</p>}
                {x.revoked_at ? (
                  <p className="text-xs text-muted-foreground">
                    {tFormat(locale, "maExportSubmissionRevoked", {
                      date: formatDate(x.revoked_at.slice(0, 10), null, locale),
                      reason: x.revoke_reason,
                    })}
                  </p>
                ) : (
                  canEdit && <MaRevokeSubmission id={x.id} />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ── История ── */}
      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        <p className="text-sm font-semibold">{t(locale, "maExportHistory")}</p>
        {(fileCount.count ?? 0) > 0 && (
          <p className="text-xs text-muted-foreground">{tFormat(locale, "maExportFilesDownloaded", { count: fileCount.count ?? 0 })}</p>
        )}
        {snapshots.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t(locale, "maExportHistoryEmpty")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {snapshots.map((s) => {
              const sub = subs.filter((x) => x.snapshot_id === s.id && !x.revoked_at);
              return (
                <li key={s.id} className="py-2">
                  <p className="text-sm">
                    {t(locale, KIND_KEY[legacyClientValue(s.kind)] ?? "maExportKindFile")} · <span className="text-muted-foreground">{s.file_name}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatDateTime(s.created_at, session.organization?.timezone, locale)} · {nameOf(s.created_by)}
                    {s.support_session ? ` · ${t(locale, "maExportBySupport")}` : ""}
                    {!s.includes_restricted ? ` · ${t(locale, "maExportWithoutRestricted")}` : ""}
                  </p>
                  {sub.map((x) => (
                    <p key={x.id} className="text-xs text-success">
                      {tFormat(locale, "maExportSubmittedLine", { date: formatDate(x.submitted_on, null, locale), to: RECIPIENT_LABEL[x.recipient] ?? t(locale, "maExportRecipientOther") })}
                    </p>
                  ))}
                  {canEdit && sub.length === 0 && <MaMarkSubmitted snapshotId={s.id} recipient={submissionRecipient(recipientOfSnapshotKind(s.kind)) ?? "OTHER"} />}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <Disclaimer locale={locale} />
    </div>
  );
}

function PackageHead({ locale, title, entries, applies }: { locale: Locale; title: string; entries: PackageEntry[]; applies: boolean }) {
  // Список к фирме не применяется — не «пакет полный» (пустой список полон формально).
  if (!applies) {
    return (
      <div>
        <p className="text-base font-semibold">{title}</p>
        <p className="text-xs text-muted-foreground">{t(locale, "maExportNotApplicable")}</p>
      </div>
    );
  }
  const complete = packageComplete(entries);
  const missing = entries.filter((e) => e.mandatory && (e.status === "missing" || e.status === "unconfirmed")).length;
  const expired = entries.filter((e) => e.status === "expired").length;
  // Неполным пакет делают и замечания проверок, и «к проверке обновить» — без
  // этих строк было бы «не хватает: 0 · просрочено: 0» (QA 29.09, J1).
  const blocked = entries.filter((e) => e.mandatory && e.blocked).length;
  const refresh = entries.filter((e) => e.mandatory && e.refreshForCheck).length;
  return (
    <div>
      <p className="text-base font-semibold">{title}</p>
      <p className={`text-xs ${complete ? "text-success" : "text-muted-foreground"}`}>
        {complete
          ? t(locale, "maExportComplete")
          : missing + expired > 0
            ? tFormat(locale, "maExportIncomplete", { missing, expired })
            : t(locale, "maExportNotComplete")}
      </p>
      {blocked > 0 && <p className="text-xs text-danger">{tFormat(locale, "maExportBlocked", { count: blocked })}</p>}
      {refresh > 0 && <p className="text-xs text-warning">{tFormat(locale, "maRefreshForCheckLong", { count: refresh })}</p>}
    </div>
  );
}

function EntryList({ locale, ctx, list, entries }: { locale: Locale; ctx: ExportContext; list: string; entries: PackageEntry[] }) {
  if (entries.length === 0) return <p className="text-sm text-muted-foreground">{t(locale, "maListEmpty")}</p>;
  const nums = entryNumbers(entries);
  return (
    <details className="rounded-xl border border-border p-3">
      <summary className="cursor-pointer text-sm font-medium">{t(locale, "maExportFilesTitle")}</summary>
      <ul className="mt-2 divide-y divide-border">
        {entries.map((e, i) => (
          <li key={`${nums[i]}-${e.instanceKey ?? i}`} className="flex items-center justify-between gap-2 py-2">
            <div className="min-w-0">
              <p className="text-sm">
                {nums[i]}. {entryTitle(ctx, e)}
              </p>
              <p className="text-xs text-muted-foreground">
                {t(locale, STATUS_KEY[e.status])}
                {e.blocked ? ` · ${t(locale, "maExportStBlocked")}` : ""}
                {e.status === "expired" && e.expiresOn ? ` · ${formatDate(e.expiresOn, null, locale)}` : ""}
              </p>
            </div>
            {(e.status === "included" || e.status === "expired") && e.docId && (
              <MaExportButton kind="file" list={list} docId={e.docId} label={t(locale, "maDocDownload")} variant="ghost" />
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

function EkPreview({ locale, ctx }: { locale: Locale; ctx: ExportContext }) {
  const nf = new Intl.NumberFormat(locale === "de" ? "de-DE" : locale, { maximumFractionDigits: 1 });
  const [y0, y1] = ctx.years;
  const heads = [
    `${y0} Ø${ctx.columns[0].source === "manual" ? " ✎" : ""}`,
    `${y1} Ø${ctx.columns[1].source === "manual" ? " ✎" : ""}`,
    t(locale, "maExportCurrent"),
  ];
  return (
    <div className="space-y-1 overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-muted-foreground">
            <th className="py-1 pr-2 font-normal">{t(locale, "maExportCategory")}</th>
            {heads.map((h) => (
              <th key={h} className="whitespace-nowrap py-1 pr-2 text-right font-normal">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {EK_CATEGORIES.map((c) => (
            <tr key={c} className="border-t border-border">
              <td className="py-1 pr-2">{EK_LABEL_DE[c]}</td>
              {ctx.columns.map((col, i) => (
                <td key={i} className="whitespace-nowrap py-1 pr-2 text-right tabular-nums">
                  {nf.format(col.cells[c].total)} / {col.cells[c].kep === null ? "—" : nf.format(col.cells[c].kep)}
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-t border-border font-medium">
            <td className="py-1 pr-2">Σ</td>
            {ctx.columns.map((col, i) => (
              <td key={i} className="whitespace-nowrap py-1 pr-2 text-right tabular-nums">
                {nf.format(col.sum.total)} / {col.sum.kep === null ? "—" : nf.format(col.sum.kep)}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      <p className="text-[11px] text-muted-foreground">{t(locale, "maExportEkHint")}</p>
      {ctx.columns.some((c) => c.unclassified > 0) && (
        <p className="text-[11px] text-warning">
          {tFormat(locale, "maExportUnclassified", { list: ctx.columns.map((c) => nf.format(c.unclassified)).join(" / ") })}
        </p>
      )}
      {staffEmpty(ctx) && <p className="text-[11px] text-warning">{t(locale, "maFormNoStaff")}</p>}
      {ctx.noStart > 0 && <p className="text-[11px] text-warning">{tFormat(locale, "maExportNoStart", { count: ctx.noStart })}</p>}
      {ctx.noFleetSince > 0 && (
        <p className="text-[11px] text-warning">{tFormat(locale, "maExportNoFleetSince", { count: ctx.noFleetSince })}</p>
      )}
      {fleetEmpty(ctx.state.fleet) ? (
        <p className="text-[11px] text-warning">{t(locale, "maFormNoFleet")}</p>
      ) : (
        <p className="text-[11px] text-muted-foreground">
          {tFormat(locale, "maExportFleetLine", {
            light: ctx.fleet[2].light,
            heavy: ctx.fleet[2].heavy,
            subs: ctx.subcontractors.length,
          })}
          {ctx.fleet[2].unknown > 0 ? ` ${tFormat(locale, "maExportFleetUnknown", { count: ctx.fleet[2].unknown })}` : ""}
        </p>
      )}
    </div>
  );
}
