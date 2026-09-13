import Link from "next/link";
import { requirePlatformPage } from "@/lib/auth/platform-page";
import { getAccounts, getOnline, getPeaks } from "@/lib/activity/query";
import { pathLabelKey, todayInStatsTz } from "@/lib/activity/aggregate";
import { formatDate, formatDateTime, formatTime } from "@/lib/i18n/datetime";
import { t } from "@/lib/i18n/messages";
import { StatsNav } from "@/components/platform/stats-nav";
import { OnlineRefresh } from "@/components/platform/online-refresh";
import { AppIcon } from "@/components/ui/app-icon";

// «Люди»: сейчас онлайн (пинг моложе 15 минут), пик онлайна по дням, аккаунты
// с последним входом, последней активностью и временем в приложении. Имя
// ведёт в ленту человека за сегодня. Обновляется само раз в 10 минут.
export default async function StatsPeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  const gate = await requirePlatformPage("/platform/stats");
  if (!gate.ok) return gate.screen;
  const { locale } = gate;
  const sp = await searchParams;
  const days = sp.days === "30" ? 30 : 7;
  const [online, peaks, accounts] = await Promise.all([getOnline(), getPeaks(7), getAccounts(days)]);
  const today = todayInStatsTz();
  const hours = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`);
  const section = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";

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

      {/* Сейчас онлайн */}
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className={section}>{t(locale, "statsOnline")} · {online.length}</p>
        {online.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">{t(locale, "statsNobodyOnline")}</p>
        ) : (
          <ul className="mt-2 divide-y divide-border text-sm">
            {online.map((r) => {
              const sectionKey = pathLabelKey(r.path);
              return (
                <li key={r.user_id} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2">
                  <span className="min-w-0">
                    <span className="mr-2 inline-block size-2 rounded-full bg-success" aria-hidden />
                    <span className="font-medium">{r.full_name || "—"}</span>
                    <span className="ml-2 text-xs text-muted-foreground">
                      {r.company_name}{r.organization_id !== r.company_id ? ` · ${r.organization_name}` : ""} · {t(locale, r.device === "phone" ? "statsDevicePhone" : "statsDeviceDesktop")}
                    </span>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {sectionKey ? t(locale, sectionKey) : r.path} · <span className="tabular-nums">{formatTime(r.last_seen_at, "Europe/Berlin", locale)}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Пик онлайна */}
      {peaks.length > 0 && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className={section}>{t(locale, "statsPeak")}</p>
          <p className="mb-2 text-xs text-muted-foreground">{t(locale, "statsPeakHint")}</p>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
            {peaks.map((p) => (
              <li key={p.day} className="flex items-baseline justify-between gap-2">
                <span className="text-muted-foreground">{formatDate(p.day, "Europe/Berlin", locale)}</span>
                <span className="tabular-nums"><span className="font-semibold">{p.peak}</span> <span className="text-xs text-muted-foreground">{formatTime(p.at_slot, "Europe/Berlin", locale)}</span></span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Аккаунты */}
      <section className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <p className={section}>{t(locale, "statsAccounts")}</p>
          {[7, 30].map((d) => (
            <Link key={d} href={`/platform/stats?days=${d}`} className={`min-h-8 rounded-full px-3 py-1 text-xs ${days === d ? "bg-accent text-accent-foreground" : "border border-border"}`}>
              {t(locale, d === 7 ? "statsPeriod7" : "statsPeriod30")}
            </Link>
          ))}
          <span className="text-xs text-muted-foreground">{t(locale, "statsTimeSpentHint")}</span>
        </div>
        {accounts.length === 0 ? (
          <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">{t(locale, "statsNoEvents")}</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl bg-card shadow-sm">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="p-3">{t(locale, "statsAccounts")}</th>
                  <th className="p-3">{t(locale, "statsCompanies")}</th>
                  <th className="p-3">{t(locale, "statsLastLogin")}</th>
                  <th className="p-3">{t(locale, "statsLastActive")}</th>
                  <th className="p-3 text-right">{t(locale, "statsTimeSpent")}</th>
                  <th className="p-3 text-right">{t(locale, "statsDaysActive")}</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((r) => (
                  <tr key={r.user_id} className="border-t border-border">
                    <td className="p-3">
                      <Link href={`/platform/stats/people?company=${r.company_id}&user=${r.user_id}&day=${today}`} className="font-medium underline-offset-2 hover:underline">
                        {r.full_name || r.email}
                      </Link>
                      {r.full_name && <span className="ml-2 text-xs text-muted-foreground">{r.email}</span>}
                    </td>
                    <td className="p-3">{r.company_name}</td>
                    <td className="p-3 tabular-nums">{r.last_sign_in_at ? formatDateTime(r.last_sign_in_at, "Europe/Berlin", locale) : t(locale, "statsNever")}</td>
                    <td className="p-3 tabular-nums">{r.last_seen_at ? formatDateTime(r.last_seen_at, "Europe/Berlin", locale) : "—"}</td>
                    <td className="p-3 text-right tabular-nums">{r.active_minutes ? hours(r.active_minutes) : "—"}</td>
                    <td className="p-3 text-right tabular-nums">{r.days_active || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
