// Пересчёты локации (спек 8): открытый сверху, ниже закрытые и аннулированные
// со ссылкой на обзор и протокол. Пусто — объяснение и старт (пересчёт можно
// начать и при пустом реестре — первый обход).
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  canEditModule,
  canWrite,
  getSessionContext,
  hasModuleAccess,
  type OrgSessionContext,
} from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate, formatDateTime } from "@/lib/i18n/datetime";
import { loadCounts, type CountListItem } from "@/lib/inventory/count-query";
import { AppIcon } from "@/components/ui/app-icon";
import {
  INV_COUNT_STATUS_KEY,
  INV_COUNT_STATUS_TONE,
  INV_METHOD_KEY,
} from "@/components/inventory/count-labels";

export default async function InventoryCountsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "inventory")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const canEdit = canEditModule(session, "inventory");
  const readOnly = !canWrite(session);

  const counts = await loadCounts(session as OrgSessionContext);
  const open = counts.find((c) => c.status === "counting" || c.status === "review") ?? null;
  const past = counts.filter((c) => c !== open);

  const meta = (c: CountListItem) =>
    [
      tFormat(locale, "invCountNo", { n: String(c.count_no) }),
      t(locale, INV_METHOD_KEY[c.method]),
      formatDate(c.reference_date, null, locale),
    ].join(" · ");

  return (
    <div className="space-y-3">
      <Link prefetch={false} href="/inventory" className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        <AppIcon name="chevron" className="size-3 rotate-90" />
        {t(locale, "toolsInventur")}
      </Link>
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "invCounts")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "invCountsSubtitle")}</p>
      </div>

      {readOnly && (
        <p className="rounded-xl bg-warning/10 p-3 text-sm text-warning" role="status">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      )}

      {open ? (
        <Link
          prefetch={false}
          href={`/inventory/counts/${open.id}`}
          className="block space-y-1 rounded-2xl border border-accent/40 bg-card p-4 shadow-sm transition-transform duration-100 active:scale-[0.99]"
        >
          <span className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${INV_COUNT_STATUS_TONE[open.status]}`}>
              {t(locale, INV_COUNT_STATUS_KEY[open.status])}
            </span>
            <span className="text-xs text-muted-foreground">{meta(open)}</span>
          </span>
          <span className="flex items-center gap-2">
            <span className="min-w-0 flex-1 text-base font-semibold break-words">{open.title}</span>
            <AppIcon name="chevron" className="size-4 shrink-0 -rotate-90 text-muted-foreground" />
          </span>
          <span className="block text-xs text-muted-foreground">
            {tFormat(locale, "invCountStartedBy", {
              name: open.started_by_name,
              date: formatDateTime(open.started_at, tz, locale),
            })}
          </span>
        </Link>
      ) : (
        canEdit && (
          <Link
            prefetch={false}
            href="/inventory/counts/new"
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98]"
          >
            <AppIcon name="plus" className="size-4" />
            {t(locale, "invCountNew")}
          </Link>
        )
      )}

      {counts.length === 0 && (
        <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground shadow-sm">
          {t(locale, canEdit ? "invCountsEmpty" : "invCountsEmptyView")}
        </p>
      )}

      {past.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-muted-foreground">{t(locale, "invCountsHistory")}</h2>
          <ul className="space-y-2">
            {past.map((c) => (
              <li key={c.id}>
                <Link
                  prefetch={false}
                  href={`/inventory/counts/${c.id}`}
                  className="flex items-center gap-3 rounded-2xl bg-card p-3 shadow-sm transition-transform duration-100 active:scale-[0.99]"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium break-words">{c.title}</span>
                    <span className="block text-xs text-muted-foreground">{meta(c)}</span>
                    <span className="block text-xs text-muted-foreground">
                      {c.status === "closed"
                        ? tFormat(locale, "invCountClosedAt", { date: formatDate(c.closed_at, tz, locale) })
                        : tFormat(locale, "invCountAnnulledAt", {
                            date: formatDate(c.annulled_at, tz, locale),
                            reason: c.annul_reason ?? "",
                          })}
                    </span>
                  </span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${INV_COUNT_STATUS_TONE[c.status]}`}>
                    {t(locale, INV_COUNT_STATUS_KEY[c.status])}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
