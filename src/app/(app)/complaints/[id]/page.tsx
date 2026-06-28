import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getComplaint } from "@/lib/complaints/query";
import { typeLabel } from "@/lib/complaints/labels";
import { StatusForm } from "@/components/complaints/status-form";

export default async function ComplaintDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "claims")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);
  const data = await getComplaint(session.organization.id, id);
  if (!data) notFound();

  const { complaint, driverName, overdue } = data;
  const canEdit = canEditModule(session, "claims");

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">
            {complaint.parcel_number || typeLabel(complaint.type, locale)}
          </h1>
          <p className="text-xs text-muted-foreground">
            {complaint.occurred_on} · {driverName} · {typeLabel(complaint.type, locale)}
          </p>
        </div>
        {canEdit && (
          <Link
            href={`/complaints/${complaint.id}/edit`}
            className="shrink-0 rounded-xl border border-border bg-card px-3 py-2 text-sm"
          >
            {t(locale, "edit")}
          </Link>
        )}
      </div>

      {overdue && (
        <p className="rounded-xl bg-danger/15 px-3 py-2 text-sm text-danger">
          ⚠ {t(locale, "complaintOverdue")}
        </p>
      )}

      <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm text-sm">
        <p className="text-foreground">{complaint.description}</p>
        {complaint.value > 0 && (
          <p className="text-muted-foreground">
            {t(locale, "complaintValue")}: {complaint.value.toFixed(2)} €
          </p>
        )}
      </section>

      {canEdit && (
        <StatusForm id={complaint.id} gls={complaint.gls_status} internal={complaint.internal_status} />
      )}
    </div>
  );
}
