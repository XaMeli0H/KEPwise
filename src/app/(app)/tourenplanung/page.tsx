// src/app/(app)/tourenplanung/page.tsx — недельный план туров по дням (135).
//
// Доска считается из карточек (туры, водители, машины, отпуска, больничные)
// и записей плана; руками ставятся только замены и стажёры. Четыре вида одной
// недели: туры полосками, люди лентой, день списком, лист на стену. Право:
// читать — модуль «Отпуска» (scheduling), ставить — его же «изменять».
import Link from "next/link";
import { redirect } from "next/navigation";
import { canEditModule, canWrite, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { buildBoard, internsWithoutDay, pairCardState } from "@/lib/tourenplanung/board";
import { buildSheet } from "@/lib/tourenplanung/sheet";
import { loadWeek } from "@/lib/tourenplanung/load";
import { addDays, defaultWeek, isoWeekNumber, resolveDay, resolveWeek, weekDays } from "@/lib/tourenplanung/week";
import { dayNum, dayShort } from "@/lib/tourenplanung/format";
import { BoardView, type BoardViewKind } from "@/components/tourenplanung/board-view";
import { WallSheet } from "@/components/tourenplanung/wall-sheet";
import { AppIcon } from "@/components/ui/app-icon";
import { SectionMenu } from "@/components/ui/section-menu";
import { canViewUsage } from "@/lib/fleet-usage/load-server";

const VIEWS: BoardViewKind[] = ["tours", "people", "day", "sheet"];

export default async function TourenplanungPage({
  searchParams,
}: {
  searchParams: Promise<{ week?: string; view?: string; date?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "scheduling")) redirect(homePath(session));
  const sp = await searchParams;
  const locale = resolveLocale(session.profile?.locale);
  const org = session.organization;
  const today = todayIn(org.timezone);
  const vacationWeek = session.company?.vacation_week ?? org.vacation_week ?? "mon_fri";
  const week = resolveWeek(sp.week, today, vacationWeek);
  const days = weekDays(week, vacationWeek);
  const date = resolveDay(sp.date, days, today);
  const view: BoardViewKind = VIEWS.includes(sp.view as BoardViewKind) ? (sp.view as BoardViewKind) : "tours";
  const canEdit = canEditModule(session, "scheduling");
  // Подписка закрыла запись: canEdit ложен не из-за права модуля — лист про право не говорит, баннер есть в оболочке.
  const subscriptionReadOnly = !canWrite(session);
  // «Сотрудники» пускают admin / fleet / hr (employees/page.tsx); роли только-scheduling ссылку не даём.
  const canOpenEmployees = isAdmin(session) || hasModuleAccess(session, "fleet") || hasModuleAccess(session, "hr");
  // Заводить туры в «Операции → Туры» — то же право, что у createTour: scheduling или hr «изменять».
  const canManageTours = canEditModule(session, "scheduling") || canEditModule(session, "hr");

  const supabase = await createClient();
  const { input, earlier } = await loadWeek(supabase, org.id, days, today, org.timezone);
  const board = buildBoard(input);
  const sheet = view === "sheet" ? buildSheet(board) : null;

  const href = (over: { week?: string; view?: BoardViewKind; date?: string }) => {
    const q = new URLSearchParams();
    q.set("week", over.week ?? week);
    const v = over.view ?? view;
    if (v !== "tours") q.set("view", v);
    if (v === "day") q.set("date", over.date ?? date);
    return `/tourenplanung?${q.toString()}`;
  };
  const kw = isoWeekNumber(week);
  const totalHoles = board.counters.reduce((n, c) => n + c.holes, 0);
  const internsWithout = Math.max(...board.counters.map((c) => c.interns_without), 0);
  const internsDay = internsWithoutDay(board.counters, today);
  // На «Турах» у редактора те же стажёры стоят карточкой «Стажёр без пары» с
  // подсказкой — второй счётчик с другим числом (максимум по дням против числа
  // стажёров) только путал бы. Там, где карточки нет, счётчик остаётся ссылкой.
  // Карточка говорит о стажёрах и строкой «прошедшие дни без водителя» — тогда
  // счётчик тоже прячем: два сигнала об одном и том же (QA F6). Зелёного «все с
  // водителем» при ненулевом счётчике не бывает — это правило `pairCardState`.
  const cardKind = pairCardState(board, today).kind;
  const pairCardShown = view === "tours" && canEdit && (cardKind === "suggest" || cardKind === "past_only");
  const flexOpen = Math.max(...board.counters.map((c) => c.flex_open), 0);
  const isCurrentWeek = days.includes(today);

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold">{t(locale, "tpTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t(locale, "tpDesc")}</p>
        </div>
        {/* «Использование машин» (03.10): лист открыт и планированию туров — у роли
            только с «Tourenplanung» в «Автопарк» входа нет, поэтому вход и отсюда. */}
        {canViewUsage(session) && (
          <SectionMenu items={[{ label: t(locale, "fuTitle"), href: "/fleet/usage", icon: "calendar" }]} />
        )}
      </div>

      {/* Неделя: стрелки, подпись, «Сегодня». */}
      <div className="flex items-center gap-2">
        <Link replace href={href({ week: addDays(week, -7) })} aria-label="‹" className="flex size-9 items-center justify-center rounded-full bg-card shadow-sm">‹</Link>
        <p className="min-w-0 flex-1 truncate text-sm font-medium">
          {tFormat(locale, "tpWeekLabel", { n: kw, from: dayNum(days[0], locale), to: dayNum(days[days.length - 1], locale) })}
        </p>
        <Link replace href={href({ week: addDays(week, 7) })} aria-label="›" className="flex size-9 items-center justify-center rounded-full bg-card shadow-sm">›</Link>
        {!isCurrentWeek && (
          <Link replace href={href({ week: defaultWeek(today, vacationWeek), view: "day", date: today })} className="rounded-full bg-card px-3 py-1.5 text-xs font-medium shadow-sm">
            {t(locale, "tpToday")}
          </Link>
        )}
      </div>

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

      {/* Счётчики по дням: главное, ради чего открывают экран. */}
      {board.tours.length > 0 && (
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
          {board.counters.map((c) => (
            <Link
              replace
              key={c.date}
              href={href({ view: "day", date: c.date })}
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
          {/* Ведёт в «День», где стажёры без водителя стоят в «Не закрыто» с кнопкой — как счётчики дней. */}
          {internsWithout > 0 && internsDay && !pairCardShown && (
            <Link
              replace
              href={href({ view: "day", date: internsDay })}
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

      {session.isPlatformAdmin && (
        <p className="rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">{t(locale, "sickProviderBlocked")}</p>
      )}

      {board.tours.length === 0 ? (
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
          {view === "sheet" && sheet ? (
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
              date={date}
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
