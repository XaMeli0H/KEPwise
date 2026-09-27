// Сводка гарантий: работы из ремонтов + оборудование. Истекающие сверху,
// истёкшие приглушены в конце.
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatDate, todayIn } from "@/lib/i18n/datetime";
import { getWarrantyOverview, type WarrantyEntry } from "@/lib/workshop/query";
import { daysUntil } from "@/lib/workshop/logic";
import type { Locale } from "@/lib/i18n/messages";

function WarrantyList({
  entries,
  today,
  locale,
}: {
  entries: WarrantyEntry[];
  today: string;
  locale: Locale;
}) {
  if (entries.length === 0) {
    return <p className="text-sm text-muted-foreground">{t(locale, "wsWarrantyNone")}</p>;
  }
  const activeFirst = [...entries].sort((a, b) => {
    const da = daysUntil(a.until, today);
    const db = daysUntil(b.until, today);
    const aExp = da < 0 ? 1 : 0;
    const bExp = db < 0 ? 1 : 0;
    return aExp - bExp || da - db;
  });
  return (
    <ul className="divide-y divide-border">
      {activeFirst.map((e) => {
        const days = daysUntil(e.until, today);
        const expired = days < 0;
        return (
          <li key={e.key}>
            <Link
              href={e.href}
              className={`flex items-center gap-3 py-2.5 ${expired ? "opacity-50" : ""}`}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{e.title}</span>
                {(e.detail || e.detailKey) && (
                  <span className="block truncate text-xs text-muted-foreground">
                    {[e.detailKey ? t(locale, e.detailKey) : "", e.detail].filter(Boolean).join(" · ")}
                  </span>
                )}
              </span>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                  expired
                    ? "bg-muted text-muted-foreground"
                    : days <= 30
                      ? "bg-warning/15 text-warning"
                      : "bg-success/15 text-success"
                }`}
              >
                {formatDate(e.until, null, locale)}
                {expired && ` · ${t(locale, "wsExpired")}`}
                {!expired && days <= 30 && ` · ${t(locale, "wsExpiresSoon")}`}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export default async function WorkshopWarrantyPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "maintenance")) redirect("/workshop");
  const locale = resolveLocale(session.profile?.locale);
  // Пояс фирмы, не UTC (L, 27.09).
  const today = todayIn(session.organization.timezone);

  const { works, equipment, vehicles } = await getWarrantyOverview(session.organization.id);

  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">{t(locale, "workshopWarranty")}</h1>
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "wsWarrantyVehicles")}</p>
        <WarrantyList entries={vehicles} today={today} locale={locale} />
      </section>
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "wsWarrantyWorks")}</p>
        <WarrantyList entries={works} today={today} locale={locale} />
      </section>
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "wsWarrantyEquipment")}</p>
        <WarrantyList entries={equipment} today={today} locale={locale} />
      </section>
    </div>
  );
}
