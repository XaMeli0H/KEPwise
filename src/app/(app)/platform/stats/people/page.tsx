import { requirePlatformPage } from "@/lib/auth/platform-page";
import { getCompanies, getOnlineDays, getPeopleOfCompany, getPersonDay } from "@/lib/activity/query";
import { formatOnlineSeconds, groupByHour, isCalendarDay, pathLabelKey, periodStart, shiftDayIso, todayInStatsTz } from "@/lib/activity/aggregate";
import Link from "next/link";
import { describeEvent } from "@/lib/activity/event-labels";
import { EVENTS_RETENTION_DAYS, SAMPLES_RETENTION_DAYS } from "@/lib/activity/sweep";
import { formatDate, formatTime, formatWeekdayDay } from "@/lib/i18n/datetime";
import { t, tFormat } from "@/lib/i18n/messages";
import { StatsNav } from "@/components/platform/stats-nav";
import { AutoSubmitForm } from "@/components/platform/auto-submit-form";
import { DayStepper, StatTile, StatsHeader } from "@/components/platform/stats-ui";
import type { UsageEvent } from "@/types/database";

const TZ = "Europe/Berlin";

// Точка события в ленте: просмотр — серый, клик — акцент, действие — зелёное,
// неудачное действие — красное.
function dotClass(e: UsageEvent): string {
  if (e.kind === "view") return "bg-muted-foreground/40";
  if (e.kind === "click") return "bg-accent";
  const result = typeof e.meta?.result === "string" ? e.meta.result : null;
  return result && result !== "ok" ? "bg-danger" : "bg-success";
}

// «Человек»: лента событий за день. Выбор компании, человека и даты — обычная
// GET-форма (сама отправляется при смене поля), страница серверная, как весь кабинет.
export default async function StatsPeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ company?: string; user?: string; day?: string }>;
}) {
  const gate = await requirePlatformPage("/platform/stats/people");
  if (!gate.ok) return gate.screen;
  const { locale } = gate;
  const sp = await searchParams;
  // Строгий календарный день: 2026-08-32 проходил регулярку и уходил в запрос.
  const today = todayInStatsTz();
  // События хранятся EVENTS_RETENTION_DAYS дней — раньше этой границы лента
  // заведомо пуста; день вне окна откатываем на сегодня, как на «Людях».
  const minDay = shiftDayIso(today, -(EVENTS_RETENTION_DAYS - 1));
  const day = isCalendarDay(sp.day) && sp.day >= minDay && sp.day <= today ? sp.day : today;
  // Отметки присутствия живут меньше событий (SAMPLES_RETENTION_DAYS): дни до
  // keptFrom — «не хранится», а не «не заходил» (/qa 04.10).
  const keptFrom = shiftDayIso(today, -(SAMPLES_RETENTION_DAYS - 1));
  const companies = await getCompanies(30);
  const company = companies.find((c) => c.company_id === sp.company) ?? null;
  const people = company ? await getPeopleOfCompany(company.company_id) : [];
  const person = people.find((p) => p.user_id === sp.user) ?? null;
  // Онлайн за день, 7 и 30 дней — периоды заканчиваются выбранным днём; одна
  // выборка по дням на 30 дней кормит и плитки, и полоску (219).
  const monthFrom = periodStart(day, 30);
  const weekFrom = periodStart(day, 7);
  const later = (a: string, b: string) => (a > b ? a : b);
  const dayKept = day >= keptFrom;
  const [events, onlineDays] = person
    ? await Promise.all([
        getPersonDay(person.user_id, day),
        dayKept ? getOnlineDays(person.user_id, later(monthFrom, keptFrom), day) : Promise.resolve([]),
      ])
    : [[], []];
  // Период обрезан сроком хранения — подпись говорит, с какого дня данные.
  const keptNote = tFormat(locale, "statsOnlineKeptFrom", { date: formatDate(keptFrom, TZ, locale) });
  // В плитке места мало: «с 05.09», полная фраза — под полоской и в подсказке столбика.
  const keptShort = tFormat(locale, "statsOnlineFrom", { date: formatDate(keptFrom, TZ, locale) });
  const periodSub = (from: string, days: number) =>
    from < keptFrom ? <span title={keptNote}>{keptShort}</span> : days ? tFormat(locale, "statsAccDays", { n: days }) : undefined;
  const dayOnline = onlineDays.find((d) => d.day === day) ?? null;
  const weekDays = onlineDays.filter((d) => d.day >= weekFrom);
  const sumSeconds = (rows: typeof onlineDays) => rows.reduce((s, d) => s + d.seconds, 0);
  const strip = Array.from({ length: 30 }, (_, i) => {
    const d = shiftDayIso(monthFrom, i);
    return { day: d, kept: d >= keptFrom, seconds: onlineDays.find((r) => r.day === d)?.seconds ?? null };
  });
  const stripMax = Math.max(60, ...strip.map((c) => c.seconds ?? 0));
  const hours = groupByHour(events);
  const kindKey = { view: "statsKindView", click: "statsKindClick", action: "statsKindAction" } as const;
  const legend: [keyof typeof kindKey, string][] = [
    ["view", "bg-muted-foreground/40"],
    ["click", "bg-accent"],
    ["action", "bg-success"],
  ];
  const q = (d: string) => {
    const p = new URLSearchParams();
    if (company) p.set("company", company.company_id);
    if (person) p.set("user", person.user_id);
    p.set("day", d);
    return `/platform/stats/people?${p.toString()}`;
  };
  const select = "min-h-10 w-full min-w-0 rounded-xl border border-border bg-transparent px-3 text-sm text-foreground disabled:opacity-50";

  return (
    <div className="space-y-4">
      <StatsHeader icon="user" title={t(locale, "statsTitle")} subtitle={t(locale, "statsBerlinNote")} />
      <StatsNav />

      <AutoSubmitForm resets={{ company: ["user"] }} className="space-y-2 rounded-2xl bg-card p-3 shadow-sm">
        <div className="grid grid-cols-2 gap-2">
          <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
            {t(locale, "statsCompanies")}
            <select name="company" defaultValue={company?.company_id ?? ""} key={`c${company?.company_id ?? ""}`} className={select}>
              <option value="">—</option>
              {companies.map((c) => <option key={c.company_id} value={c.company_id}>{c.company_name}</option>)}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
            {t(locale, "statsPeople")}
            <select name="user" defaultValue={person?.user_id ?? ""} key={`u${person?.user_id ?? ""}`} disabled={!company} className={select}>
              <option value="">—</option>
              {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.full_name || p.user_id.slice(0, 8)}</option>)}
            </select>
          </label>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">{t(locale, "statsDay")}</span>
          <DayStepper
            day={day}
            prev={shiftDayIso(day, -1)}
            next={shiftDayIso(day, 1)}
            min={minDay}
            max={today}
            hrefFor={q}
            prevLabel={t(locale, "statsPrevDay")}
            nextLabel={t(locale, "statsNextDay")}
            dayLabel={t(locale, "statsDay")}
          />
        </div>
        <noscript>
          <button type="submit" className="min-h-9 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground">
            {t(locale, "statsShow")}
          </button>
        </noscript>
      </AutoSubmitForm>

      {person && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <StatTile
            label={t(locale, "statsOnlineDay")}
            value={<span className="text-lg">{dayOnline ? formatOnlineSeconds(dayOnline.seconds) : "—"}</span>}
            sub={
              dayOnline
                ? `${formatTime(dayOnline.first_seen, TZ, locale)}–${formatTime(dayOnline.last_seen, TZ, locale)}`
                : dayKept
                  ? undefined
                  : <span title={keptNote}>{keptShort}</span>
            }
          />
          <StatTile
            label={t(locale, "statsOnlineWeek")}
            value={<span className="text-lg">{weekDays.length ? formatOnlineSeconds(sumSeconds(weekDays)) : "—"}</span>}
            sub={periodSub(weekFrom, weekDays.length)}
          />
          <StatTile
            label={t(locale, "statsOnlineMonth")}
            value={<span className="text-lg">{onlineDays.length ? formatOnlineSeconds(sumSeconds(onlineDays)) : "—"}</span>}
            sub={periodSub(monthFrom, onlineDays.length)}
          />
          <StatTile label={t(locale, "statsEvents")} value={<span className="text-lg">{events.length}</span>} />
        </div>
      )}

      {/* Онлайн по дням: 30 дней до выбранного; столбик ведёт на свой день. */}
      {person && onlineDays.length > 0 && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t(locale, "statsOnlineByDays")}</p>
          <p className="text-xs text-muted-foreground">
            {formatDate(monthFrom, TZ, locale)} – {formatDate(day, TZ, locale)}
            {monthFrom < keptFrom && <span className="block">{keptNote}</span>}
          </p>
          <ul className="mt-3 flex h-24 items-end gap-0.5">
            {strip.map((c) => {
              const h = !c.kept ? 80 : c.seconds === null ? 2 : Math.max(4, Math.round((c.seconds / stripMax) * 80));
              const label = `${formatWeekdayDay(c.day, locale)} · ${!c.kept ? keptNote : c.seconds === null ? "—" : formatOnlineSeconds(c.seconds)}`;
              return (
                <li key={c.day} className="flex h-full min-w-0 flex-1 items-end">
                  <Link
                    href={q(c.day)}
                    replace
                    scroll={false}
                    prefetch={false}
                    title={label}
                    aria-label={label}
                    aria-current={c.day === day ? "date" : undefined}
                    className={`block w-full rounded-sm ${
                      !c.kept
                        ? "border border-dashed border-border bg-transparent"
                        : c.day === day
                          ? "bg-accent"
                          : c.seconds === null
                            ? "bg-muted"
                            : "bg-accent/45 hover:bg-accent/70"
                    }`}
                    style={{ height: `${h}px` }}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {!person ? (
        <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">{t(locale, "statsPickPerson")}</p>
      ) : hours.length === 0 ? (
        <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">{t(locale, "statsNoEvents")}</p>
      ) : (
        <section className="rounded-2xl bg-card px-4 py-3 shadow-sm">
          <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {legend.map(([kind, cls]) => (
              <span key={kind} className="inline-flex items-center gap-1.5">
                <span className={`size-2 rounded-full ${cls}`} aria-hidden />
                {t(locale, kindKey[kind])}
              </span>
            ))}
          </p>
          <div className="mt-2 divide-y divide-border">
            {hours.map((g) => (
              <div key={g.hour} className="py-2.5">
                <p className="mb-1.5 flex items-baseline justify-between text-xs">
                  <span className="font-semibold tabular-nums">{g.hour}:00</span>
                  <span className="tabular-nums text-muted-foreground">{g.events.length}</span>
                </p>
                <ul className="space-y-1.5">
                  {g.events.map((e) => {
                    const sectionKey = pathLabelKey(e.path);
                    const result = typeof e.meta?.result === "string" ? e.meta.result : null;
                    const title =
                      e.kind === "view"
                        ? sectionKey
                          ? t(locale, sectionKey)
                          : e.path
                        : (() => {
                            // То же описание, что и в списке кнопок: имя в
                            // журнале служебное, человеку нужно словами.
                            const d = describeEvent(e.kind, e.name);
                            if (d.form === "action") return t(locale, d.labelKey);
                            if (d.form === "section") {
                              return `${t(locale, "statsEventSection")} «${d.sectionKey ? t(locale, d.sectionKey) : d.path}»`;
                            }
                            return d.form === "button" ? d.text : d.code;
                          })();
                    return (
                      <li key={e.id} className="flex items-baseline gap-2 text-sm">
                        <span className="w-11 shrink-0 text-xs tabular-nums text-muted-foreground">{formatTime(e.created_at, TZ, locale)}</span>
                        <span className={`size-2 shrink-0 -translate-y-px rounded-full ${dotClass(e)}`} title={t(locale, kindKey[e.kind])} aria-hidden />
                        <span className="min-w-0 flex-1">
                          <span className={e.kind === "view" ? "text-muted-foreground" : "font-medium"}>{title}</span>
                          {result && (
                            <span className={`ml-1.5 text-xs ${result === "ok" ? "text-success" : "text-danger"}`}>{result}</span>
                          )}
                          {e.kind !== "view" && <span className="block truncate font-mono text-[11px] text-muted-foreground">{e.path}</span>}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
