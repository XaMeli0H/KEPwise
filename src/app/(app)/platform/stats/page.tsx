import { requirePlatformPage } from "@/lib/auth/platform-page";
import { getOnline } from "@/lib/activity/query";
import { pathLabelKey } from "@/lib/activity/aggregate";
import { formatTime } from "@/lib/i18n/datetime";
import { t } from "@/lib/i18n/messages";
import { StatsNav } from "@/components/platform/stats-nav";
import { OnlineRefresh } from "@/components/platform/online-refresh";
import { AppIcon } from "@/components/ui/app-icon";

// «Сейчас онлайн»: пинг присутствия моложе двух минут. Обновляется сам раз в
// 30 секунд. Платформенные аккаунты сюда не попадают (см. /api/track).
export default async function StatsOnlinePage() {
  const gate = await requirePlatformPage("/platform/stats");
  if (!gate.ok) return gate.screen;
  const { locale } = gate;
  const rows = await getOnline();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold"><AppIcon name="globe" className="inline size-5 -translate-y-px" /> {t(locale, "statsTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t(locale, "statsBerlinNote")}</p>
        </div>
        <OnlineRefresh />
      </div>
      <StatsNav />

      {rows.length === 0 ? (
        <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">{t(locale, "statsNobodyOnline")}</p>
      ) : (
        <div className="overflow-x-auto rounded-2xl bg-card shadow-sm">
          <table className="w-full min-w-[520px] text-sm">
            <thead className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="p-3">{t(locale, "statsPeople")}</th>
                <th className="p-3">{t(locale, "statsCompanies")}</th>
                <th className="p-3">{t(locale, "toolsNav")}</th>
                <th className="p-3">{t(locale, "statsLastSeen")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const sectionKey = pathLabelKey(r.path);
                return (
                  <tr key={r.user_id} className="border-t border-border">
                    <td className="p-3 font-medium">
                      <span className="mr-2 inline-block size-2 rounded-full bg-success" aria-hidden />
                      {r.full_name || "—"}
                      <span className="ml-2 text-xs text-muted-foreground">
                        {t(locale, r.device === "phone" ? "statsDevicePhone" : "statsDeviceDesktop")}
                      </span>
                    </td>
                    <td className="p-3">
                      {r.company_name}
                      {r.organization_id !== r.company_id && (
                        <span className="text-muted-foreground"> · {r.organization_name}</span>
                      )}
                    </td>
                    <td className="p-3">
                      {sectionKey ? t(locale, sectionKey) : r.path}
                      <span className="ml-1 font-mono text-xs text-muted-foreground">{r.path}</span>
                    </td>
                    <td className="p-3 tabular-nums">{formatTime(r.last_seen_at, "Europe/Berlin", locale)}</td>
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
