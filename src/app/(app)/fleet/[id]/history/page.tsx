import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getVehicleHistory } from "@/lib/fleet/history";

export default async function VehicleHistoryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fleet")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);
  const data = await getVehicleHistory(session.organization.id, id, locale);
  if (!data) notFound();

  const sub = [
    [data.vehicle.make, data.vehicle.model].filter(Boolean).join(" "),
    `№ ${data.vehicle.fleet_number}`,
    data.currentDriver ? `👤 ${data.currentDriver}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="space-y-4">
      <Link href={`/fleet/${id}`} className="text-sm text-muted-foreground hover:underline">
        ← {t(locale, "back")}
      </Link>

      <div>
        <h1 className="text-xl font-extrabold tracking-wide">{data.vehicle.plate_number}</h1>
        <p className="text-xs text-muted-foreground">{sub}</p>
      </div>

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-3 text-sm font-semibold">{t(locale, "vehicleHistory")}</p>
        {data.events.length === 0 ? (
          <p className="text-sm text-muted-foreground">—</p>
        ) : (
          <ul className="space-y-3">
            {data.events.map((e, i) => (
              <li key={i} className="flex gap-3">
                <span className="mt-0.5 text-lg leading-none">{e.icon}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="truncate font-medium">{e.title}</p>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{e.date}</span>
                  </div>
                  {e.detail && (
                    <p className="truncate text-xs text-muted-foreground">{e.detail}</p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
