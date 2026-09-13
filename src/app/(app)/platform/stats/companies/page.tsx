import Link from "next/link";
import { requirePlatformPage } from "@/lib/auth/platform-page";
import { getCompanies } from "@/lib/activity/query";
import { pathLabelKey } from "@/lib/activity/aggregate";
import { formatDateTime } from "@/lib/i18n/datetime";
import { t } from "@/lib/i18n/messages";
import { StatsNav } from "@/components/platform/stats-nav";
import { AppIcon } from "@/components/ui/app-icon";

// «Компании»: активных за день / 7 / 30, последний вход, частые разделы.
// Три вызова функции базы одной волной; депо свёрнуты в компанию внутри функции.
export default async function StatsCompaniesPage() {
  const gate = await requirePlatformPage("/platform/stats/companies");
  if (!gate.ok) return gate.screen;
  const { locale } = gate;
  const [d1, d7, d30] = await Promise.all([getCompanies(1), getCompanies(7), getCompanies(30)]);
  const by7 = new Map(d7.map((r) => [r.company_id, r]));
  const by30 = new Map(d30.map((r) => [r.company_id, r]));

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
                <th className="p-3 text-right">{t(locale, "statsEvents")} · 30</th>
                <th className="p-3">{t(locale, "statsLastSeen")}</th>
                <th className="p-3">{t(locale, "statsTopPaths")}</th>
              </tr>
            </thead>
            <tbody>
              {d1.map((r) => {
                const r7 = by7.get(r.company_id);
                const r30 = by30.get(r.company_id);
                return (
                  <tr key={r.company_id} className="border-t border-border">
                    <td className="p-3 font-medium">
                      <Link href={`/platform/stats/people?company=${r.company_id}`} className="underline-offset-2 hover:underline">
                        {r.company_name}
                      </Link>
                    </td>
                    <td className="p-3 text-right tabular-nums">{r.active_users}</td>
                    <td className="p-3 text-right tabular-nums">{r7?.active_users ?? 0}</td>
                    <td className="p-3 text-right tabular-nums">{r30?.active_users ?? 0}</td>
                    <td className="p-3 text-right tabular-nums">{r30?.events ?? 0}</td>
                    <td className="p-3 tabular-nums">
                      {r30?.last_seen_at ? formatDateTime(r30.last_seen_at, "Europe/Berlin", locale) : "—"}
                    </td>
                    <td className="p-3 text-xs text-muted-foreground">
                      {(r30?.top_paths ?? []).map((p) => {
                        const k = pathLabelKey(p);
                        return k ? t(locale, k) : p;
                      }).join(" · ") || "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
