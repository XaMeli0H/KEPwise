import Link from "next/link";
import { orgHolidays, getComplaintTours, getComplaintPeopleNames } from "@/lib/complaints/people-server";
import { homePath } from "@/lib/auth/home";
import { notFound, redirect } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule, canAdmin } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate, formatDateTime, formatNumber } from "@/lib/i18n/datetime";
import { getComplaint, getComplaintExtraParcels } from "@/lib/complaints/query";
import { kindLabel, statusLabel, driverSourceLabel } from "@/lib/complaints/labels";
import { driverNeedsCheck } from "@/lib/complaints/list";
import { readEntityEvents } from "@/lib/audit/entity-events";
import { signComplaintFiles } from "@/lib/complaints/files-server";
import { CloseActions } from "@/components/complaints/close-actions";
import { CommentFeed, type FeedComment } from "@/components/complaints/comment-feed";
import { ComplaintHistory, historyDriverIds } from "@/components/complaints/complaint-history";
import { DeadlineBadge } from "@/components/complaints/deadline-badge";
import { WarenschadenBlock } from "@/components/complaints/warenschaden-block";
import { getWarenschadenForComplaint } from "@/lib/warenschaden/query";
import { AuthorLine } from "@/components/ui/author-line";
import { authorNames } from "@/lib/auth/authors";
import type { ComplaintComment } from "@/types/database";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CommentRow = Pick<ComplaintComment, "id" | "author_id" | "body" | "file_paths" | "created_at" | "removed_at" | "removed_by">;

export default async function ComplaintDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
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

  // Первая волна: жалоба, доп. посылки, лента, журнал и требование Auftraggeber зависят только от id.
  // Праздники нужны только жалобе — остальные чтения не ждут их.
  const [{ data, stateMissing }, extraParcels, commentsRes, eventsRes, warenschaden] = await Promise.all([
    orgHolidays(session).then(async ({ holidays, stateMissing }) => ({
      data: await getComplaint(orgId, id, { holidays, timeZone: tz }),
      stateMissing,
    })),
    getComplaintExtraParcels(orgId, id),
    readAll<CommentRow>((from, to) =>
      supabase
        .from("complaint_comments")
        .select("id, author_id, body, file_paths, created_at, removed_at, removed_by")
        .eq("organization_id", orgId)
        .eq("complaint_id", id)
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
    // Без strict: отказ функции базы прячет блок «История», а не роняет карточку.
    readEntityEvents(supabase, orgId, { entityType: "complaint", entityId: id }, 50),
    // Мягко: сбой чтения требования прячет блок Warenschaden, а не роняет карточку жалобы.
    getWarenschadenForComplaint(session.organization, id).catch((e) => {
      console.error("[complaints/card] warenschaden read failed:", e instanceof Error ? e.message : e);
      return undefined;
    }),
  ]);
  if (!data) notFound();
  if (commentsRes.error) throw new Error(`complaint_comments read failed: ${commentsRes.error.message}`);

  const { complaint, driverName, deadline } = data;
  const comments = commentsRes.data;
  const events = eventsRes.error ? null : eventsRes.data;
  const commentPaths = comments.flatMap((c) => c.file_paths ?? []);

  // Вторая волна: имена, ссылки на файлы, номер тура — всё по данным первой.
  const [tourNumber, fileUrls, authors, eventDrivers] = await Promise.all([
    // Снимок Tour-Nr с бумаги — истина; по ссылке на тур ищем, только если снимка нет.
    complaint.client_tour_no
      ? Promise.resolve(complaint.client_tour_no)
      : complaint.tour_id
        ? getComplaintTours(orgId).then((tours) => tours.find((x) => x.id === complaint.tour_id)?.tour_number ?? null)
        : Promise.resolve(null),
    // Служебным ключом после гарда и чтения строки своей организации: после переезда
    // водителя файлы лежат под папкой старого депо (М7), подпись сессией их не видит.
    signComplaintFiles(session.organization, [...complaint.source_photo_paths, ...commentPaths]),
    // Ответственный — тот, кто завёл жалобу (решение владельца 05.10); авторы ленты.
    authorNames(supabase, [
      complaint.recorded_by,
      ...comments.flatMap((c) => [c.author_id, c.removed_by]),
    ]),
    events?.length
      ? getComplaintPeopleNames(orgId, historyDriverIds(events)).catch(() => new Map<string, string>())
      : Promise.resolve(new Map<string, string>()),
  ]);

  // Не подписалось — показываем «файл недоступен», а не прячем: человек должен знать,
  // что бумага была.
  const photos = complaint.source_photo_paths.map((p) => ({ path: p, url: fileUrls.get(p) ?? null }));

  const admin = canAdmin(session);
  const feed: FeedComment[] = comments.map((c) => ({
    id: c.id,
    authorName: c.author_id ? (authors.get(c.author_id) ?? "") : "",
    at: formatDateTime(c.created_at, tz, locale),
    body: c.body,
    files: (c.file_paths ?? []).map((p) => ({ path: p, url: fileUrls.get(p) ?? null, pdf: p.endsWith(".pdf") })),
    mayCancel: !c.removed_at && (c.author_id === session.userId || admin),
    removed: c.removed_at
      ? { by: c.removed_by ? (authors.get(c.removed_by) ?? "") : "", at: formatDateTime(c.removed_at, tz, locale) }
      : null,
  }));

  const title = complaint.client_task_no || complaint.parcel_number || kindLabel(complaint.kind, locale);
  const isOpen = complaint.status === "open";
  const flags = complaint.client_flags ?? {};
  const flagTexts = [
    flags.warning ? t(locale, "cformFlagWarning") : "",
    flags.interview ? t(locale, "cformFlagInterview") : "",
    flags.geo_match ? t(locale, "cformFlagGeo") : "",
  ].filter(Boolean);
  const hasDoc = Boolean(
    complaint.client_task_status ||
      complaint.carrier_category ||
      complaint.carrier_reason ||
      complaint.delivery_address ||
      complaint.delivered_at ||
      complaint.delivered_info ||
      complaint.info_raw ||
      complaint.handwritten_note ||
      flagTexts.length,
  );
  const needsCheck = driverNeedsCheck(complaint);
  const row = (k: string, v: string | null | undefined) =>
    v ? (
      <p>
        <span className="text-muted-foreground">{t(locale, k)}:</span> {v}
      </p>
    ) : null;

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="page-title break-words">{title}</h1>
          <p className="text-xs text-muted-foreground">
            {kindLabel(complaint.kind, locale)} · {t(locale, "cformReceivedOn")} {formatDate(complaint.occurred_on, null, locale)}
          </p>
          <AuthorLine
            label={t(locale, "authorResponsible")}
            name={complaint.recorded_by ? authors.get(complaint.recorded_by) : null}
            date={formatDate(complaint.recorded_at, null, locale)}
            className="mt-0.5"
          />
        </div>
        {canEdit && (
          <Link
            href={`/complaints/${complaint.id}/edit`}
            className="shrink-0 rounded-full border border-border bg-card px-3 py-2 text-sm"
          >
            {t(locale, "edit")}
          </Link>
        )}
      </div>

      {/* Таймер (открытая) или итог (ждёт Auftraggeber / закрыта). */}
      <section className="space-y-1 rounded-2xl bg-card p-4 text-sm shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{statusLabel(complaint.status, locale)}</span>
          <DeadlineBadge deadline={deadline} locale={locale} />
        </div>
        {isOpen && complaint.due_at && complaint.kind !== "information" && (
          <p className="text-muted-foreground">
            {t(locale, "cformDue")}: {formatDate(complaint.due_at, tz, locale)}
            {complaint.due_from_document ? ` · ${t(locale, "cformDueFromDoc")}` : ""}
          </p>
        )}
        {isOpen && complaint.kind === "information" && <p className="text-muted-foreground">{t(locale, "cformDueNone")}</p>}
        {isOpen && complaint.due_legacy && <p className="text-muted-foreground">{t(locale, "cformDueLegacy")}</p>}
        {isOpen && stateMissing && complaint.due_at && !complaint.due_from_document && (
          <p className="text-xs text-warning">
            {t(locale, "wtTemplateNoteNoState")}{" "}
            {canEditModule(session, "depots") && session.company ? (
              <Link prefetch={false} href="/settings/depots" className="font-medium underline">
                {t(locale, "holidaysNoStateSet")}
              </Link>
            ) : null}
          </p>
        )}
        {complaint.closed_at && (
          <p className="text-muted-foreground">
            {tFormat(locale, "ccardClosedOn", { date: formatDate(complaint.closed_at, tz, locale) })}
          </p>
        )}
      </section>

      {/* Водитель: источник и пометка «проверить» (текущее закрепление, дата поступления). */}
      <section className="space-y-1 rounded-2xl bg-card p-4 text-sm shadow-sm">
        <p className="text-sm font-semibold">{t(locale, "complaintDriver")}</p>
        <p>
          {driverName || <span className="text-warning">{t(locale, "cdrvUnknown")}</span>}
          {needsCheck && (
            <span className="ml-2 rounded-full bg-warning/15 px-2 py-0.5 text-xs font-medium text-warning">
              {t(locale, "cformDriverCheck")}
            </span>
          )}
        </p>
        {complaint.driver_id && complaint.driver_source && (
          <p className="text-xs text-muted-foreground">{driverSourceLabel(complaint.driver_source, locale)}</p>
        )}
        {complaint.driver_id && complaint.driver_by_received_date && complaint.driver_source !== "manual" && (
          <p className="text-xs text-warning">{t(locale, "cformDriverByReceived")}</p>
        )}
        {tourNumber && row("cformTourNo", tourNumber)}
        {row("cformVehicleNo", complaint.client_vehicle_no)}
        {row("cformClientDriver", complaint.client_driver_name)}
      </section>

      {warenschaden !== undefined && (
        <WarenschadenBlock
          claim={warenschaden}
          orgId={orgId}
          memberOrgIds={session.depots.map((d) => d.id)}
          complaintId={complaint.id}
          complaintStatus={complaint.status}
          canEdit={canEdit}
          locale={locale}
          timeZone={tz}
        />
      )}

      <section className="space-y-1 rounded-2xl bg-card p-4 text-sm shadow-sm">
        <p className="text-sm font-semibold">{t(locale, "ccardParcels")}</p>
        <ul className="space-y-0.5 font-mono text-sm">
          {[complaint.parcel_number, ...extraParcels].filter(Boolean).map((p) => (
            <li key={p} className="break-all">{p}</li>
          ))}
        </ul>
        {complaint.description && <p className="whitespace-pre-wrap pt-2">{complaint.description}</p>}
        {complaint.value > 0 && (
          <p className="text-muted-foreground">
            {t(locale, "complaintValue")}: {formatNumber(complaint.value, locale, 2)} €
          </p>
        )}
      </section>

      {hasDoc && (
        <section className="space-y-1 rounded-2xl bg-card p-4 text-sm shadow-sm">
          <p className="text-sm font-semibold">{t(locale, "cformClientDoc")}</p>
          {row("cformClientStatus", complaint.client_task_status)}
          {row("cformCategory", complaint.carrier_category)}
          {row("cformReason", complaint.carrier_reason)}
          {row("cformDeliveryAddress", complaint.delivery_address)}
          {row("cformDeliveredAt", complaint.delivered_at ? formatDateTime(complaint.delivered_at, tz, locale) : "")}
          {row("cformDeliveredInfo", complaint.delivered_info)}
          {flagTexts.length > 0 && <p>{flagTexts.join(" · ")}</p>}
          {complaint.info_raw && <p className="whitespace-pre-wrap text-muted-foreground">{complaint.info_raw}</p>}
          {complaint.handwritten_note && (
            <p>
              <span className="text-muted-foreground">{t(locale, "cformHandwritten")}:</span> {complaint.handwritten_note}{" "}
              <span className="text-xs text-warning">({t(locale, "cformHandwrittenHint")})</span>
            </p>
          )}
        </section>
      )}

      {complaint.task_events.length > 0 && (
        <details className="rounded-2xl bg-card p-4 text-sm shadow-sm">
          <summary className="cursor-pointer font-semibold">
            {t(locale, "ccardTaskEvents")} ({complaint.task_events.length})
          </summary>
          <ul className="mt-2 space-y-1.5 text-xs">
            {complaint.task_events.map((e, i) => (
              <li key={i} className="break-words">
                <span className="text-muted-foreground">{[e.at, e.location].filter(Boolean).join(" · ")}</span>{" "}
                {[e.event_no, e.code, e.type, e.cause, e.info].filter(Boolean).join(" · ")}
              </li>
            ))}
          </ul>
        </details>
      )}

      {complaint.parcel_events.length > 0 && (
        <details className="rounded-2xl bg-card p-4 text-sm shadow-sm">
          <summary className="cursor-pointer font-semibold">
            {t(locale, "ccardParcelEvents")} ({complaint.parcel_events.length})
          </summary>
          <ul className="mt-2 space-y-1.5 text-xs">
            {complaint.parcel_events.map((e, i) => (
              <li key={i} className="break-words">
                <span className="text-muted-foreground">{[e.at, e.location].filter(Boolean).join(" · ")}</span>{" "}
                {[e.event_no, e.event, e.cause, e.info].filter(Boolean).join(" · ")}
              </li>
            ))}
          </ul>
        </details>
      )}

      {photos.length > 0 && (
        <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          <h2 className="text-sm font-medium text-muted-foreground">{t(locale, "complaintPhoto")}</h2>
          <div className="flex flex-wrap gap-2">
            {photos.map((p) =>
              !p.url ? (
                <span key={p.path} className="text-sm text-muted-foreground">
                  {t(locale, "cfeedFileUnavailable")}
                </span>
              ) : p.path.endsWith(".pdf") ? (
                <a key={p.path} href={p.url} target="_blank" rel="noreferrer" className="text-sm underline">
                  <AppIcon name="file" className="inline size-4 -translate-y-px" /> PDF
                </a>
              ) : (
                <a key={p.path} href={p.url} target="_blank" rel="noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt="" className="max-h-72 rounded-xl" />
                </a>
              ),
            )}
          </div>
        </section>
      )}

      {canEdit && <CloseActions id={complaint.id} orgId={orgId} status={complaint.status} />}

      <CommentFeed complaintId={complaint.id} orgId={orgId} canEdit={canEdit} comments={feed} />

      {events && <ComplaintHistory events={events} locale={locale} timeZone={tz} driverNames={eventDrivers} />}
    </div>
  );
}
