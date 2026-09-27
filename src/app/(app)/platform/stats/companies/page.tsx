import Link from "next/link";
import { requirePlatformPage } from "@/lib/auth/platform-page";
import { getCompanies, getTopNames } from "@/lib/activity/query";
import { describeEvent } from "@/lib/activity/event-labels";
import { pathLabelKey } from "@/lib/activity/aggregate";
import { formatShortDateTime } from "@/lib/i18n/datetime";
import { t, tFormat } from "@/lib/i18n/messages";
import { StatsNav } from "@/components/platform/stats-nav";
import { Segmented, StatsHeader } from "@/components/platform/stats-ui";

// «Компании»: активных за день / 7 / 30, последний вход, частые разделы —
// и под этим кнопки за период по выбранной компании (или по всем). Депо
// свёрнуты в компанию внутри функций базы.
export default async function StatsCompaniesPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string; company?: string }>;
}) {
  const gate = await requirePlatformPage("/platform/stats/companies");
  if (!gate.ok) return gate.screen;
  const { locale } = gate;
  const sp = await searchParams;
  const days = sp.days === "30" ? 30 : 7;
  const [d1, d7, d30] = await Promise.all([getCompanies(1), getCompanies(7), getCompanies(30)]);
  const by7 = new Map(d7.map((r) => [r.company_id, r]));
  const by30 = new Map(d30.map((r) => [r.company_id, r]));
  const company = d30.find((c) => c.company_id === sp.company) ?? null;
  const names = await getTopNames(company?.company_id ?? null, days, 40);
  const link = (d: number, c: string | null) => `/platform/stats/companies?days=${d}${c ? `&company=${c}` : ""}`;
  const section = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";
  const KIND = {
    click: { key: "statsKindClick", cls: "bg-accent/15 text-accent" },
    action: { key: "statsKindAction", cls: "bg-success/15 text-success" },
  } as const;

  // Живые компании сверху: за 30 дней по числу активных, дальше по имени (как база).
  const rows = d1
    .map((r) => ({ r, r7: by7.get(r.company_id), r30: by30.get(r.company_id) }))
    .sort((a, b) => (b.r30?.active_users ?? 0) - (a.r30?.active_users ?? 0));

  return (
    <div className="space-y-4">
      <StatsHeader icon="globe" title={t(locale, "statsTitle")} subtitle={t(locale, "statsBerlinNote")} />
      <StatsNav />

      {d30.length === 0 ? (
        <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">{t(locale, "statsNoEvents")}</p>
      ) : (
        <section className="space-y-2">
          <div className="px-1">
            <p className={section}>{t(locale, "statsCompanies")} · {rows.length}</p>
            <p className="text-xs text-muted-foreground">{t(locale, "statsPickCompanyHint")}</p>
          </div>
          <ul className="space-y-2">
            {rows.map(({ r, r7, r30 }) => {
              const selected = company?.company_id === r.company_id;
              const top = (r30?.top_paths ?? []).map((p) => { const k = pathLabelKey(p); return k ? t(locale, k) : p; });
              const stats: [string, number][] = [
                ["statsActive1", r.active_users],
                ["statsActive7", r7?.active_users ?? 0],
                ["statsActive30", r30?.active_users ?? 0],
              ];
              return (
                <li key={r.company_id}>
                  <Link
                    replace
                    scroll={false}
                    prefetch={false}
                    href={link(days, selected ? null : r.company_id)}
                    aria-current={selected ? "true" : undefined}
                    className={`block rounded-2xl bg-card p-3 shadow-sm transition-transform duration-100 active:scale-[0.99] ${selected ? "outline-2 -outline-offset-2 outline-accent" : ""}`}
                  >
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate text-sm font-semibold">{r.company_name}</span>
                      {r30?.last_seen_at && (
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                          {t(locale, "statsLastSeen")} {formatShortDateTime(r30.last_seen_at, "Europe/Berlin", locale)}
                        </span>
                      )}
                    </span>
                    <span className="mt-2 grid grid-cols-3 gap-1.5">
                      {stats.map(([key, n]) => (
                        <span key={key} className="rounded-xl bg-muted px-2 py-1.5">
                          <span className={`block text-lg font-semibold leading-tight tabular-nums ${n === 0 ? "text-muted-foreground" : ""}`}>{n}</span>
                          <span className="block text-[11px] leading-tight text-muted-foreground">{t(locale, key)}</span>
                        </span>
                      ))}
                    </span>
                    {top.length > 0 && (
                      <span className="mt-2 flex flex-wrap items-center gap-1">
                        <span className="text-[11px] text-muted-foreground">{t(locale, "statsTopPaths")}:</span>
                        {top.map((label, i) => (
                          <span key={i} className="rounded-full bg-muted px-2 py-0.5 text-[11px]">{label}</span>
                        ))}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Кнопки: по выбранной компании или по всем */}
      <section className="space-y-2">
        <div className="flex items-baseline justify-between gap-2 px-1">
          <p className={section}>{t(locale, "statsButtons")}</p>
          <p className="text-xs text-muted-foreground">{t(locale, "statsHits")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            items={[7, 30].map((d) => ({
              href: link(d, company?.company_id ?? null),
              label: t(locale, d === 7 ? "statsPeriod7" : "statsPeriod30"),
              active: days === d,
            }))}
          />
          <Link
            replace
            scroll={false}
            prefetch={false}
            href={link(days, null)}
            className={`flex min-h-9 items-center rounded-full px-3 text-xs font-medium ${company ? "bg-muted text-muted-foreground" : "bg-accent text-accent-foreground"}`}
          >
            {t(locale, "statsAllCompanies")}
          </Link>
          {company && (
            <span className="flex min-h-9 min-w-0 items-center truncate rounded-full bg-accent px-3 text-xs font-medium text-accent-foreground">
              {company.company_name}
            </span>
          )}
        </div>
        {names.length === 0 ? (
          <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">{t(locale, "statsNoEvents")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-2xl bg-card px-4 shadow-sm">
            {names.map((r) => {
              // Имя в журнале — служебное (`addCardHandover`, `link:/fleet`
              // или надпись с чужого экрана). На экране владельца показываем
              // словами, служебное — второй строкой.
              const d = describeEvent(r.kind, r.name);
              const title =
                d.form === "action"
                  ? t(locale, d.labelKey)
                  : d.form === "section"
                    ? `${t(locale, "statsEventSection")} «${d.sectionKey ? t(locale, d.sectionKey) : d.path}»`
                    : d.form === "button"
                      ? d.text
                      : d.code;
              const detail =
                d.form === "action"
                  ? d.code
                  : d.form === "section"
                    ? d.path
                    : d.form === "button"
                      ? t(locale, "statsEventButtonHint")
                      : t(locale, "statsEventUnknown");
              return (
                <li key={`${r.kind}:${r.name}`} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <span className={`inline-block rounded-full px-2 py-px text-[10px] font-medium ${KIND[r.kind].cls}`}>
                      {t(locale, KIND[r.kind].key)}
                    </span>
                    <span className="mt-0.5 block text-sm font-medium break-words">{title}</span>
                    <span className="block truncate text-xs text-muted-foreground">{detail}</span>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className="block text-lg font-semibold leading-tight tabular-nums">{r.hits.toLocaleString(locale)}</span>
                    <span className="block text-[11px] tabular-nums text-muted-foreground">
                      {tFormat(locale, "statsSpread", { c: r.companies, u: r.users })}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
