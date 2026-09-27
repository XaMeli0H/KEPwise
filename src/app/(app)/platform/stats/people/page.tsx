import { requirePlatformPage } from "@/lib/auth/platform-page";
import { getCompanies, getPeopleOfCompany, getPersonDay, getUserDayOnline } from "@/lib/activity/query";
import { formatOnlineMinutes, groupByHour, isCalendarDay, pathLabelKey, shiftDayIso, todayInStatsTz } from "@/lib/activity/aggregate";
import { describeEvent } from "@/lib/activity/event-labels";
import { formatTime } from "@/lib/i18n/datetime";
import { t } from "@/lib/i18n/messages";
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
  const day = isCalendarDay(sp.day) ? sp.day : today;
  const companies = await getCompanies(30);
  const company = companies.find((c) => c.company_id === sp.company) ?? null;
  const people = company ? await getPeopleOfCompany(company.company_id) : [];
  const person = people.find((p) => p.user_id === sp.user) ?? null;
  const events = person ? await getPersonDay(person.user_id, day) : [];
  const dayOnline = person ? await getUserDayOnline(person.user_id, day) : null;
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
        <div className="grid grid-cols-3 gap-2">
          <StatTile
            label={t(locale, "statsOnlineDay")}
            value={<span className="text-lg">{dayOnline ? formatOnlineMinutes(dayOnline.minutes) : "—"}</span>}
          />
          <StatTile
            label={t(locale, "statsOnlineRange")}
            value={
              <span className="text-lg">
                {dayOnline ? `${formatTime(dayOnline.first, TZ, locale)}–${formatTime(dayOnline.last, TZ, locale)}` : "—"}
              </span>
            }
          />
          <StatTile label={t(locale, "statsEvents")} value={<span className="text-lg">{events.length}</span>} />
        </div>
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
