import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, hasModuleAccess, hasOrgContext, isAdmin } from "@/lib/auth/session";
import { workshopPageRights } from "@/lib/workshop/require-server";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getVehicleHistory } from "@/lib/fleet/history";
import { AppIcon } from "@/components/ui/app-icon";
import { OdometerTraceBadge } from "@/components/fleet/odometer-trace-badge";

export default async function VehicleHistoryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!hasOrgContext(session)) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fleet")) redirect(homePath(session));
  // Акт — чтение: маршруты актов передачи и ремонта пускают по праву просмотра, и фирма
  // «только чтение» свои документы видит. Условие — то же, что в карточке машины.
  const showReportLinks = hasModuleAccess(session, "fleet");
  const locale = resolveLocale(session.profile?.locale);
  const data = await getVehicleHistory(
    session.organization,
    id,
    locale,
    session.organization.timezone,
    // Ссылка на ремонт ведёт в Веркштат — только с правом на него (решает право фирмы, не локации).
    workshopPageRights(session).then((r) => r.view),
  );
  if (!data) notFound();

  const sub = [
    [data.vehicle.make, data.vehicle.model].filter(Boolean).join(" "),
    data.currentDriver ?? "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="space-y-4">
      <div className="split-lead">
        <h1 className="text-xl font-extrabold tracking-wide">{data.vehicle.plate_number}</h1>
        <p className="text-xs text-muted-foreground">{sub}</p>
      </div>

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-3 text-sm font-semibold">{t(locale, "vehicleHistory")}</p>
        {data.events.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t(locale, "historyNone")}</p>
        ) : (
          <ul className="space-y-3">
            {data.events.map((e, i) => (
              <li key={i} className="flex gap-3">
                <AppIcon name={e.icon} className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="truncate font-medium">
                      {e.href ? (
                        <Link prefetch={false} href={e.href} className="underline-offset-2 hover:underline">
                          {e.title}
                        </Link>
                      ) : (
                        e.title
                      )}
                    </p>
                    <span className="flex shrink-0 items-center gap-2 text-xs tabular-nums text-muted-foreground">
                      {e.reportUrl && showReportLinks && (
                        <a
                          href={e.reportUrl}
                          target="_blank"
                          rel="noopener"
                          aria-label={e.reportLabel ?? t(locale, "historyReportLinkAria")}
                          // Область нажатия — 36 px: значок 12 px в рамке 28×20 пальцем не попасть (прогон на iPad, 11.11).
                          className="inline-flex min-h-9 min-w-9 items-center justify-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] normal-case"
                        >
                          <AppIcon name="file" className="size-4" />
                        </a>
                      )}
                      {e.date}
                    </span>
                  </div>
                  {(e.detail || e.author || e.trace) && (
                    <p className="truncate text-xs text-muted-foreground">
                      {e.detail}
                      {e.detail && e.author ? " · " : ""}
                      {e.author && (
                        <>
                          <AppIcon name="user" className="inline size-3 -translate-y-px" /> {e.author}
                        </>
                      )}
                      {e.trace && (
                        <span className="ml-1.5">
                          <OdometerTraceBadge trace={e.trace} />
                        </span>
                      )}
                    </p>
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
