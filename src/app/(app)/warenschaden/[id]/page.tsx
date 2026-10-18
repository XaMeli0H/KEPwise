// Карточка требования Auftraggeber (спек «Экраны → Карточка»): шапка со сроком или итогом, метки
// связи с жалобой, водитель, бумага, посылки, файлы с типами, подпись (у «Найдено»), «Кто
// погасил» (у «Потеряно»), кнопки итога, лента и история. Ожидаемое (бумаги ещё нет) —
// «Бумага пришла» и «Внести вручную» вместо итога, с днями до «ohne Folgen».
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule, canAdmin } from "@/lib/auth/session";
import { resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { dateIn, formatDate, formatDateTime, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { authorNames } from "@/lib/auth/authors";
import { readEntityEvents } from "@/lib/audit/entity-events";
import { getComplaintPeopleNames, orgHolidays } from "@/lib/warenschaden/people-server";
import { getWarenschaden, getWarenschadenComments } from "@/lib/warenschaden/query";
import { signWarenschadenFiles } from "@/lib/warenschaden/files-server";
import { expectedDaysLeft } from "@/lib/warenschaden/list";
import { splitDraftOf } from "@/lib/warenschaden/form";
import { driverSourceLabel, faultLabel, fileKindLabel, kindLabel, statusLabel } from "@/lib/warenschaden/labels";
import { AppIcon } from "@/components/ui/app-icon";
import { AuthorLine } from "@/components/ui/author-line";
import { SearchBadge } from "@/components/warenschaden/search-badge";
import { LinkFlags } from "@/components/warenschaden/link-flags";
import { CloseActions, SplitEditor } from "@/components/warenschaden/close-actions";
import { WarenschadenFeed, type WarenschadenFeedComment } from "@/components/warenschaden/comment-feed";
import { ClaimHistory, claimHistoryDriverIds } from "@/components/warenschaden/claim-history";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const eur = (n: number, locale: Locale) => `${formatNumber(n, locale, 2)} €`;

/** Файлы одним списком: картинка — превью, PDF — ссылка; не подписался — «файл недоступен». */
function Files({
  paths,
  urls,
  locale,
  caption,
}: {
  paths: string[];
  urls: Map<string, string>;
  locale: Locale;
  caption?: (path: string) => string;
}) {
  return (
    <ul className="space-y-2">
      {paths.map((p, i) => {
        const url = urls.get(p) ?? null;
        const text = caption ? caption(p) : `${t(locale, "cfeedFile")} ${i + 1}`;
        return (
          <li key={p} className="space-y-1 text-sm">
            {!url ? (
              <span className="text-muted-foreground">
                {text} · {t(locale, "cfeedFileUnavailable")}
              </span>
            ) : p.endsWith(".pdf") ? (
              <a href={url} target="_blank" rel="noreferrer" className="underline">
                <AppIcon name="file" className="inline size-4 -translate-y-px" /> {text}
              </a>
            ) : (
              <a href={url} target="_blank" rel="noreferrer" className="block">
                <span className="block">{text}</span>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={url} alt={text} className="max-h-72 rounded-xl" />
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export default async function WarenschadenDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Не-uuid в адресе — «не найдено», а не падение запросов первой волны.
  if (!UUID.test(id)) notFound();
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "claims")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const orgId = session.organization.id;
  const tz = session.organization.timezone;
  const canEdit = canEditModule(session, "claims");
  const supabase = await createClient();
  // Правила Warenschaden — от головной организации (п. 7, как vacation_week).
  const head = session.company ?? session.organization;
  const faultRequired = head.warenschaden_fault_required ?? session.organization.warenschaden_fault_required ?? true;
  const expectDays = head.warenschaden_expect_days ?? session.organization.warenschaden_expect_days ?? 60;

  // Первая волна: требование (праздники нужны только сроку), лента и журнал — по id.
  const [data, comments, eventsRes] = await Promise.all([
    orgHolidays(session).then(({ holidays }) => getWarenschaden(orgId, id, { holidays, timeZone: tz })),
    getWarenschadenComments(orgId, id),
    // Без strict: отказ функции базы прячет блок «История», а не роняет карточку.
    readEntityEvents(supabase, orgId, { entityType: "warenschaden", entityId: id }, 50),
  ]);
  if (!data) notFound();
  const { claim, driverName, search, complaint, extraParcels } = data;
  const events = eventsRes.error ? null : eventsRes.data;

  // Вторая волна: ссылки на файлы, авторы, имена водителей из истории.
  const commentPaths = comments.flatMap((c) => c.file_paths ?? []);
  const [urls, authors, eventDrivers] = await Promise.all([
    // Служебным ключом после гарда и чтения строки своей организации: после переезда водителя
    // файлы лежат под папкой старого депо, подпись сессией их не видит.
    signWarenschadenFiles(session.organization, [
      ...claim.source_file_paths,
      ...claim.proof_file_paths,
      ...claim.split_file_paths,
      ...commentPaths,
    ]),
    authorNames(supabase, [claim.created_by, ...comments.flatMap((c) => [c.author_id, c.removed_by])]),
    events?.length
      ? getComplaintPeopleNames(orgId, claimHistoryDriverIds(events)).catch(() => new Map<string, string>())
      : Promise.resolve(new Map<string, string>()),
  ]);

  const admin = canAdmin(session);
  const feed: WarenschadenFeedComment[] = comments.map((c) => ({
    id: c.id,
    authorName: c.author_id ? (authors.get(c.author_id) ?? "") : "",
    at: formatDateTime(c.created_at, tz, locale),
    body: c.body,
    files: (c.file_paths ?? []).map((p) => ({ path: p, url: urls.get(p) ?? null, pdf: p.endsWith(".pdf") })),
    mayCancel: !c.removed_at && (c.author_id === session.userId || admin),
    removed: c.removed_at
      ? { by: c.removed_by ? (authors.get(c.removed_by) ?? "") : "", at: formatDateTime(c.removed_at, tz, locale) }
      : null,
  }));

  const expected = claim.status === "expected";
  const isOpen = claim.status === "open";
  const hasPaper = Boolean(claim.received_on);
  // Бумаги нет — ожидаемое или «ohne Folgen», закрытое сроком: пришедшая бумага дополняет его.
  const waitingPaper = !hasPaper && (expected || claim.status === "no_consequence");
  // Жалоба своей локации — ссылкой; есть ссылка, а жалоба не прочиталась или лежит в другой
  // локации компании — словами (п. 8): её карточка открывается только там.
  const ownComplaint = complaint && complaint.organization_id === orgId ? complaint : null;
  const complaintElsewhere = Boolean(claim.complaint_id) && !ownComplaint;
  const daysLeft = expected ? expectedDaysLeft(dateIn(claim.created_at, tz), expectDays, todayIn(tz)) : null;
  const row = (k: string, v: string | null | undefined) =>
    v ? (
      <p>
        <span className="text-muted-foreground">{t(locale, k)}:</span> {v}
      </p>
    ) : null;
  const hasPaperData = Boolean(
    claim.client_claim_no ||
      claim.letter_date ||
      claim.apl_date ||
      claim.weight_kg !== null ||
      claim.delivery_address ||
      claim.addressee ||
      claim.creditor_no ||
      claim.depot_code ||
      claim.invoice_note ||
      // Крестик без бумаги — догадка из жалобы (ожидаемое), а не «отмечено на бумаге».
      (hasPaper && claim.kind),
  );
  const fileCaption = (p: string) => fileKindLabel(claim.source_file_kinds?.[p] ?? "other", locale);

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="page-title break-all font-mono">{claim.parcel_number}</h1>
          <p className="text-xs text-muted-foreground">
            {/* Schaden-Nr. есть — она; бумаги нет — «бумаги ещё нет»; бумага без номера — только сумма. */}
            {[
              claim.client_claim_no ? (
                <span key="no">
                  {t(locale, "uhbClaimNo")} {claim.client_claim_no}
                </span>
              ) : !hasPaper ? (
                <span key="no" className="italic">
                  {t(locale, "uhbNoPaperYet")}
                </span>
              ) : null,
              hasPaper || claim.amount_eur !== null ? (
                <span key="sum" className="tabular-nums">
                  {claim.amount_eur !== null ? eur(claim.amount_eur, locale) : "—"}
                </span>
              ) : null,
            ]
              .filter(Boolean)
              .flatMap((el, i) => (i ? [" · ", el] : [el]))}
          </p>
          <AuthorLine
            label={t(locale, "authorResponsible")}
            name={claim.created_by ? authors.get(claim.created_by) : null}
            date={formatDate(claim.created_at, tz, locale)}
            className="mt-0.5"
          />
        </div>
        {canEdit && (
          <Link
            href={`/warenschaden/${claim.id}/edit`}
            className="flex min-h-11 shrink-0 items-center rounded-full border border-border bg-card px-3 text-sm"
          >
            {t(locale, "edit")}
          </Link>
        )}
      </div>

      {/* Срок поиска (в поиске), дни до «ohne Folgen» (ожидается) или итог (закрыто). */}
      <section className="space-y-2 rounded-2xl bg-card p-4 text-sm shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{statusLabel(claim.status, locale)}</span>
          <SearchBadge search={search} locale={locale} />
          {daysLeft !== null && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
              {tFormat(locale, "uhbExpectedDaysLeft", { n: daysLeft })}
            </span>
          )}
        </div>
        {isOpen && claim.search_due_at && (
          <p className="text-muted-foreground">
            {tFormat(locale, "uhbSearchDue", { date: formatDate(claim.search_due_at, tz, locale) })}
          </p>
        )}
        {claim.closed_at && (
          <p className="text-muted-foreground">
            {tFormat(locale, "uhbClosedOn", { date: formatDate(claim.closed_at, tz, locale) })}
          </p>
        )}
        {claim.closing_note && (
          <p className="whitespace-pre-wrap">
            <span className="text-muted-foreground">{t(locale, "uhbClosingNote")}:</span> {claim.closing_note}
          </p>
        )}
        {claim.amount_mismatch && <p className="text-xs text-warning">{t(locale, "uhbAmountMismatch")}</p>}
        {(claim.no_prior_complaint || claim.prior_signature) && (
          <div className="space-y-1">
            <LinkFlags noPrior={claim.no_prior_complaint} priorSignature={claim.prior_signature} locale={locale} />
            {claim.no_prior_complaint && <p className="text-xs text-danger">{t(locale, "uhbNoPriorHint")}</p>}
            {claim.prior_signature && <p className="text-xs text-warning">{t(locale, "uhbPriorSignatureHint")}</p>}
          </div>
        )}
        {ownComplaint && (
          <Link prefetch={false} href={`/complaints/${ownComplaint.id}`} className="inline-block font-medium underline">
            {t(locale, "uhbComplaint")} ·{" "}
            {ownComplaint.client_task_no || formatDate(ownComplaint.occurred_on, null, locale)}
          </Link>
        )}
        {complaintElsewhere && <p className="text-muted-foreground">{t(locale, "uhbComplaintOtherDepot")}</p>}
        {waitingPaper && canEdit && (
          <div className="flex flex-wrap gap-2 pt-1">
            <Link
              prefetch={false}
              href={`/warenschaden/from-files?parcel=${encodeURIComponent(claim.parcel_number)}`}
              className="flex min-h-11 flex-1 items-center justify-center rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground"
            >
              {t(locale, "uhbPaperArrived")}
            </Link>
            <Link
              prefetch={false}
              href={`/warenschaden/new?expected=${claim.id}`}
              className="flex min-h-11 flex-1 items-center justify-center rounded-full border border-border bg-card px-4 text-sm font-medium"
            >
              {t(locale, "uhbEnterManually")}
            </Link>
          </div>
        )}
      </section>

      {/* Водитель: источник; в поиске — сказать лично (push водителю отложен, спек). */}
      <section className="space-y-1 rounded-2xl bg-card p-4 text-sm shadow-sm">
        <p className="text-sm font-semibold">{t(locale, "complaintDriver")}</p>
        <p>{driverName || <span className="text-warning">{t(locale, "cdrvUnknown")}</span>}</p>
        {claim.driver_id && claim.driver_source && (
          <p className="text-xs text-muted-foreground">{driverSourceLabel(claim.driver_source, locale)}</p>
        )}
        {row("cformTourNo", claim.client_tour_no)}
        {isOpen && claim.driver_id && claim.search_due_at && (
          <p className="text-xs text-warning">
            {tFormat(locale, "uhbTellDriver", { date: formatDate(claim.search_due_at, tz, locale) })}
          </p>
        )}
      </section>

      {hasPaperData && (
        <section className="space-y-1 rounded-2xl bg-card p-4 text-sm shadow-sm">
          <p className="text-sm font-semibold">{t(locale, "uhbFormPaper")}</p>
          {row("uhbClaimNo", claim.client_claim_no)}
          {row("uhbKindOnPaper", hasPaper && claim.kind ? kindLabel(claim.kind, locale) : "")}
          {row("uhbAmount", claim.amount_eur !== null ? eur(claim.amount_eur, locale) : "")}
          {row("uhbReceivedOn", claim.received_on ? formatDate(claim.received_on, null, locale) : "")}
          {row("uhbLetterDate", claim.letter_date ? formatDate(claim.letter_date, null, locale) : "")}
          {row("uhbAplDate", claim.apl_date ? formatDate(claim.apl_date, null, locale) : "")}
          {row("uhbWeight", claim.weight_kg !== null ? formatNumber(claim.weight_kg, locale, 2) : "")}
          {row("uhbDeliveryAddress", claim.delivery_address)}
          {row("uhbAddressee", claim.addressee)}
          {row("uhbCreditorNo", claim.creditor_no)}
          {row("uhbDepot", claim.depot_code)}
          {row("uhbInvoiceNote", claim.invoice_note)}
        </section>
      )}

      <section className="space-y-1 rounded-2xl bg-card p-4 text-sm shadow-sm">
        <p className="text-sm font-semibold">{t(locale, "ccardParcels")}</p>
        <ul className="space-y-0.5 font-mono text-sm">
          {[claim.parcel_number, ...extraParcels].filter(Boolean).map((p) => (
            <li key={p} className="break-all">
              {p}
            </li>
          ))}
        </ul>
      </section>

      {claim.source_file_paths.length > 0 && (
        <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm font-semibold">{t(locale, "uhbFiles")}</p>
          <Files paths={claim.source_file_paths} urls={urls} locale={locale} caption={fileCaption} />
        </section>
      )}

      {claim.status === "found" && claim.proof_file_paths.length > 0 && (
        <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm font-semibold">{t(locale, "uhbProofFiles")}</p>
          <Files paths={claim.proof_file_paths} urls={urls} locale={locale} />
        </section>
      )}

      {claim.status === "lost" && (
        <section className="space-y-2 rounded-2xl bg-card p-4 text-sm shadow-sm">
          <p className="text-sm font-semibold">{t(locale, "uhbWhoPaid")}</p>
          {claim.company_eur !== null && (
            <div className="grid grid-cols-2 gap-2 tabular-nums">
              <p>
                <span className="block text-xs text-muted-foreground">{t(locale, "uhbSplitCompanyEur")}</span>
                {eur(claim.company_eur, locale)}
              </p>
              <p>
                <span className="block text-xs text-muted-foreground">{t(locale, "uhbSplitDriverEur")}</span>
                {eur(claim.driver_eur ?? 0, locale)}
              </p>
            </div>
          )}
          {row("uhbFaultLevel", claim.fault_level ? faultLabel(claim.fault_level, locale) : "")}
          {claim.split_comment && (
            <p className="whitespace-pre-wrap">
              <span className="text-muted-foreground">{t(locale, "uhbSplitComment")}:</span> {claim.split_comment}
            </p>
          )}
          {claim.split_file_paths.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">{t(locale, "uhbSplitFile")}</p>
              <Files paths={claim.split_file_paths} urls={urls} locale={locale} />
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t(locale, "uhbSplitNote")}</p>
          {canEdit && (
            <SplitEditor
              id={claim.id}
              orgId={orgId}
              amount={claim.amount_eur}
              hasDriver={Boolean(claim.driver_id)}
              faultRequired={faultRequired}
              initial={splitDraftOf(claim, claim.amount_eur)}
            />
          )}
        </section>
      )}

      {canEdit && (
        <CloseActions
          id={claim.id}
          orgId={orgId}
          status={claim.status}
          hasPaper={hasPaper}
          amount={claim.amount_eur}
          hasDriver={Boolean(claim.driver_id)}
          faultRequired={faultRequired}
        />
      )}

      <WarenschadenFeed claimId={claim.id} orgId={orgId} canEdit={canEdit} comments={feed} />

      {events && <ClaimHistory events={events} locale={locale} timeZone={tz} driverNames={eventDrivers} />}
    </div>
  );
}
