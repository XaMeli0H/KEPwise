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
import { removeCourierDays, undoCourierLeave } from "@/lib/actions/courier-plan";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { dayList, type CourierDay } from "@/lib/tourenplanung/courier";
import type { CourierDayRow } from "@/lib/tourenplanung/courier-rows";
import { dayNum, dayShort } from "@/lib/tourenplanung/format";
import { addDays } from "@/lib/tourenplanung/week";
import { CourierSheet, toursHref, useCourierLabels, type CourierTour, type LeaveNotice } from "./courier-sheet";

export interface CourierDayProps {
  /** Дни курьеров за всю календарную неделю выбранного дня. */
  days: CourierDayRow[];
  date: string;
  /** Пн–вс недели выбранного дня. */
  weekDates: string[];
  /** Рабочие дни фирмы среди `weekDates`. */
  workdays: string[];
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
  canOpenEmployees: boolean;
  /**
   * Платформенный аккаунт: больничных в списке нет — стоит баннер; заметок нет
   * вовсе (сервер их уже вычистил, `courierDayRows`); форма только для чтения.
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
  days, date, weekDates, workdays, today, holes, tours, locations, suggestions, vacationLeft, locale,
  canEdit, subscriptionReadOnly, moduleLabel, canOpenEmployees, providerBlocked, hasCouriers,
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
  const sickBanner = providerBlocked && (
    <p className="rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">{t("sickProviderBlocked")}</p>
  );

  if (!hasCouriers) {
    return (
      <div className="space-y-2">
        {sickBanner}
        {holesLink}
        <section className="rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
          <p>{t("cdNoCouriers")}</p>
          {canOpenEmployees ? (
            <Link href="/employees" className="mt-2 inline-flex text-accent">{t("employees")} ›</Link>
          ) : (
            <p className="mt-2 text-xs">{t("cdNoCouriersAsk")}</p>
          )}
        </section>
      </div>
    );
  }

  // `dayList` смотрит у записи только на то, есть ли она, — урезанной записи экрана ему достаточно.
  const lists: Record<"unassigned" | "assigned" | "absent" | "exFlex", CourierDayRow[]> = dayList(days as CourierDay[], date);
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
          // Никого нет вовсе (день до первого курьера) — «все распределены» было бы неправдой.
          <p className="mt-1 text-sm text-muted-foreground">{total === 0 ? t("cdNobodyThisDay") : t("cdAllAssigned")}</p>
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
              // Ушедший (или ещё не вышедший) подписан как на доске — «уволен»: FLEX с него могли и не снимать.
              const gone = r.state.kind === "outside";
              const what = gone
                ? t("tpGone")
                : r.shadowed && r.entry
                  ? tf("cdStillSet", { what: labels.entry(r.entry) })
                  : labels.state(r.state);
              return (
                <div key={r.employee_id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{r.name}</span>
                    {what && <small className="block truncate text-[11px] text-muted-foreground">{what}</small>}
                    {/* Что именно снимет «убрать»: у ушедшего состояние дня об этом молчит. */}
                    {gone && r.entry && r.entry.kind !== "note" && (
                      <small className="block truncate text-[11px] text-muted-foreground">{tf("cdWasSet", { what: labels.entry(r.entry) })}</small>
                    )}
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
                return (
                  <div key={r.employee_id} className="py-2 text-sm">
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{r.name}</span>
                        <small className="block text-[11px] text-muted-foreground">{labels.state(r.state)}</small>
                      </span>
                      <Link href="/scheduling" className="shrink-0 text-xs text-accent">{t("scheduling")} ›</Link>
                    </div>
                    {/* В отчёт идёт отсутствие; запись дня (или заметка к отпуску) видна и снимается здесь. */}
                    {r.entry && (r.shadowed || note) && (
                      <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span className="min-w-0">
                          {r.shadowed && <span className="block">{tf("cdWasSet", { what: labels.entry(r.entry) })}</span>}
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

/** Плашка после отпуска из формы: «Отменить» удаляет отпуск и возвращает снятое назначение с заметкой (§ 4.3). */
function LeaveNoticeBar({ notice, onClose }: { notice: LeaveNotice; onClose: () => void }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div role="status" className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs ${error ? "bg-danger/15 text-danger" : "bg-success/15 text-success"}`}>
      <span className="min-w-0">{error ?? notice.text}</span>
      <span className="flex shrink-0 items-center gap-1">
        {!error && (
          <button
            type="button"
            data-track="courier-day:leave-undo"
            disabled={pending}
            onClick={() =>
              start(async () => {
                try {
                  // Ровно то, что вернуло действие: какие отпуска удалить и какие записи дня вернуть.
                  await undoCourierLeave({ employeeId: notice.employeeId, leaveIds: notice.leaveIds, restore: notice.restore });
                  onClose();
                  router.refresh();
                } catch (e) {
                  setError(tError(errorCode(e)));
                  // Отмена могла пройти наполовину (отпуск удалён, назначение не вернулось) — показать, что в базе.
                  router.refresh();
                }
              })
            }
            className="rounded-full border border-current px-2.5 py-1 font-medium disabled:opacity-50"
          >
            {t("tpPairUndo")}
          </button>
        )}
        {/* «Закрыть», а не «Отмена»: рядом стоит «Отменить» с обратным смыслом. Пока отмена идёт, плашку
            не убрать — иначе отказ некому показать. */}
        <button type="button" data-track="courier-day:notice-close" onClick={onClose} disabled={pending} aria-label={t("dlClose")} className="flex size-7 items-center justify-center rounded-full disabled:opacity-50">✕</button>
      </span>
    </div>
  );
}
