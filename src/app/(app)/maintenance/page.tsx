import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getRepairOverview } from "@/lib/maintenance/query";
import { SectionMenu } from "@/components/ui/section-menu";

export default async function MaintenancePage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "maintenance")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);

  const vehicles = await getRepairOverview(session.organization.id);
  // Сначала с открытыми ремонтами, потом по недавней активности, потом без ремонтов.
  vehicles.sort((a, b) => {
    if (b.openCount !== a.openCount) return b.openCount - a.openCount;
    return (b.lastOccurredOn ?? "").localeCompare(a.lastOccurredOn ?? "");
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t(locale, "maintenance")}</h1>
        <SectionMenu items={[{ label: t(locale, "exportExcel"), href: "/api/maintenance/export", icon: "📊" }]} />
      </div>

      <div className="space-y-2">
        {vehicles.map((v) => (
          <Link
            key={v.vehicleId}
            href={`/maintenance/vehicle/${v.vehicleId}`}
            className="flex items-center justify-between gap-3 rounded-2xl bg-card p-4 shadow-sm transition duration-100 active:scale-[0.99]"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="text-base font-extrabold tracking-wide">{v.plateNumber}</p>
                {v.openCount > 0 && (
                  <span className="rounded-full bg-danger/15 px-2 py-0.5 text-xs font-medium text-danger">
                    {v.openCount} {t(locale, "repairsOpen")}
                  </span>
                )}
              </div>
              <p className="truncate text-xs text-muted-foreground">
                {[v.make, v.model].filter(Boolean).join(" ")}
                {(v.make || v.model) ? " · " : ""}№ {v.fleetNumber}
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p className="font-semibold tabular-nums">{v.total.toFixed(0)} €</p>
              <p className="text-xs text-muted-foreground">
                {v.count} {t(locale, "repairsCount")}
              </p>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
