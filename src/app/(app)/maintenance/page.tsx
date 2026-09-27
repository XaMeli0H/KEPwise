import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import { getRepairOverview } from "@/lib/maintenance/query";

// Ремонты живут во вкладке «Мастерская» карточки машины (/fleet/[id]?tab=repairs).
// У кого есть автопарк — ведём в его список, как и раньше.
//
// Мастер цеха с одним правом «Мастерская» список автопарка не открывает: ссылка
// «Ремонты» из хаба мастерской уводила его через /fleet на главную молча (M5,
// 27.09). Для него здесь — короткий список машин со счётчиком ремонтов, из
// которого он попадает прямо во вкладку ремонтов нужной машины.
export default async function MaintenancePage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (isAdmin(session) || hasModuleAccess(session, "fleet")) redirect("/fleet");
  if (!hasModuleAccess(session, "maintenance")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const rows = await getRepairOverview(session.organization.id);

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "workshopRepairs")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "workshopRepairsDesc")}</p>
      </div>
      {rows.length === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{t(locale, "noVehicles")}</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.vehicleId}>
              <Link
                prefetch={false}
                href={`/fleet/${r.vehicleId}?tab=repairs`}
                className="flex min-h-11 items-center justify-between gap-3 rounded-2xl bg-card p-3 shadow-sm"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-extrabold tracking-wide">{r.plateNumber}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[r.make, r.model].filter(Boolean).join(" ")} · № {r.fleetNumber}
                    {r.lastOccurredOn ? ` · ${formatDate(r.lastOccurredOn, tz, locale)}` : ""}
                  </span>
                </span>
                <span className="shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                  <span className="block">
                    {r.count} {t(locale, "repairsCount")}
                    {r.openCount > 0 ? ` · ${r.openCount} ${t(locale, "repairOpen")}` : ""}
                  </span>
                  <span className="block font-semibold text-foreground">{formatNumber(r.total, locale, 0)} €</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
