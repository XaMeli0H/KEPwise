import Link from "next/link";
import { requirePlatformPage } from "@/lib/auth/platform-page";
import { getCompanies, getTopNames } from "@/lib/activity/query";
import { describeEvent } from "@/lib/activity/event-labels";
import { pathLabelKey } from "@/lib/activity/aggregate";
import { formatDateTime } from "@/lib/i18n/datetime";
import { t } from "@/lib/i18n/messages";
import { StatsNav } from "@/components/platform/stats-nav";
import { AppIcon } from "@/components/ui/app-icon";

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
  const kindKey = { click: "statsKindClick", action: "statsKindAction" } as const;
  const link = (d: number, c: string | null) => `/platform/stats/companies?days=${d}${c ? `&company=${c}` : ""}`;
  const chip = (active: boolean) => `min-h-8 rounded-full px-3 py-1 text-xs ${active ? "bg-accent text-accent-foreground" : "border border-border"}`;
  const section = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold"><AppIcon name="globe" className="inline size-5 -translate-y-px" /> {t(locale, "statsTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "statsBerlinNote")}</p>
      </div>
      <StatsNav />

      {d30.length === 0 ? (
        <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">{t(locale, "statsNoEvents")}</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-card shadow-sm">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="p-3">{t(locale, "statsCompanies")}</th>
                <th className="p-3 text-right">{t(locale, "statsActive1")}</th>
                <th className="p-3 text-right">{t(locale, "statsActive7")}</th>
                <th className="p-3 text-right">{t(locale, "statsActive30")}</th>
                <th className="p-3">{t(locale, "statsLastSeen")}</th>
                <th className="p-3">{t(locale, "statsTopPaths")}</th>
              </tr>
            </thead>
            <tbody>
              {d1.map((r) => {
                const r7 = by7.get(r.company_id);
                const r30 = by30.get(r.company_id);
                return (
                  <tr key={r.company_id} className={`border-t border-border ${company?.company_id === r.company_id ? "bg-muted/40" : ""}`}>
                    <td className="p-3 font-medium">
                      <Link replace href={link(days, r.company_id)} className="underline-offset-2 hover:underline">{r.company_name}</Link>
                    </td>
                    <td className="p-3 text-right tabular-nums">{r.active_users}</td>
                    <td className="p-3 text-right tabular-nums">{r7?.active_users ?? 0}</td>
                    <td className="p-3 text-right tabular-nums">{r30?.active_users ?? 0}</td>
                    <td className="p-3 tabular-nums">{r30?.last_seen_at ? formatDateTime(r30.last_seen_at, "Europe/Berlin", locale) : "—"}</td>
                    <td className="p-3 text-xs text-muted-foreground">
                      {(r30?.top_paths ?? []).map((p) => { const k = pathLabelKey(p); return k ? t(locale, k) : p; }).join(" · ") || "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Кнопки: по выбранной компании или по всем */}
      <section className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <p className={section}>{t(locale, "statsButtons")}</p>
          {[7, 30].map((d) => (
            <Link replace key={d} href={link(d, company?.company_id ?? null)} className={chip(days === d)}>
              {t(locale, d === 7 ? "statsPeriod7" : "statsPeriod30")}
            </Link>
          ))}
          <span className="text-muted-foreground">·</span>
          <Link replace href={link(days, null)} className={chip(!company)}>{t(locale, "statsAllCompanies")}</Link>
          {company && <span className="text-xs text-muted-foreground">{company.company_name}</span>}
        </div>
        {names.length === 0 ? (
          <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">{t(locale, "statsNoEvents")}</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl bg-card shadow-sm">
            <table className="w-full min-w-[520px] text-sm">
              <thead className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="p-3">{t(locale, "statsButtons")}</th>
                  <th className="p-3 text-right">{t(locale, "statsHits")}</th>
                  <th className="p-3 text-right">{t(locale, "statsCompaniesCount")}</th>
                  <th className="p-3 text-right">{t(locale, "statsUsersCount")}</th>
                </tr>
              </thead>
              <tbody>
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
                  <tr key={`${r.kind}:${r.name}`} className="border-t border-border">
                    <td className="p-3">
                      <span className="mr-2 rounded-md bg-muted px-1.5 text-[11px] uppercase tracking-wide text-muted-foreground">{t(locale, kindKey[r.kind])}</span>
                      <span className="font-medium">{title}</span>
                      <span className="block text-xs text-muted-foreground">{detail}</span>
                    </td>
                    <td className="p-3 text-right tabular-nums">{r.hits}</td>
                    <td className="p-3 text-right tabular-nums">{r.companies}</td>
                    <td className="p-3 text-right tabular-nums">{r.users}</td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
