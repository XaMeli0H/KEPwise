import { requirePlatformPage } from "@/lib/auth/platform-page";
import { getCompanies, getPeopleOfCompany, getPersonDay, getUserDayOnline } from "@/lib/activity/query";
import { formatOnlineMinutes, groupByHour, isCalendarDay, pathLabelKey, todayInStatsTz } from "@/lib/activity/aggregate";
import { describeEvent } from "@/lib/activity/event-labels";
import { formatTime } from "@/lib/i18n/datetime";
import { t, tFormat } from "@/lib/i18n/messages";
import { StatsNav } from "@/components/platform/stats-nav";
import { AppIcon } from "@/components/ui/app-icon";

// «Человек»: лента событий за день. Выбор компании, человека и даты — обычная
// GET-форма, без клиентского состояния: страница серверная, как весь кабинет.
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
  const day = isCalendarDay(sp.day) ? sp.day : todayInStatsTz();
  const companies = await getCompanies(30);
  const company = companies.find((c) => c.company_id === sp.company) ?? null;
  const people = company ? await getPeopleOfCompany(company.company_id) : [];
  const person = people.find((p) => p.user_id === sp.user) ?? null;
  const events = person ? await getPersonDay(person.user_id, day) : [];
  const dayOnline = person ? await getUserDayOnline(person.user_id, day) : null;
  const hours = groupByHour(events);
  const kindKey = { view: "statsKindView", click: "statsKindClick", action: "statsKindAction" } as const;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold"><AppIcon name="globe" className="inline size-5 -translate-y-px" /> {t(locale, "statsTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "statsBerlinNote")}</p>
      </div>
      <StatsNav />

      <form method="get" className="flex flex-wrap items-end gap-2 rounded-2xl bg-card p-4 shadow-sm">
        <label className="flex min-w-[180px] flex-1 flex-col gap-1 text-xs text-muted-foreground">
          {t(locale, "statsCompanies")}
          <select name="company" defaultValue={company?.company_id ?? ""} className="min-h-11 rounded-xl border border-border bg-card px-3 text-sm text-foreground">
            <option value="">—</option>
            {companies.map((c) => <option key={c.company_id} value={c.company_id}>{c.company_name}</option>)}
          </select>
        </label>
        <label className="flex min-w-[180px] flex-1 flex-col gap-1 text-xs text-muted-foreground">
          {t(locale, "statsPeople")}
          <select name="user" defaultValue={person?.user_id ?? ""} disabled={!company} className="min-h-11 rounded-xl border border-border bg-card px-3 text-sm text-foreground disabled:opacity-50">
            <option value="">—</option>
            {people.map((p) => <option key={p.user_id} value={p.user_id}>{p.full_name || p.user_id.slice(0, 8)}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t(locale, "statsDay")}
          <input type="date" name="day" defaultValue={day} className="min-h-11 rounded-xl border border-border bg-card px-3 text-sm text-foreground" />
        </label>
        <button type="submit" className="min-h-11 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground">
          {t(locale, "statsShow")}
        </button>
      </form>

      {person && (
        <p className="text-sm text-muted-foreground">
          {dayOnline
            ? tFormat(locale, "statsPersonOnline", {
                minutes: formatOnlineMinutes(dayOnline.minutes),
                from: formatTime(dayOnline.first, "Europe/Berlin", locale),
                to: formatTime(dayOnline.last, "Europe/Berlin", locale),
              })
            : t(locale, "statsPersonOnlineNone")}
        </p>
      )}

      {!person ? (
        <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">{t(locale, "statsPickPerson")}</p>
      ) : hours.length === 0 ? (
        <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">{t(locale, "statsNoEvents")}</p>
      ) : (
        <div className="space-y-3">
          {hours.map((g) => (
            <section key={g.hour} className="rounded-2xl bg-card p-4 shadow-sm">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.hour}:00</p>
              <ul className="space-y-1 text-sm">
                {g.events.map((e) => {
                  const sectionKey = pathLabelKey(e.path);
                  const result = typeof e.meta?.result === "string" ? e.meta.result : null;
                  return (
                    <li key={e.id} className="flex flex-wrap items-baseline gap-x-2">
                      <span className="w-14 shrink-0 tabular-nums text-muted-foreground">{formatTime(e.created_at, "Europe/Berlin", locale)}</span>
                      <span className="rounded-md bg-muted px-1.5 text-[11px] uppercase tracking-wide text-muted-foreground">{t(locale, kindKey[e.kind])}</span>
                      <span className="font-medium">
                        {e.kind === "view"
                          ? sectionKey
                            ? t(locale, sectionKey)
                            : e.path
                          : (() => {
                              // То же описание, что и в таблице кнопок: имя в
                              // журнале служебное, человеку нужно словами.
                              const d = describeEvent(e.kind, e.name);
                              if (d.form === "action") return t(locale, d.labelKey);
                              if (d.form === "section") {
                                return `${t(locale, "statsEventSection")} «${d.sectionKey ? t(locale, d.sectionKey) : d.path}»`;
                              }
                              return d.form === "button" ? d.text : d.code;
                            })()}
                      </span>
                      {e.kind !== "view" && <span className="font-mono text-xs text-muted-foreground">{e.path}</span>}
                      {result && <span className={`text-xs ${result === "ok" ? "text-success" : "text-danger"}`}>{result}</span>}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
