import Link from "next/link";
import { requirePlatformPage } from "@/lib/auth/platform-page";
import { getCompanies, getTopNames } from "@/lib/activity/query";
import { displayName } from "@/lib/activity/aggregate";
import { t } from "@/lib/i18n/messages";
import { StatsNav } from "@/components/platform/stats-nav";
import { AppIcon } from "@/components/ui/app-icon";

// «Кнопки»: топ и антитоп по имени за 7 или 30 дней, с числом компаний и людей.
// «Никогда не нажатых» здесь нет: каталога кнопок не существует, экран врал бы.
export default async function StatsButtonsPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string; company?: string }>;
}) {
  const gate = await requirePlatformPage("/platform/stats/buttons");
  if (!gate.ok) return gate.screen;
  const { locale } = gate;
  const sp = await searchParams;
  const days = sp.days === "30" ? 30 : 7;
  const companies = await getCompanies(30);
  const company = companies.find((c) => c.company_id === sp.company) ?? null;
  const rows = await getTopNames(company?.company_id ?? null, days, 200);
  const top = rows.slice(0, 30);
  const bottom = rows.length > 30 ? rows.slice(-15).reverse() : [];
  const kindKey = { click: "statsKindClick", action: "statsKindAction" } as const;
  const link = (d: number, c: string | null) => `/platform/stats/buttons?days=${d}${c ? `&company=${c}` : ""}`;

  const table = (list: typeof rows) => (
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
          {list.map((r) => (
            <tr key={`${r.kind}:${r.name}`} className="border-t border-border">
              <td className="p-3">
                <span className="mr-2 rounded-md bg-muted px-1.5 text-[11px] uppercase tracking-wide text-muted-foreground">{t(locale, kindKey[r.kind])}</span>
                <span className="font-medium">{displayName(r.name)}</span>
              </td>
              <td className="p-3 text-right tabular-nums">{r.hits}</td>
              <td className="p-3 text-right tabular-nums">{r.companies}</td>
              <td className="p-3 text-right tabular-nums">{r.users}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold"><AppIcon name="globe" className="inline size-5 -translate-y-px" /> {t(locale, "statsTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "statsBerlinNote")}</p>
      </div>
      <StatsNav />

      <div className="flex flex-wrap items-center gap-2">
        {[7, 30].map((d) => (
          <Link
            key={d}
            href={link(d, company?.company_id ?? null)}
            className={`min-h-9 rounded-full px-3 py-1.5 text-sm ${days === d ? "bg-accent text-accent-foreground" : "border border-border"}`}
          >
            {t(locale, d === 7 ? "statsPeriod7" : "statsPeriod30")}
          </Link>
        ))}
        <span className="mx-1 text-muted-foreground">·</span>
        <Link href={link(days, null)} className={`min-h-9 rounded-full px-3 py-1.5 text-sm ${!company ? "bg-accent text-accent-foreground" : "border border-border"}`}>
          {t(locale, "statsAllCompanies")}
        </Link>
        {companies.map((c) => (
          <Link
            key={c.company_id}
            href={link(days, c.company_id)}
            className={`min-h-9 rounded-full px-3 py-1.5 text-sm ${company?.company_id === c.company_id ? "bg-accent text-accent-foreground" : "border border-border"}`}
          >
            {c.company_name}
          </Link>
        ))}
      </div>

      {rows.length === 0 ? (
        <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">{t(locale, "statsNoEvents")}</p>
      ) : (
        <>
          {table(top)}
          {bottom.length > 0 && (
            <>
              <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">↓</p>
              {table(bottom)}
            </>
          )}
        </>
      )}
    </div>
  );
}
