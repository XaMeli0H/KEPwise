import Link from "next/link";
import { orgHolidays, getComplaintTours } from "@/lib/complaints/people-server";
import { homePath } from "@/lib/auth/home";
import { notFound, redirect } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import { getComplaint } from "@/lib/complaints/query";
import { typeLabel } from "@/lib/complaints/labels";
import { getSignedUrls } from "@/lib/storage/client";
import { StatusForm } from "@/components/complaints/status-form";
import { AuthorLine } from "@/components/ui/author-line";
import { authorNames } from "@/lib/auth/authors";

export default async function ComplaintDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "claims")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const { holidays } = await orgHolidays(session);
  const data = await getComplaint(session.organization.id, id, { holidays, timeZone: session.organization.timezone });
  if (!data) notFound();

  const { complaint, driverName, deadline } = data;
  const overdue = deadline.tone === "overdue";
  const canEdit = canEditModule(session, "claims");

  // Номер тура (Vision предзаполняет из Tour-Nr на бумаге) и ссылки на фото
  // бумаг независимы — одной волной. Битые ключи фото не роняют страницу.
  const [tourNumber, photoUrls, authors] = await Promise.all([
    // Снимок Tour-Nr с бумаги — истина; по ссылке на тур ищем, только если снимка нет.
    complaint.gls_tour_no
      ? Promise.resolve(complaint.gls_tour_no)
      : complaint.tour_id
        ? getComplaintTours(session.organization.id).then(
            (tours) => tours.find((x) => x.id === complaint.tour_id)?.tour_number ?? null,
          )
        : Promise.resolve(null),
    complaint.source_photo_paths.length
      ? getSignedUrls("documents", complaint.source_photo_paths, 3600)
      : Promise.resolve(new Map<string, string>()),
    // Ответственный — тот, кто завёл жалобу (решение владельца 05.10).
    createClient().then((supabase) => authorNames(supabase, [complaint.recorded_by])),
  ]);
  const photos = complaint.source_photo_paths
    .map((p) => ({ path: p, url: photoUrls.get(p) }))
    .filter((p): p is { path: string; url: string } => Boolean(p.url));

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="page-title">
            {complaint.parcel_number || typeLabel(complaint.type, locale)}
          </h1>
          <p className="text-xs text-muted-foreground">
            {formatDate(complaint.occurred_on, null, locale)} · {driverName || t(locale, "noDriver")} · {typeLabel(complaint.type, locale)}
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

      {overdue && (
        <p className="rounded-xl bg-danger/15 px-3 py-2 text-sm text-danger">
          <AppIcon name="warn" className="inline size-4 -translate-y-px" /> {t(locale, "complaintOverdue")}
        </p>
      )}

      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm text-sm">
        <p className="text-foreground">{complaint.description}</p>
        {tourNumber && (
          <p className="text-muted-foreground">
            {t(locale, "tour")}: {tourNumber}
          </p>
        )}
        {complaint.value > 0 && (
          <p className="text-muted-foreground">
            {t(locale, "complaintValue")}: {formatNumber(complaint.value, locale, 2)} €
          </p>
        )}
      </section>

      {photos.length > 0 && (
        <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          <h2 className="text-sm font-medium text-muted-foreground">{t(locale, "complaintPhoto")}</h2>
          <div className="flex flex-wrap gap-2">
            {photos.map((p) =>
              p.path.endsWith(".pdf") ? (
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

      {canEdit && (
        <StatusForm id={complaint.id} gls={complaint.gls_status} internal={complaint.internal_status} />
      )}
    </div>
  );
}
