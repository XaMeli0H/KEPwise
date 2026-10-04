import { homePath } from "@/lib/auth/home";
import { redirect } from "next/navigation";
import { getSessionContext, isAdmin, hasModuleAccess } from "@/lib/auth/session";
import { TeamTabs } from "@/components/team/team-tabs";
import { Avatar } from "@/components/platform/stats-ui";
import { OnlineRefresh } from "@/components/platform/online-refresh";
import { formatShortDateTime, todayIn } from "@/lib/i18n/datetime";
import { t, tFormat, resolveLocale } from "@/lib/i18n/messages";
import { loadTeamOnline, onlineCell, teamOnlineStatus, type TeamOnlineRow } from "@/lib/team/online";

// «Команда» → вкладка «Онлайн» (просьба владельца 04.10): владелец и админ
// компании видят, сколько каждый из команды был в приложении сегодня, за 7 и
// 30 дней, и кто сейчас в сети. Сначала те, кто был недавно. Право решает база
// (team_online, 219/220); человеку с правом «Команда» без администрирования
// и провайдеру в чужой фирме (наблюдатель) объясняем, кто это видит. День — по
// поясу компании. Обновляется сама раз в 10 минут, как экраны статистики.
export default async function TeamOnlinePage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "team")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const canResp = isAdmin(session) || hasModuleAccess(session, "responsibilities");
  const canOnline = isAdmin(session) && !session.observerMode;
  const companyId = session.company?.id ?? session.organization.id;
  const tz = session.organization.timezone || "Europe/Berlin";
  const result = canOnline ? await loadTeamOnline(companyId, todayIn(tz), tz) : { rows: [] as TeamOnlineRow[] };

  const cols: [string, (r: TeamOnlineRow) => string][] = [
    [t(locale, "teamOnlineToday"), (r) => onlineCell(r.today_seen, r.today_seconds)],
    [t(locale, "statsPeriod7"), (r) => onlineCell(r.week_days, r.week_seconds)],
    [t(locale, "statsPeriod30"), (r) => onlineCell(r.month_days, r.month_seconds)],
  ];
  const notice = (key: "teamOnlineDenied" | "teamOnlineLoadError") => (
    <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">{t(locale, key)}</p>
  );

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t(locale, "team")}</h1>
        {canOnline && "rows" in result && result.rows.length > 0 && <OnlineRefresh />}
      </div>
      <TeamTabs locale={locale} active="online" canTeam canOnline={canOnline} canResp={canResp} />
      {"error" in result ? (
        notice("teamOnlineLoadError")
      ) : result.rows.length === 0 ? (
        notice("teamOnlineDenied")
      ) : (
        <>
          <p className="px-1 text-xs text-muted-foreground">{t(locale, "teamOnlineHint")}</p>
          <ul className="divide-y divide-border rounded-2xl bg-card px-4 shadow-sm">
            {result.rows.map((r) => {
              const name = r.full_name || r.email || t(locale, "teamMemberNoName");
              const kind = teamOnlineStatus(r);
              const status =
                kind === "now"
                  ? t(locale, "teamOnlineNow")
                  : kind === "seen"
                    ? tFormat(locale, "teamOnlineLastSeen", { at: formatShortDateTime(r.last_seen, tz, locale) })
                    : kind === "never-signed-in"
                      ? t(locale, "teamOnlineNeverSignedIn")
                      : t(locale, "teamOnlineNever");
              return (
                <li key={r.user_id} className="flex gap-3 py-3 lg:items-center">
                  <Avatar name={name} online={r.online_now} />
                  <div className="min-w-0 flex-1 lg:flex lg:items-center lg:gap-4">
                    <div className="min-w-0 lg:flex-1">
                      <span className="block truncate text-sm font-medium">{name}</span>
                      <span className={`block text-xs ${kind === "now" ? "text-success" : "text-muted-foreground"}`}>{status}</span>
                    </div>
                    <dl className="mt-2 grid grid-cols-3 gap-1.5 lg:mt-0 lg:w-[26rem] lg:shrink-0">
                      {cols.map(([label, cell]) => {
                        const value = cell(r);
                        return (
                          <div key={label} className="rounded-xl bg-muted px-2 py-1.5">
                            <dt className="text-[11px] leading-tight text-muted-foreground">{label}</dt>
                            <dd className={`text-sm font-semibold tabular-nums ${value === "—" ? "text-muted-foreground" : ""}`}>{value}</dd>
                          </div>
                        );
                      })}
                    </dl>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
