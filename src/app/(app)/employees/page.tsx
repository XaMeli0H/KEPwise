// src/app/(app)/employees/page.tsx — "Team" operational overview:
// today's availability + attention items, then a rich roster of cards.
// Строки и счётчики собирает общий загрузчик `roster-view.tsx` (03.10): на ПК
// те же строки стоят колонкой слева (`@list/default.tsx`).
// «Все локации» (07.10): люди всех депо с правом, чипы локаций (`?loc=`),
// строка о депо без доступа; правки нет — «Добавить» и массовый перевод скрыты,
// тап по человеку — вход в его депо.
import { homePath } from "@/lib/auth/home";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { Button } from "@/components/ui/button";
import { BirthdayConfetti } from "@/components/personnel/birthday-confetti";
import { t, tFormat, resolveLocale } from "@/lib/i18n/messages";
import { backToAllShown, isAllScope, listStayOn } from "@/lib/auth/scope";
import { BackToAllLocations } from "@/components/locations/back-to-all-locations";
import { locTag } from "@/lib/locations/scope-chips";
import { listPdfHref } from "@/lib/export/list-href";
import { AttentionNames } from "@/components/personnel/attention-names";
import { EmployeeSearchList, type EmployeeStatus } from "@/components/personnel/employee-search-list";
import { SectionMenu } from "@/components/ui/section-menu";
import {
  employeesFilterHref,
  employeesListRight,
  listColumnShown,
  loadEmployeeRoster,
  summaryForLoc,
  type RosterPerson,
} from "@/lib/personnel/roster-view";
import { EmployeesDashboard } from "@/components/dashboard/employees-dashboard";
import { loadAbsenceDaily, loadUpcomingEvents } from "@/lib/dashboard/absences-server";
import { warmAttention } from "@/lib/dashboard/attention-server";
import { loadHeadcountTrend } from "@/lib/dashboard/headcount-server";

export default async function EmployeesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; loc?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");

  if (!employeesListRight(session)) redirect(homePath(session));
  // В «Все локации» canEditModule и так false (hasModuleEditRight): «Добавить»
  // скрыт без отдельной проверки режима.
  const canEdit = canEditModule(session, "fleet") || canEditModule(session, "hr");
  const all = isAllScope(session);

  const sp = await searchParams;
  const statusFilter: EmployeeStatus | null =
    sp.status === "available" || sp.status === "vacation" || sp.status === "sick"
      ? sp.status
      : null;

  const locale = resolveLocale(session.profile?.locale);
  // На ПК с xl список стоит колонкой слева (`@list/default.tsx`), и страница
  // свой список, шапку и архив прячет — по ТОМУ ЖЕ правилу, что показывает
  // колонку слот, чтобы на экране был ровно один список. Обзор (счётчики,
  // «Внимание», конфетти) остаётся справа. На телефоне — как прежде.
  const column = listColumnShown(session, await headers());
  const hideAtXl = column ? " xl:hidden" : "";
  // Новая фирма на ПК: вместо нулей — призыв с тем же текстом и той же кнопкой,
  // что в пустом состоянии телефона (решение прогулки 03.10 № 13; ссылки
  // «Импорт» здесь нет — на телефоне её нет, правило «ПК = телефон»).
  // Дашборд ПК: его загрузчики (cache) стартуют до ожидания списка — одной волной
  // с ним. Блоки сами ждут и сами показывают отказ; здесь отказ лишь не должен
  // стать «необработанным».
  if (column) {
    // warmAttention — лента движка для «Внимания»: тяжелее всего остального, и без
    // прогрева стартовала бы только после списка (ревью стыков 05.10).
    for (const p of [loadHeadcountTrend(session), loadAbsenceDaily(session), loadUpcomingEvents(session), warmAttention(session, "employees")]) p.catch(() => {});
  }
  const roster = await loadEmployeeRoster(session);
  const { archivedCards } = roster;
  const emptyCall = column && roster.cards.length === 0;
  // Общий режим: локация — вторая ось (`?loc=`); чужое или пустое значение — без фильтра.
  const locFilter = all && roster.locChips.some((c) => c.id === sp.loc) ? sp.loc! : null;
  // Срез локации — основа и для чисел плиток и «Внимания»: они совпадают со списком.
  const locCards = locFilter ? roster.cards.filter((c) => c.tags.includes(locTag(locFilter))) : roster.cards;
  const inLoc = (e: RosterPerson) => !locFilter || e.orgId === locFilter;
  const docList = roster.docList.filter(inLoc);
  const obList = roster.obList.filter(inLoc);
  const summary = summaryForLoc(roster, locFilter);

  // Roster filtered by the tapped status chip (toggle: tap again to clear).
  const shown = statusFilter ? locCards.filter((c) => c.tags.includes(statusFilter)) : locCards;

  return (
    // С колонкой справа — дашборд раздела (05.10): две колонки блоков, поэтому
    // ширина как у карточки в SplitView (max-w-6xl), по центру.
    <div className={`space-y-4${column ? " xl:mx-auto xl:w-full xl:max-w-6xl" : ""}`}>
      {roster.celebratingAny && <BirthdayConfetti today={roster.orgToday} />}
      {/* Вернулись «Назад» из карточки, открытой из «Все локации» (/qa 08.10, U4):
          в одной локации чипов нет — путь обратно в общий вид с теми же фильтрами. */}
      {backToAllShown(session, sp.loc) && (
        <BackToAllLocations locale={locale} stayOn={listStayOn("/employees", sp)} />
      )}
      {/* flex-wrap: на телефоне крупный заголовок и кнопка в одну строку не входят —
          кнопки уходят строкой ниже, а слово не рвётся дефисом («Сотрудни-ки», 12.10). */}
      <div className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-2${hideAtXl}`}>
        <h1 className="page-title">{t(locale, "employees")}</h1>
        <div className="ml-auto flex items-center gap-1">
          {canEdit && (
            <Link href="/employees/new">
              <Button>{t(locale, "addEmployee")}</Button>
            </Link>
          )}
          {/* Список в PDF (02.10) — для чтения и печати, без реквизитов. */}
          {/* Выбран чип локации — файл только по ней (/qa 08.10, U5). */}
          <SectionMenu items={[{ label: t(locale, "listPdf"), href: listPdfHref("/api/lists/employees", locFilter), icon: "download" }]} />
        </div>
      </div>

      {/* «Все локации»: депо без права на список — названы, а не тихо пропущены. */}
      {roster.gaps.map((name) => (
        <p key={name} className={`rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground${hideAtXl}`}>
          {tFormat(locale, "allLocNoAccess", { name })}
        </p>
      ))}
      {/* «Все локации»: чипы «Все · <депо> …» с числом людей; депо с нулём остаётся.
          С колонкой на ПК те же чипы стоят в ней. */}
      {all && roster.locChips.length > 0 && (
        <div className={`no-scrollbar flex flex-nowrap gap-2 overflow-x-auto text-sm${hideAtXl}`}>
          {[{ id: null as string | null, label: t(locale, "allLocChipAll"), n: roster.cards.length }, ...roster.locChips].map((c) => {
            const pressed = locFilter === c.id;
            return (
              <Link replace
                key={c.id ?? "all"}
                href={employeesFilterHref({ status: statusFilter, loc: locFilter }, { loc: c.id })}
                aria-pressed={pressed}
                className={`flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 font-medium ${
                  pressed ? "bg-accent/10 text-accent ring-1 ring-accent" : "bg-card text-muted-foreground"
                }`}
              >
                <span className="tabular-nums">{c.n}</span>
                {c.label}
              </Link>
            );
          })}
        </div>
      )}

      {emptyCall && (
        <div className="hidden flex-col items-center gap-3 rounded-2xl bg-card p-8 text-center shadow-sm xl:flex">
          <p className="text-sm text-muted-foreground">{t(locale, "noEmployees")}</p>
          {canEdit && (
            <Link href="/employees/new">
              <Button>{t(locale, "addEmployee")}</Button>
            </Link>
          )}
        </div>
      )}

      {/* ПК с колонкой: дашборд раздела вместо плиток и «Внимания» ниже (они
          с xl спрятаны). Пустая фирма — только призыв выше, без дашборда. */}
      {column && !emptyCall && <EmployeesDashboard session={session} statusFilter={statusFilter} locFilter={locFilter} />}

      {/* Today's availability — tap to filter the roster, tap again to clear.
          С колонкой на ПК эти плитки спрятаны: те же счётчики-фильтры стоят
          плитками дашборда (05.10). */}
      <div className={`grid grid-cols-3 gap-2${column ? " xl:hidden" : ""}`}>
        {/* С колонкой то же пояснение стоит в ней — на ПК не дублируем. */}
        {session.isPlatformAdmin && (
          <p className={`w-full text-xs text-muted-foreground${column ? " xl:hidden" : ""}`}>{t(locale, "sickProviderBlocked")}</p>
        )}
        {summary.map((s) => {
          const isActive = statusFilter === s.status;
          return (
            <Link replace
              key={s.key}
              href={employeesFilterHref({ status: statusFilter, loc: locFilter }, { status: isActive ? null : s.status })}
              aria-pressed={isActive}
              className={`rounded-2xl p-3 text-center shadow-sm ${
                isActive ? "bg-accent/10 ring-1 ring-accent" : "bg-card"
              }`}
            >
              <p className={`text-2xl font-semibold ${s.cls}`}>{s.n}</p>
              <p className="text-xs text-muted-foreground">{t(locale, s.key)}</p>
            </Link>
          );
        })}
      </div>

      {/* Attention */}
      {(docList.length > 0 || obList.length > 0) && (
        <section className={`space-y-2 rounded-2xl bg-card p-4 shadow-sm${hideAtXl}`}>
          <p className="text-sm font-semibold"><AppIcon name="warn" className="inline size-4 -translate-y-px" /> {t(locale, "attention")}</p>
          {docList.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {t(locale, "docExpiring")} ({docList.length}): <AttentionNames list={docList} all={all} />
            </p>
          )}
          {obList.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {t(locale, "onboardingIncomplete")} ({obList.length}): <AttentionNames list={obList} all={all} />
            </p>
          )}
        </section>
      )}

      {/* Список с живым поиском: ищем по имени, должности, табельному номеру,
          машине и туру — то есть по тому, что человек видит в самой строке и с
          чем приходит («кто на B-12?», «где Иванов?»). */}
      <EmployeeSearchList
        className={column ? "xl:hidden" : undefined}
        dialogClassName={column ? "xl:hidden" : undefined}
        bulk={roster.bulk}
        cards={shown}
        placeholder={t(locale, "search")}
        // Фирма без сотрудников — «пока нет» и под фильтром (E-2, 04.10);
        // «по этому фильтру никого» — только когда люди вообще есть.
        empty={t(locale, roster.cards.length === 0 ? "noEmployees" : statusFilter || locFilter ? "noEmployeesForFilter" : "noEmployees")}
        noResults={t(locale, "nothingFound")}
      />

      {archivedCards.length > 0 && (
        <details className={`mt-2${hideAtXl}`}>
          <summary className="cursor-pointer text-sm text-muted-foreground">
            {t(locale, "showArchived")} ({archivedCards.length})
          </summary>
          <div className="mt-2 space-y-2 opacity-60">{archivedCards.map((c) => c.node)}</div>
        </details>
      )}
    </div>
  );
}
