import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getComplaints } from "@/lib/complaints/query";
import { typeLabel, glsLabel, internalLabel } from "@/lib/complaints/labels";

export default async function ComplaintsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "claims")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);
  const complaints = await getComplaints(session.organization.id);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t(locale, "claims")}</h1>
        <div className="flex gap-2">
          <a href="/api/complaints/export" className="rounded-xl border border-border bg-card px-3 py-2 text-sm">
            {t(locale, "fuelExportCsv")}
          </a>
          <Link href="/complaints/new" className="rounded-xl bg-accent px-3 py-2 text-sm font-medium text-accent-foreground">
            {t(locale, "complaintAdd")}
          </Link>
        </div>
      </div>

      {complaints.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(locale, "complaintNone")}</p>
      ) : (
        <div className="space-y-2">
          {complaints.map((c) => (
            <Link key={c.id} href={`/complaints/${c.id}`} className="block rounded-2xl bg-card p-4 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold">
                    {c.parcel_number || typeLabel(c.type, locale)}{" "}
                    <span className="text-xs font-normal text-muted-foreground">· {c.occurred_on}</span>
                  </p>
                  <p className="truncate text-sm text-muted-foreground">
                    {c.driverName} · {typeLabel(c.type, locale)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    GLS: {glsLabel(c.gls_status, locale)} · {internalLabel(c.internal_status, locale)}
                    {c.overdue ? (
                      <span className="text-danger"> · ⚠ {t(locale, "complaintOverdue")}</span>
                    ) : null}
                  </p>
                </div>
                {c.value > 0 && <p className="shrink-0 pl-2 text-right font-semibold">{c.value.toFixed(0)} €</p>}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
