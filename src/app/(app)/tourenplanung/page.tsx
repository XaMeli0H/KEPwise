// src/app/(app)/tourenplanung/page.tsx — недельный план туров по дням (135).
//
// Доска считается из карточек (туры, водители, машины, отпуска, больничные)
// и записей плана; руками ставятся только замены и стажёры. Четыре вида: туры
// полосками, люди лентой, лист на стену — по неделе; «День» — по календарю
// (дни курьеров FLEX); «Лист» ещё и месячный — таблица курьеров по дням. Право: читать — модуль «Отпуска» (scheduling), ставить —
// его же «изменять».
import Link from "next/link";
import { redirect } from "next/navigation";
import { canEditModule, canWrite, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { intlLocale, todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { buildBoard, pairCardState } from "@/lib/tourenplanung/board";
import { buildSheet } from "@/lib/tourenplanung/sheet";
import { loadWeek } from "@/lib/tourenplanung/load";
import { hasCouriers, loadCourierPeriod } from "@/lib/tourenplanung/courier-load";
import type { CourierState } from "@/lib/tourenplanung/courier";
import { buildCourierMonth, withoutNotes } from "@/lib/tourenplanung/courier-month";
import { resolveFederalState } from "@/lib/scheduling/holidays";
import { addDays, calendarWeek, defaultWeek, isoWeekNumber, mondayOf, resolveCalendarDay, resolveDay, resolveWeek, weekDays } from "@/lib/tourenplanung/week";
import { dayNum, dayShort } from "@/lib/tourenplanung/format";
import { BoardView, type BoardViewKind } from "@/components/tourenplanung/board-view";
import { WallSheet } from "@/components/tourenplanung/wall-sheet";
import { CourierMonthSheet } from "@/components/tourenplanung/courier-month-sheet";
import { AppIcon } from "@/components/ui/app-icon";
import { SectionMenu } from "@/components/ui/section-menu";
import { canViewUsage } from "@/lib/fleet-usage/load-server";
import { monthBounds, resolveMonth, shiftMonth } from "@/lib/fleet-usage/calendar";

const VIEWS: BoardViewKind[] = ["tours", "people", "day", "sheet"];

/** Все календарные дни месяца (включая выходные): месячный лист не зависит от рабочей недели. */
function calendarDays(month: string): string[] {
  const { first, last } = monthBounds(month);
  const out: string[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Слова колонки «где был» в списке заметок месяца — по языку экрана (файл говорит по-немецки сам). */
function whereWords(locale: Locale) {
  return (s: CourierState): string => {
    switch (s.kind) {
      case "absent":
        return t(locale, s.absence.reason === "vacation" ? "tpAbsVacation" : s.absence.reason === "unpaid" ? "tpAbsUnpaid" : s.absence.reason === "sick" ? "tpAbsSick" : "tpAbsOther");
      case "drives":
        return tFormat(locale, "cdDrives", { n: s.tours.map((x) => x.tour_number).join(", ") });
      case "rides_with":
        return tFormat(locale, "cdRidesWith", { name: s.driver_name, n: s.tours.map((x) => x.tour_number).join(", ") });
      case "tour_help":
        return tFormat(locale, "cdHelps", { n: s.tour_number });
      case "own_depot":
        return t(locale, "cdOwnDepot");
      case "other_place":
        return s.label;
      case "frei":
        return t(locale, "cdFrei");
      case "unassigned":
        return "—";
      case "outside":
        return "";
    }
  };
}

export default async function TourenplanungPage({
  searchParams,
}: {
  searchParams: Promise<{ week?: string; view?: string; date?: string; sheet?: string; month?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "scheduling")) redirect(homePath(session));
  const sp = await searchParams;
  const locale = resolveLocale(session.profile?.locale);
  const org = session.organization;
  const today = todayIn(org.timezone);
  const vacationWeek = session.company?.vacation_week ?? org.vacation_week ?? "mon_fri";
  const view: BoardViewKind = VIEWS.includes(sp.view as BoardViewKind) ? (sp.view as BoardViewKind) : "tours";
  // «День» листается по календарю, включая субботу и воскресенье: его неделя —
  // та, где лежит выбранный день, а `week=` в адресе игнорируется. Остальные
  // виды — как раньше, неделя из адреса.
  const calendarDay = view === "day" ? resolveCalendarDay(sp.date, today) : null;
  const week = calendarDay ? mondayOf(calendarDay) : resolveWeek(sp.week, today, vacationWeek);
  // «Лист» бывает недельным (туры, лист на стену) и месячным (курьеры FLEX по дням).
  // Месячный читает только дни курьеров за месяц — недельная доска ему не нужна.
  const monthMode = view === "sheet" && sp.sheet === "month";
  const month = monthMode ? resolveMonth(sp.month, today) : null;
  const state = resolveFederalState(org, session.company);
  const days = weekDays(week, vacationWeek);
  const date = calendarDay ?? resolveDay(sp.date, days, today);
  // Колонка, на которую вёл счётчик дня над доской: только явный `date=`, а не «сегодня или понедельник».
  const highlightDate = view === "tours" && sp.date && days.includes(sp.date) ? sp.date : null;
  const canEdit = canEditModule(session, "scheduling");
  // Подписка закрыла запись: canEdit ложен не из-за права модуля — лист про право не говорит, баннер есть в оболочке.
  const subscriptionReadOnly = !canWrite(session);
  // «Сотрудники» пускают admin / fleet / hr (employees/page.tsx); роли только-scheduling ссылку не даём.
  const canOpenEmployees = isAdmin(session) || hasModuleAccess(session, "fleet") || hasModuleAccess(session, "hr");
  // Заводить туры в «Операции → Туры» — то же право, что у createTour: scheduling или hr «изменять».
  const canManageTours = canEditModule(session, "scheduling") || canEditModule(session, "hr");

  const supabase = await createClient();
  // Одна загрузка на страницу: «День» читает неделю целиком вместе с днями курьеров
  // и строит из неё доску счётчиков, остальные виды — прежняя `loadWeek`. «Сегодня»
  // нужен знать, есть ли в локации курьеры, во всех видах — в той же волне.
  // Один флаг на три места месячного листа: больничные скрыты, заметок нет, баннер стоит.
  // Врозь они расходятся: без больничных «krank bis Fr» стал бы заметкой обычного дня.
  const platform = session.isPlatformAdmin;
  const courierOpts = { week: vacationWeek, state, hideSick: platform };
  const monthDates = month ? calendarDays(month) : [];
  const [loaded, couriersExist] = await Promise.all([
    view === "day"
      ? loadCourierPeriod(supabase, org, calendarWeek(week), today, courierOpts).then((period) => ({ period, input: { ...period.input, days }, earlier: period.earlier }))
      : monthMode
        ? loadCourierPeriod(supabase, org, monthDates, today, courierOpts).then((period) => ({ period, input: period.input, earlier: period.earlier }))
        : loadWeek(supabase, org.id, days, today, org.timezone).then((w) => ({ period: null, ...w })),
    hasCouriers(supabase, org.id),
  ]);
  const { period, input, earlier } = loaded;
  // Месяц: доска уже построена загрузкой за весь период — второй раз её не считаем.
  const board = monthMode && period ? period.board : buildBoard(input);
  const sheet = view === "sheet" && !monthMode ? buildSheet(board) : null;
  const builtMonth =
    monthMode && period && month
      ? buildCourierMonth(period.days, {
          dates: monthDates,
          workdays: period.workdays,
          today,
          trackingFrom: period.trackingFrom,
          external: false,
          where: whereWords(locale),
        })
      : null;
  const courierMonth = builtMonth && platform ? withoutNotes(builtMonth) : builtMonth;

  // «День» — адрес без `week=` (неделя следует за днём); остальным видам дата нужна
  // только как подсветка колонки, поэтому пишется лишь когда передана явно.
  const href = (over: { week?: string; view?: BoardViewKind; date?: string; sheet?: "week" | "month"; month?: string }) => {
    const q = new URLSearchParams();
    const v = over.view ?? view;
    // «Лист» помнит свой режим: месячный остаётся месячным при переходе между видами и обратно.
    if (v === "sheet" && (over.sheet ? over.sheet === "month" : monthMode)) {
      return `/tourenplanung?view=sheet&sheet=month&month=${over.month ?? month ?? resolveMonth(addDays(week, 3).slice(0, 7), today)}`;
    }
    if (v !== "day") q.set("week", over.week ?? week);
    if (v !== "tours") q.set("view", v);
    if (v === "day") q.set("date", over.date ?? date);
    else if (over.date) q.set("date", over.date);
    return `/tourenplanung?${q.toString()}`;
  };
  // Стрелки недели в «Дне» сдвигают выбранный день на семь, а не сбрасывают его.
  const shiftWeek = (n: number) => (view === "day" ? href({ date: addDays(date, n) }) : href({ week: addDays(week, n) }));
  const kw = isoWeekNumber(week);
  const totalHoles = board.counters.reduce((n, c) => n + c.holes, 0);
  const internsWithout = Math.max(...board.counters.map((c) => c.interns_without), 0);
  // На «Турах» у редактора те же стажёры стоят карточкой «Стажёр без пары» с
  // подсказкой — второй счётчик с другим числом (максимум по дням против числа
  // стажёров) только путал бы. Там, где карточки нет, счётчик остаётся ссылкой.
  // Карточка говорит о стажёрах и строкой «прошедшие дни без водителя» — тогда
  // счётчик тоже прячем: два сигнала об одном и том же (QA F6). Зелёного «все с
  // водителем» при ненулевом счётчике не бывает — это правило `pairCardState`.
  const cardKind = pairCardState(board, today).kind;
  const pairCardShown = view === "tours" && canEdit && (cardKind === "suggest" || cardKind === "past_only");
  const flexOpen = Math.max(...board.counters.map((c) => c.flex_open), 0);
  // В «Дне» «Сегодня» нужна, пока выбран не сегодняшний день; в остальных — пока неделя не текущая.
  const showToday = view === "day" ? date !== today : !days.includes(today);
  // Месяц: «Сегодня» нужна, пока открыт не текущий; дальше следующего месяца не листаем (resolveMonth).
  const currentMonth = today.slice(0, 7);
  const monthLabel = month
    ? new Intl.DateTimeFormat(intlLocale(locale), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`))
    : "";
  const nextMonthAllowed = month !== null && shiftMonth(month, 1) <= shiftMonth(currentMonth, 1);

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="page-title">{t(locale, "tpTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t(locale, "tpDesc")}</p>
        </div>
        {/* «Использование машин» (03.10): лист открыт и планированию туров — у роли
            только с «Tourenplanung» в «Автопарк» входа нет, поэтому вход и отсюда. */}
        {canViewUsage(session) && (
          <SectionMenu items={[{ label: t(locale, "fuTitle"), href: "/fleet/usage", icon: "calendar" }]} />
        )}
      </div>

      {/* Месяц (режим «Лист»): стрелки месяца вместо стрелок недели. */}
      {month ? (
        <div className="flex items-center gap-2">
          <Link replace href={href({ view: "sheet", month: shiftMonth(month, -1) })} aria-label="‹" className="flex size-9 items-center justify-center rounded-full bg-card shadow-sm">‹</Link>
          <p className="min-w-0 flex-1 truncate text-sm font-medium capitalize">{monthLabel}</p>
          {nextMonthAllowed ? (
            <Link replace href={href({ view: "sheet", month: shiftMonth(month, 1) })} aria-label="›" className="flex size-9 items-center justify-center rounded-full bg-card shadow-sm">›</Link>
          ) : (
            <span aria-hidden className="flex size-9 items-center justify-center rounded-full bg-card text-muted-foreground/40 shadow-sm">›</span>
          )}
          {month !== currentMonth && (
            <Link replace href={href({ view: "sheet", month: currentMonth })} className="rounded-full bg-card px-3 py-1.5 text-xs font-medium shadow-sm">
              {t(locale, "tpToday")}
            </Link>
          )}
        </div>
      ) : (
      /* Неделя: стрелки, подпись, «Сегодня». */
      <div className="flex items-center gap-2">
        <Link replace href={shiftWeek(-7)} aria-label="‹" className="flex size-9 items-center justify-center rounded-full bg-card shadow-sm">‹</Link>
        <p className="min-w-0 flex-1 truncate text-sm font-medium">
          {tFormat(locale, "tpWeekLabel", { n: kw, from: dayNum(days[0], locale), to: dayNum(days[days.length - 1], locale) })}
        </p>
        <Link replace href={shiftWeek(7)} aria-label="›" className="flex size-9 items-center justify-center rounded-full bg-card shadow-sm">›</Link>
        {showToday && (
          // Без курьеров «День» пуст: ведём на «Туры» текущей недели.
          <Link replace href={couriersExist ? href({ view: "day", date: today }) : href({ week: defaultWeek(today, vacationWeek), view: "tours" })} className="rounded-full bg-card px-3 py-1.5 text-xs font-medium shadow-sm">
            {t(locale, "tpToday")}
          </Link>
        )}
      </div>
      )}

      {/* Виды. */}
      <div className="flex rounded-full bg-card p-1 shadow-sm">
        {VIEWS.map((v) => (
          <Link
            replace
            key={v}
            href={href({ view: v })}
            className={`flex-1 rounded-full py-1.5 text-center text-xs font-medium ${v === view ? "bg-accent text-accent-foreground" : "text-muted-foreground"}`}
          >
            {t(locale, v === "tours" ? "tpViewTours" : v === "people" ? "tpViewPeople" : v === "day" ? "tpViewDay" : "tpViewSheet")}
          </Link>
        ))}
      </div>

      {/* «Лист»: недельный по турам или месячный по курьерам — два режима одной вкладки. */}
      {view === "sheet" && (
        <div className="flex rounded-full bg-card p-1 shadow-sm">
          {(["week", "month"] as const).map((m) => (
            <Link
              replace
              key={m}
              href={href({ view: "sheet", sheet: m })}
              className={`flex-1 rounded-full py-1.5 text-center text-xs font-medium ${(m === "month") === monthMode ? "bg-accent text-accent-foreground" : "text-muted-foreground"}`}
            >
              {t(locale, m === "week" ? "cmSwitchWeek" : "cmSwitchMonth")}
            </Link>
          ))}
        </div>
      )}

      {/* Счётчики по дням: главное, ради чего открывают экран. */}
      {board.tours.length > 0 && !monthMode && (
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
          {board.counters.map((c) => (
            <Link
              replace
              key={c.date}
              href={href({ view: "tours", date: c.date })}
              className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                c.holes > 0
                  ? "bg-danger/15 text-danger"
                  : session.isPlatformAdmin
                    ? "bg-card text-muted-foreground"
                    : "bg-success/15 text-success"
              } ${c.date === today ? "ring-1 ring-accent" : ""}`}
            >
              {dayShort(c.date, locale)} {c.holes > 0 ? tFormat(locale, "tpHolesShort", { n: c.holes }) : session.isPlatformAdmin ? "" : t(locale, "tpClosedShort")}
            </Link>
          ))}
          {/* Ведёт в «Люди»: там стажёр без водителя виден в ленте и ставится кнопкой. */}
          {internsWithout > 0 && !pairCardShown && (
            <Link
              replace
              href={href({ view: "people" })}
              className="shrink-0 rounded-full bg-warning/15 px-2.5 py-1 text-[11px] font-medium text-warning"
            >
              {tFormat(locale, "tpInternsWithoutCount", { n: internsWithout })} ›
            </Link>
          )}
          {flexOpen > 0 && (
            <span className="shrink-0 rounded-full bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
              {tFormat(locale, "tpFlexOpenCount", { n: flexOpen })}
            </span>
          )}
        </div>
      )}

      {/* В месяце баннер больничных стоит в самом листе. */}
      {session.isPlatformAdmin && !monthMode && (
        <p className="rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">{t(locale, "sickProviderBlocked")}</p>
      )}

      {/* «Нет туров» закрывает только виды, которым туры нужны; «День» и месячный лист от них не зависят. */}
      {board.tours.length === 0 && view !== "day" && !monthMode ? (
        <section className="rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
          {/* Туры заводят в «Операции → Туры» (решение 50), не в карточке: до 27.09 текст
              и ссылка вели в «Сотрудники», где кнопки создания тура нет (OPS M6). Экран
              туров открыт любому с доступом к этой доске; заводить — праву «изменять». */}
          <p>{t(locale, "tpNoToursOps")}</p>
          <Link href="/daily/tours" className="mt-2 inline-flex items-center gap-1 text-accent">
            <AppIcon name="package" className="size-4" /> {t(locale, "toursTitle")} ›
          </Link>
          {!canManageTours && <p className="mt-2 text-xs">{t(locale, "tpAskToursEdit")}</p>}
        </section>
      ) : (
        <>
          {board.no_owner_tours > 0 && view !== "sheet" && (
            <p className="rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">
              {tFormat(locale, "tpNoOwnerHint", { n: board.no_owner_tours })}
              {!canOpenEmployees && ` ${t(locale, "tpAskOwnerAssign")}`}
            </p>
          )}
          {view === "day" && period ? (
            // Заглушка до экрана дня курьера: дата и число строк курьеров этого дня.
            <section className="rounded-2xl bg-card p-3 text-sm shadow-sm">
              <p className="font-semibold">{dayShort(date, locale)} {dayNum(date, locale)}</p>
              <p className="text-muted-foreground">{period.days.filter((d) => d.date === date).length}</p>
            </section>
          ) : courierMonth && month ? (
            <CourierMonthSheet
              month={month}
              sheet={courierMonth}
              locale={locale}
              today={today}
              hasState={state !== null}
              providerBlocked={platform}
              hasCouriers={couriersExist}
              canOpenEmployees={canOpenEmployees}
            />
          ) : view === "sheet" && sheet ? (
            <WallSheet
              sheet={sheet}
              days={days}
              kw={kw}
              week={week}
              orgName={session.company?.name ?? org.name}
              locale={locale}
              providerBlocked={session.isPlatformAdmin}
            />
          ) : (
            <BoardView
              board={board}
              earlier={earlier}
              view={view}
              highlightDate={highlightDate}
              today={today}
              locale={locale}
              canEdit={canEdit}
              subscriptionReadOnly={subscriptionReadOnly}
              moduleLabel={t(locale, "scheduling")}
              totalHoles={totalHoles}
              week={week}
            />
          )}
        </>
      )}
    </div>
  );
}
