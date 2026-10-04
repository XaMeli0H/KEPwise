import Link from "next/link";
import { requirePlatformPage } from "@/lib/auth/platform-page";
import { getAccounts, getOnline, getOnlineTime, getPeaks } from "@/lib/activity/query";
import { formatOnlineSeconds, isCalendarDay, pathLabelKey, periodStart, shiftDayIso, todayInStatsTz } from "@/lib/activity/aggregate";
import { SAMPLES_RETENTION_DAYS } from "@/lib/activity/sweep";
import { formatDate, formatShortDateTime, formatTime, formatWeekdayDay } from "@/lib/i18n/datetime";
import { t, tFormat } from "@/lib/i18n/messages";
import { StatsNav } from "@/components/platform/stats-nav";
import { AutoSubmitForm } from "@/components/platform/auto-submit-form";
import { Avatar, DayStepper, Segmented, StatTile, StatsHeader } from "@/components/platform/stats-ui";

const TZ = "Europe/Berlin";

// «Люди»: сейчас онлайн (пинг моложе 15 минут), пик онлайна по дням, аккаунты
// с последним входом, последней активностью, временем в приложении за период
// и — отдельно — за выбранный день (спек «онлайн по аккаунту за день»). Имя
// ведёт в ленту человека за выбранный день. Обновляется само раз в 10 минут.
export default async function StatsPeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string; day?: string }>;
}) {
  const gate = await requirePlatformPage("/platform/stats");
  if (!gate.ok) return gate.screen;
  const { locale } = gate;
  const sp = await searchParams;
  const days = sp.days === "30" ? 30 : 7;
  const today = todayInStatsTz();
  // Присутствие хранится SAMPLES_RETENTION_DAYS дней — раньше этой границы данных
  // уже нет. Некорректный или вышедший за окно день молча откатываем на сегодня,
  // а не показываем страницу с заведомо пустым результатом.
  const minDay = shiftDayIso(today, -(SAMPLES_RETENTION_DAYS - 1));
  const day = isCalendarDay(sp.day) && sp.day >= minDay && sp.day <= today ? sp.day : today;
  // Время за день и за период — одним правилом (219), а не окнами по 10 минут.
  const [online, peaks, accounts, dayOnline, periodOnline] = await Promise.all([
    getOnline(), getPeaks(7), getAccounts(days), getOnlineTime(day, day), getOnlineTime(periodStart(today, days), today),
  ]);
  const section = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";
  const href = (d: number, dayIso: string) => `/platform/stats?days=${d}&day=${dayIso}`;

  // Плитки сверху. Пик — из той же функции, что и график ниже.
  const onlineIds = new Set(online.map((r) => r.user_id));
  const phones = online.filter((r) => r.device === "phone").length;
  const peakToday = peaks.find((p) => p.day === today) ?? null;
  const activeInPeriod = accounts.filter((a) => periodOnline.has(a.user_id)).length;
  const daySeconds = [...dayOnline.values()].reduce((s, d) => s + d.seconds, 0);

  // График пика: семь дней подряд, дни без пингов — нулевой столбик, а не дыра.
  const peakByDay = new Map(peaks.map((p) => [p.day, p]));
  const chart = Array.from({ length: 7 }, (_, i) => {
    const d = shiftDayIso(today, i - 6);
    return { day: d, row: peakByDay.get(d) ?? null };
  });
  const peakMax = Math.max(1, ...chart.map((c) => c.row?.peak ?? 0));

  return (
    <div className="space-y-4">
      <StatsHeader icon="globe" title={t(locale, "statsTitle")} subtitle={t(locale, "statsBerlinNote")} />
      <StatsNav />

      <div className="grid grid-cols-2 gap-2">
        <StatTile
          label={t(locale, "statsOnline")}
          value={online.length}
          tone={online.length > 0 ? "success" : undefined}
          sub={online.length > 0 ? `${t(locale, "statsDevicePhone")} ${phones} · ${t(locale, "statsDeviceDesktop")} ${online.length - phones}` : undefined}
        />
        <StatTile
          label={t(locale, "statsKpiPeakToday")}
          value={peakToday?.peak ?? "—"}
          sub={peakToday ? formatTime(peakToday.at_slot, TZ, locale) : undefined}
        />
        <StatTile
          label={t(locale, "statsKpiActive")}
          value={activeInPeriod}
          sub={t(locale, days === 7 ? "statsPeriod7" : "statsPeriod30")}
        />
        <StatTile
          label={t(locale, "statsKpiDayTime")}
          value={<span className="text-xl">{dayOnline.size > 0 ? formatOnlineSeconds(daySeconds) : "—"}</span>}
          sub={formatDate(day, TZ, locale)}
        />
      </div>

      {/* Сейчас онлайн */}
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className={section}>{t(locale, "statsOnline")} · {online.length}</p>
        {online.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">{t(locale, "statsNobodyOnline")}</p>
        ) : (
          <ul className="mt-1 divide-y divide-border">
            {online.map((r) => {
              const sectionKey = pathLabelKey(r.path);
              return (
                <li key={r.user_id} className="flex items-center gap-3 py-2.5">
                  <Avatar name={r.full_name || "?"} online />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{r.full_name || "—"}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {r.company_name}{r.organization_id !== r.company_id ? ` · ${r.organization_name}` : ""} · {t(locale, r.device === "phone" ? "statsDevicePhone" : "statsDeviceDesktop")}
                    </span>
                  </span>
                  <span className="max-w-[40%] shrink-0 text-right">
                    <span className="block truncate text-xs font-medium">{sectionKey ? t(locale, sectionKey) : r.path}</span>
                    <span className="block text-xs tabular-nums text-muted-foreground">{formatTime(r.last_seen_at, TZ, locale)}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Пик онлайна: столбики за 7 дней */}
      {peaks.length > 0 && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className={section}>{t(locale, "statsPeak")}</p>
          <p className="text-xs text-muted-foreground">{t(locale, "statsPeakHint")}</p>
          <ul className="mt-3 flex items-end gap-1.5">
            {chart.map(({ day: d, row }) => {
              const isToday = d === today;
              const h = row ? Math.max(6, Math.round((row.peak / peakMax) * 88)) : 3;
              const at = row ? formatTime(row.at_slot, TZ, locale) : "";
              return (
                <li key={d} className="flex min-w-0 flex-1 flex-col items-center" title={row ? `${formatDate(d, TZ, locale)} · ${row.peak} · ${at}` : formatDate(d, TZ, locale)}>
                  <span className={`text-xs font-semibold tabular-nums ${row ? "" : "text-muted-foreground"}`}>{row?.peak ?? 0}</span>
                  <span
                    className={`mt-1 w-full max-w-9 rounded-md ${row ? (isToday ? "bg-accent" : "bg-accent/45") : "bg-muted"}`}
                    style={{ height: `${h}px` }}
                    aria-hidden
                  />
                  <span className={`mt-1.5 truncate text-[11px] ${isToday ? "font-semibold text-foreground" : "text-muted-foreground"}`}>
                    {formatWeekdayDay(d, locale)}
                  </span>
                  <span className="h-3.5 text-[10px] tabular-nums text-muted-foreground">{at}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Аккаунты */}
      <section className="space-y-2">
        <div className="flex items-baseline justify-between gap-2 px-1">
          <p className={section}>{t(locale, "statsAccounts")} · {accounts.length}</p>
          <p className="text-xs text-muted-foreground">{t(locale, "statsOnlineDay")}</p>
        </div>
        <AutoSubmitForm className="space-y-2 rounded-2xl bg-card p-3 shadow-sm">
          <input type="hidden" name="days" value={days} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Segmented
              items={[7, 30].map((d) => ({
                href: href(d, day),
                label: t(locale, d === 7 ? "statsPeriod7" : "statsPeriod30"),
                active: days === d,
              }))}
            />
            <DayStepper
              day={day}
              prev={shiftDayIso(day, -1)}
              next={shiftDayIso(day, 1)}
              min={minDay}
              max={today}
              hrefFor={(d) => href(days, d)}
              prevLabel={t(locale, "statsPrevDay")}
              nextLabel={t(locale, "statsNextDay")}
              dayLabel={t(locale, "statsDay")}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            {t(locale, "statsOnlineDayHint")}
          </p>
          <noscript>
            <button type="submit" className="min-h-9 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground">
              {t(locale, "statsShow")}
            </button>
          </noscript>
        </AutoSubmitForm>
        {accounts.length === 0 ? (
          <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">{t(locale, "statsNoEvents")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-2xl bg-card px-4 shadow-sm">
            {accounts.map((r) => {
              const onDay = dayOnline.get(r.user_id) ?? null;
              const name = r.full_name || r.email;
              const facts = [
                r.last_seen_at && tFormat(locale, "statsAccSeen", { at: formatShortDateTime(r.last_seen_at, TZ, locale) }),
                periodOnline.has(r.user_id) &&
                  tFormat(locale, "statsAccPeriod", { time: formatOnlineSeconds(periodOnline.get(r.user_id)!.seconds), days }),
                r.days_active > 0 && tFormat(locale, "statsAccDays", { n: r.days_active }),
                r.last_sign_in_at
                  ? tFormat(locale, "statsAccLogin", { at: formatShortDateTime(r.last_sign_in_at, TZ, locale) })
                  : `${t(locale, "statsLastLogin")}: ${t(locale, "statsNever")}`,
              ].filter(Boolean);
              return (
                <li key={r.user_id} className="flex gap-3 py-3">
                  <Avatar name={name} online={onlineIds.has(r.user_id)} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <Link
                          prefetch={false}
                          href={`/platform/stats/people?company=${r.company_id}&user=${r.user_id}&day=${day}`}
                          className="block truncate text-sm font-medium underline-offset-2 hover:underline"
                        >
                          {name}
                        </Link>
                        <span className="block truncate text-xs text-muted-foreground">
                          {r.company_name}{r.full_name ? ` · ${r.email}` : ""}
                        </span>
                      </div>
                      <div className="shrink-0 text-right">
                        <span className={`block text-base font-semibold leading-tight tabular-nums ${onDay ? "" : "text-muted-foreground"}`}>
                          {onDay ? formatOnlineSeconds(onDay.seconds) : "—"}
                        </span>
                        {onDay && (
                          <span className="block text-xs tabular-nums text-muted-foreground">
                            {formatTime(onDay.first_seen, TZ, locale)}–{formatTime(onDay.last_seen, TZ, locale)}
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{facts.join(" · ")}</p>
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
