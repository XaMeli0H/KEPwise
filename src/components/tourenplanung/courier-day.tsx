"use client";

// «День» в Tourenplanung: план дня курьеров FLEX (спек 2026-10-11-flex-courier-day-plan, § 3).
// Список на один календарный день: кто не распределён, кто где стоит, кто
// отсутствует. Столкновения не прячем — запись дня, которую перекрыл тур или
// отсутствие, видна строкой и снимается тут же. Дни считает сервер
// (`courierDays`), сюда они приходят готовыми; нажатие на строку открывает форму
// назначения (`CourierSheet`).
//
// У каждой кнопки — постоянный `data-track`: журнал активности иначе записал бы её
// текст (имя курьера и первую строку заметки), а читает его платформенный кабинет.
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { removeCourierDays } from "@/lib/actions/courier-plan";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { dayList } from "@/lib/tourenplanung/courier";
import type { CourierDayRow } from "@/lib/tourenplanung/courier-rows";
import { dayNum, dayShort } from "@/lib/tourenplanung/format";
import { addDays } from "@/lib/tourenplanung/week";
import { CourierSheet, LeaveNoticeBar, leavesHref, toursHref, useCourierLabels, type CourierTour, type LeaveNotice } from "./courier-sheet";

export interface CourierDayProps {
  /** Дни курьеров за всю календарную неделю выбранного дня. */
  days: CourierDayRow[];
  date: string;
  /** Пн–вс недели выбранного дня. */
  weekDates: string[];
  /** Рабочие дни фирмы среди `weekDates`. */
  workdays: string[];
  /** Дни недели, которых нет в колонках «Туров»: воскресенье, при пятидневке и суббота. */
  offTourDates: string[];
  today: string;
  /** Дыры по турам в этот день. */
  holes: number;
  tours: CourierTour[];
  /** Остальные локации фирмы; у головной без названия `name` пуст. */
  locations: { id: string; name: string }[];
  suggestions: string[];
  /** Остаток отпуска за текущий год; null — лимит не задан; ключа нет — не считали. */
  vacationLeft: Record<string, number | null>;
  locale: string;
  canEdit: boolean;
  subscriptionReadOnly: boolean;
  moduleLabel: string;
  /**
   * Может сам выбрать FLEX: открывает «Сотрудников» И видит в карточке блок «Закреплённые туры»
   * (право «изменять» scheduling или hr). Остальным ссылка вела бы в карточку без этого блока —
   * им подсказка «попроси того, кто ведёт кадры».
   */
  canSetFlex: boolean;
  /** Земля локации задана: без неё праздники не знаем и считаем их рабочими днями. */
  hasState: boolean;
  /** Может открыть «Локации» — там задают землю; иначе строка про землю без ссылки. */
  canOpenDepots: boolean;
  /**
   * Платформенный аккаунт: больничных в списке нет — стоит баннер; заметок нет
   * вовсе (сервер их уже вычистил, `courierDayRows`); форма только для чтения — и
   * об этом баннер говорит сразу, до первого нажатия.
   */
  providerBlocked: boolean;
  hasCouriers: boolean;
}

const dayHref = (date: string) => `/tourenplanung?view=day&date=${date}`;

const CARD = "rounded-2xl bg-card p-3 shadow-sm";
const HEAD = "text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";
const SMALL_BTN = "shrink-0 rounded-full border border-border px-2.5 py-1 text-[11px] disabled:opacity-50";
const NAV = "rounded-full bg-card px-3 py-1.5 text-xs font-medium shadow-sm";

export function CourierDayView({
  days, date, weekDates, workdays, offTourDates, today, holes, tours, locations, suggestions, vacationLeft, locale,
  canEdit, subscriptionReadOnly, moduleLabel, canSetFlex, hasState, canOpenDepots, providerBlocked, hasCouriers,
}: CourierDayProps) {
  const { t, tf, tError } = useI18n();
  const labels = useCourierLabels(locale);
  const router = useRouter();
  const [pending, start] = useTransition();
  // Чья форма открыта. Строка берётся из свежих данных: после router.refresh она уже новая.
  const [target, setTarget] = useState<string | null>(null);
  // Плашка «✓ … · Отменить» живёт здесь: лист к этому времени уже закрыт.
  const [notice, setNotice] = useState<LeaveNotice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [absentOpen, setAbsentOpen] = useState(false);
  // Без заметок править нельзя: сохранение из формы без поля заметки стёрло бы заметку дня.
  // Платформенный аккаунт в режиме поддержки право записи имеет — здесь оно не действует.
  const editable = canEdit && !providerBlocked;

  const holesLink = holes > 0 && (
    <Link replace href={toursHref(weekDates[0], date)} className="flex items-center justify-between gap-2 rounded-xl bg-danger/15 px-3 py-2 text-sm font-medium text-danger">
      {tf("cdHolesLink", { n: holes })} ›
    </Link>
  );

  // Баннер стоит и над пустым экраном: счётчики дней над ним у этого аккаунта тоже без больничных.
  // Вторая строка — почему дни здесь не назначить и что сделать: раньше это говорил только лист,
  // после нажатия на курьера («Назначить» на строке нет, а причины на экране не было).
  const sickBanner = providerBlocked && (
    <div className="space-y-1 rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">
      <p>{t("sickProviderBlocked")}</p>
      <p>{t("cdProviderReadOnly")}</p>
    </div>
  );
  // Без земли праздник в списке не подписан «нерабочий день» — говорим почему (как месячный лист).
  const noStateLine = !hasState && (
    <p className="rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">
      {canOpenDepots ? <Link href="/settings/depots" className="text-accent">{t("cmNoState")} ›</Link> : t("cmNoState")}
    </p>
  );

  if (!hasCouriers) {
    return (
      <div className="space-y-2">
        {sickBanner}
        {holesLink}
        <section className="rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
          <p>{t("cdNoCouriers")}</p>
          {canSetFlex ? (
            <Link href="/employees" className="mt-2 inline-flex text-accent">{t("employees")} ›</Link>
          ) : (
            <p className="mt-2 text-xs">{t("cdNoCouriersAsk")}</p>
          )}
        </section>
      </div>
    );
  }

  // Кто в каком списке и что с его строкой можно сделать — общее правило с месячным листом (`courierBucket`).
  const lists = dayList(days, date);
  const total = lists.unassigned.length + lists.assigned.length + lists.absent.length + lists.exFlex.length;
  const opened = target ? ([...lists.unassigned, ...lists.assigned].find((r) => r.employee_id === target) ?? null) : null;
  /** Первая строка заметки; платформенному аккаунту — ничего, даже если текст дошёл. */
  const noteOf = (r: CourierDayRow) => (providerBlocked ? "" : r.note.trim().split("\n")[0]);

  // «Убрать» прямо из списка: запись, которую перекрыл тур или отсутствие, и запись того, с кого сняли FLEX.
  const remove = (r: CourierDayRow) => {
    setError(null);
    start(async () => {
      try {
        await removeCourierDays({ employeeId: r.employee_id, dates: [r.date] });
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };
  const removeBtn = (r: CourierDayRow) =>
    editable && (
      <button type="button" data-track="courier-day:remove" disabled={pending} onClick={() => remove(r)} className={SMALL_BTN}>{t("tpRemove")}</button>
    );

  const prev = addDays(date, -1);
  const next = addDays(date, 1);

  return (
    <div className="space-y-2">
      {notice && <LeaveNoticeBar notice={notice} onClose={() => setNotice(null)} />}
      {sickBanner}
      {noStateLine}
      {holesLink}

      {/* Шапка дня: стрелки ведут на вчера и завтра по календарю, включая выходные (§ 3.5). */}
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 text-sm font-semibold">
          {dayShort(date, locale)} {dayNum(date, locale)}
          {!workdays.includes(date) && (
            <>
              <span className="font-normal text-muted-foreground"> · </span>
              <span className="font-normal text-muted-foreground">{t("cdNonWorkday")}</span>
            </>
          )}
        </p>
        <span className="flex shrink-0 gap-1.5">
          <Link replace href={dayHref(prev)} className={NAV}>‹ {dayShort(prev, locale)}</Link>
          <Link replace href={dayHref(next)} className={NAV}>{dayShort(next, locale)} ›</Link>
        </span>
      </div>

      {error && <p role="alert" className="rounded-xl bg-danger/15 px-3 py-2 text-xs text-danger">{error}</p>}

      <section className={CARD}>
        <p className={HEAD}>{t("cdUnassigned")} · {lists.unassigned.length}</p>
        {lists.unassigned.length === 0 ? (
          // Никого нет вовсе (день до первого курьера) — «все распределены» было бы неправдой. Как и
          // в день, когда все в отпуске или остались одни бывшие FLEX: распределённых нет — фразы нет,
          // блоки ниже говорят сами.
          total === 0 ? (
            <p className="mt-1 text-sm text-muted-foreground">{t("cdNobodyThisDay")}</p>
          ) : lists.assigned.length > 0 ? (
            <p className="mt-1 text-sm text-muted-foreground">{t("cdAllAssigned")}</p>
          ) : null
        ) : (
          <div className="mt-1 divide-y divide-border">
            {lists.unassigned.map((r) => {
              const note = noteOf(r);
              return (
                <button key={r.employee_id} type="button" data-track="courier-day:assign" onClick={() => setTarget(r.employee_id)} className="flex w-full items-center justify-between gap-2 py-2 text-left text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{r.name}</span>
                    {note && <small className="block truncate text-[11px] text-muted-foreground">{note}</small>}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    {note && <span className="text-muted-foreground">✎</span>}
                    {/* Без права «изменять» кнопка не обещает назначения: форма откроется только для чтения. */}
                    {editable ? (
                      <span className="rounded-full bg-accent px-3 py-1 text-[11px] font-medium text-accent-foreground">{t("cdAssignBtn")}</span>
                    ) : (
                      <span aria-hidden="true" className="text-muted-foreground">›</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {lists.assigned.length > 0 && (
        <section className={CARD}>
          <p className={HEAD}>{t("cdAssigned")} · {lists.assigned.length}</p>
          <div className="mt-1 divide-y divide-border">
            {lists.assigned.map((r) => {
              const note = noteOf(r);
              const fromTours = r.state.kind === "drives" || r.state.kind === "rides_with";
              return (
                <div key={r.employee_id} className="py-2">
                  <button type="button" data-track="courier-day:open" onClick={() => setTarget(r.employee_id)} className="flex w-full items-start justify-between gap-2 text-left text-sm">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{r.name}</span>
                      {note && <small className="block truncate text-[11px] text-muted-foreground">{note}</small>}
                    </span>
                    <span className="max-w-[60%] shrink-0 text-right text-[13px]">
                      <span aria-hidden="true" className="text-muted-foreground">→ </span>
                      <span>{labels.state(r.state)}</span>
                      {note && <span className="ml-1 text-muted-foreground">✎</span>}
                      {fromTours && <small className="block text-[11px] text-muted-foreground">{t("cdFromTours")}</small>}
                    </span>
                  </button>
                  {/* В отчёт идёт тур, а запись дня всё ещё стоит — показываем и даём снять (§ 3.2). */}
                  {r.shadowed && r.entry && (
                    <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-warning">
                      <span className="min-w-0">⚠ {tf("cdStillSet", { what: labels.entry(r.entry) })}</span>
                      {removeBtn(r)}
                    </div>
                  )}
                  {r.state.kind === "tour_help" && r.state.no_driver && (
                    <p className="mt-1 text-[11px] text-warning">⚠ {tf("cdTourNoDriver", { n: r.state.tour_number })}</p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* С человека сняли FLEX или он в этот день в фирме уже (ещё) не работает, а запись дня осталась:
          иначе её нечем снять, и она уедет в отчёт (§ 3.1). */}
      {lists.exFlex.length > 0 && (
        <section className={CARD}>
          <p className={HEAD}>{t("cdExFlex")} · {lists.exFlex.length}</p>
          <div className="mt-1 divide-y divide-border">
            {lists.exFlex.map((r) => {
              const note = noteOf(r);
              return (
                <div key={r.employee_id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{r.name}</span>
                    {/* Ушедший подписан как на доске — «уволен» (FLEX с него могли и не снимать) — и тем,
                        что снимет «убрать»; у бывшего FLEX — само назначение (`labels.standing`). */}
                    {labels.standing(r).map((line) => (
                      <small key={line} className="block truncate text-[11px] text-muted-foreground">{line}</small>
                    ))}
                    {note && <small className="block truncate text-[11px] text-muted-foreground">{note}</small>}
                  </span>
                  {removeBtn(r)}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Свёрнуто: имён нет в разметке, пока строку не раскрыли. */}
      {lists.absent.length > 0 && (
        <section className={CARD}>
          <button type="button" data-track="courier-day:absent-toggle" aria-expanded={absentOpen} onClick={() => setAbsentOpen((v) => !v)} className={`flex w-full items-center justify-between gap-2 text-left ${HEAD}`}>
            <span>{t("cdAbsent")} · {lists.absent.length}</span>
            <span aria-hidden="true">{absentOpen ? "⌃" : "⌄"}</span>
          </button>
          {absentOpen && (
            <div className="mt-1 divide-y divide-border">
              {lists.absent.map((r) => {
                const note = noteOf(r);
                // Причина со сроком и, если запись перекрыта отсутствием, «Был назначен: …».
                const [reason, wasSet] = labels.standing(r);
                return (
                  <div key={r.employee_id} className="py-2 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{r.name}</span>
                        <small className="block text-[11px] text-muted-foreground">{reason}</small>
                      </span>
                      {/* Сразу на этого человека: отпуск убирают в «Отпусках», а запись дня при этом оживает. */}
                      <Link href={leavesHref(r.employee_id)} className="shrink-0 text-xs text-accent">{t("scheduling")} ›</Link>
                    </div>
                    {/* В отчёт идёт отсутствие; запись дня (или заметка к отпуску) видна и снимается здесь. */}
                    {r.entry && (r.shadowed || note) && (
                      <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span className="min-w-0">
                          {wasSet && <span className="block">{wasSet}</span>}
                          {note && <span className="block truncate">{note}</span>}
                        </span>
                        {removeBtn(r)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {opened && (
        <CourierSheet
          row={opened}
          week={days.filter((d) => d.employee_id === opened.employee_id)}
          weekDates={weekDates}
          offTourDates={offTourDates}
          today={today}
          tours={tours}
          locations={locations}
          suggestions={suggestions}
          vacationLeft={vacationLeft[opened.employee_id]}
          locale={locale}
          canEdit={editable}
          subscriptionReadOnly={subscriptionReadOnly}
          moduleLabel={moduleLabel}
          providerBlocked={providerBlocked}
          onClose={() => setTarget(null)}
          onNotice={setNotice}
        />
      )}
    </div>
  );
}
