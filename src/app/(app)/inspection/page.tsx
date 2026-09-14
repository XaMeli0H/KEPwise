import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import { getInspectionOverview } from "@/lib/inspection/query";

export default async function InspectionPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "inspection") && !hasModuleAccess(session, "fleet")) {
    redirect(homePath(session));
  }
  const locale = resolveLocale(session.profile?.locale);
  const rows = await getInspectionOverview(session.organization.id);
  const dueCount = rows.filter((r) => r.due).length;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t(locale, "walkaround")}</h1>
        <span className="rounded-full bg-card px-3 py-1 text-xs text-muted-foreground shadow-sm">
          {t(locale, "inspectionDue")}: <span className={dueCount ? "font-semibold text-danger" : ""}>{dueCount}</span>
        </span>
      </div>

      <p className="text-xs text-muted-foreground">
        {tFormat(locale, "inspectionHint", { months: session.organization.inspection_interval_months ?? 2 })}
      </p>

      <div className="space-y-2">
        {rows.length === 0 && (
          <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{t(locale, "noVehicles")}</p>
        )}
        {rows.map((r) => (
          <Link
            key={r.vehicleId}
            href={`/inspection/${r.vehicleId}`}
            className="flex items-center justify-between gap-3 rounded-2xl bg-card p-4 shadow-sm"
          >
            <div className="min-w-0">
              <p className="font-semibold">
                {r.plateNumber}
                <span className="text-xs font-normal text-muted-foreground"> · {[r.make, r.model].filter(Boolean).join(" ")}</span>
              </p>
              <p className="truncate text-xs text-muted-foreground">
                № {r.fleetNumber}
                {r.driverName ? ` · ${r.driverName}` : ""}
                {r.lastInspectedOn
                  ? ` · ${t(locale, "inspectionLast")}: ${formatDate(r.lastInspectedOn, null, locale)}`
                  : ` · ${t(locale, "inspectionNever")}`}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2 text-xs">
              {r.condition != null && (
                <span className="rounded-full bg-muted px-2 py-0.5 font-semibold text-muted-foreground">
                  {r.condition}/10
                </span>
              )}
              <span
                className={`rounded-full px-2 py-0.5 font-medium ${
                  r.due ? "bg-danger/15 text-danger" : "bg-success/15 text-success"
                }`}
              >
                {r.due ? t(locale, "inspectionDueShort") : t(locale, "inspectionOk")}
              </span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
