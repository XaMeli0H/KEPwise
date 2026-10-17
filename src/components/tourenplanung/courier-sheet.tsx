"use client";

// Форма дня курьера FLEX — нижний лист «Дня» и месячного листа (спек 2026-10-11-flex-courier-day-plan, § 4).
// Одна форма на все назначения: помогает на туре, своё депо, другое место,
// свободный день (Urlaub / unbezahlt / Frei) и заметка. Устроена как лист замены
// на доске (`PlanSheet`): портал в body, фон не прокручивается, ошибка действия
// видна в самом листе. Здесь только показ и вызов server action — что можно, а
// что нет, второй раз проверяет действие.
import Link from "next/link";
import { zoneText } from "@/lib/tourenplanung/format";
import { useEffect, useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { removeCourierDays, setCourierDays, setCourierLeave, undoCourierLeave, type CourierRestore } from "@/lib/actions/courier-plan";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { intlLocale } from "@/lib/i18n/datetime";
import type { Absence } from "@/lib/tourenplanung/board";
import { consecutiveRuns, type CourierState } from "@/lib/tourenplanung/courier";
import type { CourierDayRow, CourierEntryLite } from "@/lib/tourenplanung/courier-rows";
import { courierStateWords } from "@/lib/tourenplanung/courier-words";
import { capFirst, dayNum, dayShort } from "@/lib/tourenplanung/format";
import { mondayOf } from "@/lib/tourenplanung/week";

export interface CourierTour {
  id: string;
  tour_number: string;
  zone: string | null;
  /** Кто ведёт тур в день: дата → имена; пусто — в этот день на туре никого. */
  driversByDate: Record<string, string[]>;
}

/** Плашка после отпуска из формы: что поставили и что вернёт «Отменить». */
export interface LeaveNotice {
  text: string;
  employeeId: string;
  leaveIds: string[];
  restore: CourierRestore[];
}

type Choice = "tour_help" | "own_depot" | "other_place" | "free";
type FreeKind = "vacation" | "unpaid" | "frei";

/** «Отпуска» с фильтром на человека: отпуск и больничный убирают там, и искать его в общем списке незачем. */
export const leavesHref = (employeeId: string) => `/scheduling?emp=${encodeURIComponent(employeeId)}`;

/** «Туры» той же недели с подсвеченной колонкой дня. */
export const toursHref = (monday: string, date: string) => `/tourenplanung?week=${monday}&view=tours&date=${date}`;

/** Подписи состояний курьера — одни и те же в списке дня и в форме. */
export function useCourierLabels(locale: string) {
  const { t, tf } = useI18n();
  /** Отсутствие со сроком: причина — из общих слов, «· до 15.10» дописывает экран дня. */
  const absence = (a: Absence) => {
    const reason = courierStateWords({ kind: "absent", absence: a }, t, tf);
    const until = a.ends_on ? tf("tpAbsUntil", { date: dayNum(a.ends_on, locale) }) : t("tpAbsOpen");
    return `${reason} · ${until}`;
  };
  // Слова состояния — одни с месячным листом (`courierStateWords`); здесь только срок отсутствия поверх.
  const state = (s: CourierState): string => (s.kind === "absent" ? absence(s.absence) : courierStateWords(s, t, tf));
  /** Что записано в дне — для «ещё стоит» и «был назначен», когда в отчёт идёт не запись. */
  const entry = (e: CourierEntryLite): string => {
    switch (e.kind) {
      case "tour_help": return tf("cdHelps", { n: e.label });
      case "own_depot": return t("cdOwnDepot");
      case "other_place": return e.label;
      case "frei": return t("cdFrei");
      case "note": return t("cdNote");
    }
  };
  /**
   * Что стоит у дня, где форма не открывается (отсутствует, ушёл, больше не FLEX), — строки
   * под именем, без заметки. Одни и те же в блоках «Дня» и в листе «убрать» месячного листа:
   *   • ушёл или ещё не вышел — «уволен» (как на доске) и, если запись была назначением,
   *     «Был назначен: …»: состояние такого дня о записи молчит;
   *   • отсутствует — причина со сроком и «Был назначен: …», если запись перекрыта;
   *   • больше не FLEX — «Ещё стоит: …», если запись перекрыта туром, иначе само назначение.
   */
  const standing = (r: CourierDayRow): string[] => {
    const placed = r.entry && r.entry.kind !== "note" ? r.entry : null;
    if (r.state.kind === "outside") return [t("tpGone"), ...(placed ? [tf("cdWasSet", { what: entry(placed) })] : [])];
    if (r.state.kind === "absent") return [state(r.state), ...(r.shadowed && r.entry ? [tf("cdWasSet", { what: entry(r.entry) })] : [])];
    return [r.shadowed && r.entry ? tf("cdStillSet", { what: entry(r.entry) }) : state(r.state)].filter(Boolean);
  };
  return { absence, state, entry, standing };
}

/**
 * Нижний лист: портал в body, глухой фон, заголовок с крестиком, место для ошибки действия.
 * Пока действие идёт, лист не закрывается ни фоном, ни крестиком: иначе отказ пришёл бы в
 * уже снятый компонент, и человек не узнал бы, что не сохранилось.
 */
function SheetShell({ title, pending, error, onClose, children }: {
  title: string; pending: boolean; error: string | null; onClose: () => void; children: React.ReactNode;
}) {
  const { t } = useI18n();
  // Пока панель открыта, фон не прокручивается: два скролла на одном экране путали.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  const close = () => {
    if (!pending) onClose();
  };
  // Портал в body: оболочка анимирует вкладки transform'ом и создаёт свой
  // stacking context, из-за чего панель уходила под плавающую кнопку ассистента.
  return createPortal(
    <div className="fixed inset-0 z-[70] flex h-[100dvh] items-end justify-center bg-black/60" onClick={close} role="dialog" aria-modal="true" aria-label={title}>
      {/* Не bg-card: в стеклянном стиле карточки полупрозрачные, а панель поверх списка должна быть глухой. */}
      <div
        className="max-h-[85dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl border border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(0,0,0,.6)]"
        style={{ background: "var(--card)" }}
        onClick={(ev) => ev.stopPropagation()}
      >
        <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-border" />
        <div className="flex items-start justify-between gap-2">
          <p className="text-base font-semibold">{title}</p>
          <button type="button" data-track="courier-form:close" onClick={close} disabled={pending} aria-label={t("cancel")} className="-mr-1 -mt-1 flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted disabled:opacity-50">✕</button>
        </div>
        {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
        {children}
      </div>
    </div>,
    document.body,
  );
}

/**
 * Почему править нельзя. Платформенному аккаунту причина своя: право модуля тут ни при чём,
 * заметок он не видит. Подписка закрыла запись — говорим это и здесь, теми же словами, что
 * баннер оболочки: лист без единой строки (курьер без записи) выглядел сломанным, а про право
 * модуля при подписке было бы неправдой.
 */
function ReadOnlyReason({ providerBlocked, subscriptionReadOnly, moduleLabel }: { providerBlocked: boolean; subscriptionReadOnly: boolean; moduleLabel: string }) {
  const { t, tf } = useI18n();
  if (providerBlocked) return <p className="mt-3 text-xs text-muted-foreground">{t("cdProviderReadOnly")}</p>;
  if (subscriptionReadOnly) return <p className="mt-3 text-xs text-muted-foreground">{t("billingReadOnlyBanner")}</p>;
  return <p className="mt-3 text-xs text-muted-foreground">{tf("cdReadOnly", { module: moduleLabel })}</p>;
}

/** «открыть день ›» — из месячного листа это единственный путь в план дня. */
function DayLink({ href }: { href: string | undefined }) {
  const { t } = useI18n();
  if (!href) return null;
  return (
    <p className="mt-3">
      <Link href={href} className="text-xs text-muted-foreground underline-offset-2 hover:underline">{t("cmOpenDay")}</Link>
    </p>
  );
}

/**
 * Пункт выбора «один из»: кнопка с ролью radio, как чипы дней — без скрытых input.
 * `track` — постоянное имя события в журнале активности (вместо текста кнопки).
 */
function Radio({ checked, disabled = false, onPick, compact = false, track, children }: {
  checked: boolean; disabled?: boolean; onPick: () => void; compact?: boolean; track: string; children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      data-track={`courier-form:${track}`}
      aria-checked={checked}
      disabled={disabled}
      onClick={onPick}
      className={`flex min-h-10 items-center gap-2 rounded-xl border px-3 text-left text-sm disabled:opacity-50 ${compact ? "flex-1 justify-center" : "w-full"} ${
        checked ? "border-accent bg-accent/20 font-semibold" : "border-border bg-background"
      }`}
    >
      {!compact && <span aria-hidden="true" className={`size-3.5 shrink-0 rounded-full border ${checked ? "border-accent bg-accent" : "border-muted-foreground"}`} />}
      {children}
    </button>
  );
}

const FIELD = "min-h-10 w-full rounded-xl border border-border bg-background px-3 text-sm";

export function CourierSheet({
  row, week, weekDates, offTourDates, today, tours, locations, suggestions, vacationLeft, locale, canEdit, subscriptionReadOnly, moduleLabel, providerBlocked, dayHref, onClose, onNotice,
}: {
  /** День, с которого открыли форму. */
  row: CourierDayRow;
  /** Дни этого курьера (не меньше, чем `weekDates`) — по ним закрываются чипы. */
  week: CourierDayRow[];
  /** Дни, которые можно выбрать: календарная неделя дня; в месячном листе — только дни показанного месяца. */
  weekDates: string[];
  /**
   * Дни, которых нет в колонках вкладки «Туры»: воскресенье всегда, суббота — при пятидневке.
   * Водителя на тур в такой день поставить негде, поэтому «Помогает на туре» там закрыт — и
   * подсказка «поставь его в „Турах“» вела бы в тупик.
   */
  offTourDates: string[];
  today: string;
  tours: CourierTour[];
  locations: { id: string; name: string }[];
  suggestions: string[];
  /** Остаток отпуска за текущий год; null — лимит не задан; undefined — не считали. */
  vacationLeft: number | null | undefined;
  locale: string;
  canEdit: boolean;
  subscriptionReadOnly: boolean;
  moduleLabel: string;
  /** Платформенный аккаунт: ни текста заметки, ни её поля; форма у него только для чтения. */
  providerBlocked: boolean;
  /** Адрес «Дня» этой даты: задан — в листе есть ссылка «открыть день ›» (месячный лист). */
  dayHref?: string;
  onClose: () => void;
  onNotice: (n: LeaveNotice) => void;
}) {
  const { t, tf, tError } = useI18n();
  const labels = useCourierLabels(locale);
  const router = useRouter();
  const listId = useId();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([row.date]);

  // Форма открывается с тем, что стоит в этом дне: правка поверх, а не с нуля.
  const e = row.entry;
  const knownTour = e?.kind === "tour_help" && tours.some((x) => x.id === e.tour_id);
  const knownPlace = e?.kind === "other_place" && locations.some((l) => l.id === e.place_org_id);
  // Тур записи убрали в архив (или его больше нет): среди предлагаемых его не найти. Пункт
  // «Помогает на туре» тогда не выбираем — с пустым списком и закрытой «Сохранить» он был
  // тупиком без объяснения; вместо этого строка с номером тура из снимка записи.
  const archivedTour = e?.kind === "tour_help" && !knownTour ? e.label : null;
  const [choice, setChoice] = useState<Choice | null>(
    !e || e.kind === "note" || archivedTour !== null ? null : e.kind === "frei" ? "free" : e.kind,
  );
  const [tourId, setTourId] = useState(knownTour ? (e?.tour_id ?? "") : "");
  const [placeOrgId, setPlaceOrgId] = useState(knownPlace ? (e?.place_org_id ?? "") : "");
  const [placeLabel, setPlaceLabel] = useState(e?.kind === "other_place" && !knownPlace ? e.label : "");
  // Вид свободного дня выбирают явно: Urlaub пишет в «Отпуска», по умолчанию его ставить нельзя.
  const [free, setFree] = useState<FreeKind | null>(e?.kind === "frei" ? "frei" : null);
  const [note, setNote] = useState(providerBlocked ? "" : row.note);

  const stateOn = new Map(week.map((d) => [d.date, d]));
  const kindOn = (d: string) => stateOn.get(d)?.state.kind ?? "outside";
  // «Ведёт тур» и «едет с» ставятся в «Турах»: у такого дня здесь только заметка,
  // и форма, открытая с него, другие дни не назначает.
  const onTour = (d: string) => kindOn(d) === "drives" || kindOn(d) === "rides_with";
  const noteOnly = onTour(row.date);
  // День, где курьер отсутствует, не работает в фирме или уже на туре, для назначения закрыт (§ 4.1).
  const dayClosed = (d: string) => d !== row.date && (noteOnly || onTour(d) || kindOn(d) === "absent" || kindOn(d) === "outside");
  const toggleDay = (d: string) =>
    setPicked((prev) => {
      // Последний день не снимаем: пустой выбор — не «ничего», а тупик без кнопок.
      if (prev.includes(d)) return prev.length === 1 ? prev : prev.filter((x) => x !== d);
      return [...prev, d];
    });
  const dates = weekDates.filter((d) => picked.includes(d));

  // Тур, на котором хоть в один из выбранных дней никто не едет, для «помогает» закрыт (§ 4.2).
  const driverless = (x: CourierTour) => dates.some((d) => !x.driversByDate[d]?.length);
  const tour = tours.find((x) => x.id === tourId) ?? null;
  // Urlaub и unbezahlt — только сегодня и вперёд (решение П3): прошедший день ставят в «Отпусках».
  const hasPast = dates.some((d) => d < today);
  const hasEntry = dates.some((d) => stateOn.get(d)?.entry);

  const balance = (() => {
    if (hasPast) return null;
    // Число — за текущий год; для дня другого года оно было бы не про тот отпуск.
    if (dates.some((d) => d.slice(0, 4) !== today.slice(0, 4))) return t("cdVacationNextYear");
    if (vacationLeft === undefined) return null;
    if (vacationLeft === null) return t("cdVacationNoLimit");
    // Ноль и минус — один текст: отрицательное число счётом дней не печатаем.
    if (vacationLeft <= 0) return t("cdVacationZero");
    return tf("cdVacationLeft", { n: new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 2 }).format(vacationLeft) });
  })();

  // Что сохранение заменит в ДРУГИХ выбранных днях: назначение и заметку. О дне, с которого форму
  // открыли, человек знает сам — он на него смотрит. Отпуск назначений не трогает (решение
  // владельца 11.10), заметка без назначения — тоже (решение 44): строк тогда нет.
  const replacesAssignment = !noteOnly && choice !== null && !(choice === "free" && free !== "frei");
  const replaced = replacesAssignment
    ? dates.flatMap((d) => {
        const entry = d === row.date ? null : (stateOn.get(d)?.entry ?? null);
        return entry ? [{ date: d, what: labels.entry(entry) }] : [];
      })
    : [];
  // «Помогает на туре» в день, которого нет во вкладке «Туры»: тур там никто не ведёт и поставить некому.
  const offTourPicked = dates.some((d) => offTourDates.includes(d));

  const text = note.trim();
  // Тур записи в архиве, пункт не выбран: «Сохранить» правит одну заметку, назначение остаётся
  // как стояло (решение 44) — поэтому и стереть заметку можно тут же, не снимая запись.
  const noteCleared = archivedTour !== null && row.note.trim() !== "";
  const canSave =
    noteOnly || choice === null
      ? text !== "" || noteCleared
      : choice === "tour_help"
        ? tour !== null && !driverless(tour)
        : choice === "free"
          ? free !== null && (free === "frei" || !hasPast)
          : true;

  const run = (fn: () => Promise<unknown>) => {
    setError(null);
    start(async () => {
      try {
        await fn();
        onClose();
        router.refresh();
      } catch (err) {
        setError(tError(errorCode(err)));
      }
    });
  };

  const save = () => {
    const base = { employeeId: row.employee_id, dates };
    if (noteOnly || choice === null) return run(() => setCourierDays({ ...base, kind: "note", note: text }));
    if (choice === "tour_help") return run(() => setCourierDays({ ...base, kind: "tour_help", tourId, note: text }));
    if (choice === "own_depot") return run(() => setCourierDays({ ...base, kind: "own_depot", note: text }));
    if (choice === "other_place") {
      if (placeOrgId) return run(() => setCourierDays({ ...base, kind: "other_place", placeOrgId, note: text }));
      const label = placeLabel.trim();
      // Сразу, без похода на сервер: действие ответило бы тем же кодом.
      if (!label) return setError(t("errPlaceEmpty"));
      return run(() => setCourierDays({ ...base, kind: "other_place", placeLabel: label, note: text }));
    }
    if (free === "frei") return run(() => setCourierDays({ ...base, kind: "frei", note: text }));
    if (free === null) return;
    const leaveType = free;
    return run(async () => {
      const done = await setCourierLeave({ ...base, leaveType, note: text });
      const days = consecutiveRuns(dates)
        .map((r) => (r.length === 1 ? dayNum(r[0], locale) : `${dayNum(r[0], locale)}–${dayNum(r[r.length - 1], locale)}`))
        .join(", ");
      onNotice({
        text: tf("cdLeaveDone", { name: row.name, type: t(leaveType === "vacation" ? "tpAbsVacation" : "tpAbsUnpaid"), days }),
        employeeId: row.employee_id,
        leaveIds: done.leaveIds,
        restore: done.restore,
      });
    });
  };

  const title = `${row.name} · ${dayShort(row.date, locale)} ${dayNum(row.date, locale)}`;
  const stateText = labels.state(row.state);
  const shownNote = providerBlocked ? "" : row.note;

  return (
    <SheetShell title={title} pending={pending} error={error} onClose={onClose}>
        {!canEdit ? (
          <>
            {/* Только чтение: что стоит в дне и заметка — без выбора и кнопок. */}
            {stateText && <p className="mt-2 text-sm">{stateText}</p>}
            {shownNote && <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">{shownNote}</p>}
            <ReadOnlyReason providerBlocked={providerBlocked} subscriptionReadOnly={subscriptionReadOnly} moduleLabel={moduleLabel} />
          </>
        ) : (
          <>
            {/* Дни календарной недели: можно несколько, закрытые не нажимаются. */}
            <div className="mt-3 flex gap-1" role="group" aria-label={t("tpDaysHint")}>
              {weekDates.map((d) => {
                const on = picked.includes(d);
                // В дне уже что-то стоит (назначение или заметка): сохранение на несколько дней это заменит.
                const taken = Boolean(stateOn.get(d)?.entry);
                return (
                  <button
                    key={d}
                    type="button"
                    data-track="courier-form:day"
                    aria-pressed={on}
                    disabled={dayClosed(d)}
                    onClick={() => toggleDay(d)}
                    className={`relative min-h-9 flex-1 rounded-lg border text-xs disabled:opacity-40 ${on ? "border-accent bg-accent/20 font-semibold" : "border-border bg-background text-muted-foreground"}`}
                  >
                    {dayShort(d, locale)}
                    <small className="block text-[10px] font-normal">{dayNum(d, locale)}</small>
                    {taken && (
                      <>
                        <span data-entry-dot aria-hidden="true" className="absolute right-1 top-1 size-1.5 rounded-full bg-accent" />
                        <span className="sr-only">, {t("cdChipHasEntry")}</span>
                      </>
                    )}
                  </button>
                );
              })}
            </div>

            {noteOnly ? (
              <div className="mt-3 rounded-xl bg-muted/50 px-3 py-2 text-sm">
                <p>
                  {stateText} <span className="text-[11px] text-muted-foreground">· {t("cdFromTours")}</span>
                </p>
                {/* Неделя — по самому дню: в месячном листе `weekDates` начинается не обязательно с понедельника. */}
                <Link href={toursHref(mondayOf(row.date), row.date)} className="mt-1 inline-flex text-xs text-accent">{t("cdOpenInTours")} ›</Link>
              </div>
            ) : (
              <>
                <p className="mt-1 text-[11px] text-muted-foreground">{t("tpDaysHint")}</p>
                {archivedTour !== null && (
                  <p className="mt-2 text-xs text-warning">{tf("cdTourArchived", { n: archivedTour })} {t("cdTourArchivedNote")}</p>
                )}
                <div className="mt-3 space-y-1.5" role="radiogroup" aria-label={t("cdAssignBtn")}>
                  {tours.length > 0 ? (
                    <Radio track="kind-help" checked={choice === "tour_help"} onPick={() => setChoice("tour_help")}>{t("cdKindHelp")}</Radio>
                  ) : (
                    <p className="px-1 text-[11px] text-muted-foreground">{t("cdNoToursHint")}</p>
                  )}
                  {choice === "tour_help" && tours.length > 0 && (
                    <div className="pl-5">
                      {/* В день вне «Туров» ни один тур выбрать нельзя — говорим, как записать такой день.
                          Тур без водителя в обычный день объясняет сама строка списка («— нет водителя»). */}
                      {offTourPicked && <p className="mb-1 text-[11px] text-muted-foreground">{t("cdTourOffDay")}</p>}
                      <select value={tourId} onChange={(ev) => setTourId(ev.target.value)} aria-label={t("tpPickTour")} className={FIELD}>
                        <option value="">{t("tpPickTour")}</option>
                        {tours.map((x) => {
                          // Рядом с туром — кто его ведёт в выбранные дни; у закрытого — причина словами.
                          const who = [...new Set(dates.flatMap((d) => x.driversByDate[d] ?? []))];
                          const closed = driverless(x);
                          return (
                            <option key={x.id} value={x.id} disabled={closed}>
                              {x.tour_number}{x.zone ? ` · ${zoneText(x.zone)}` : ""}{closed ? ` — ${t("cdTourNoDriverMark")}` : who.length ? ` — ${who.join(", ")}` : ""}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  )}

                  <Radio track="kind-own-depot" checked={choice === "own_depot"} onPick={() => setChoice("own_depot")}>{t("cdOwnDepot")}</Radio>

                  <Radio track="kind-other-place" checked={choice === "other_place"} onPick={() => setChoice("other_place")}>{t("cdOtherPlace")}</Radio>
                  {choice === "other_place" && (
                    <div className="space-y-1.5 pl-5">
                      {/* Локация фирмы из списка ИЛИ своё название; у фирмы с одной локацией списка нет. */}
                      {locations.length > 0 && (
                        <select value={placeOrgId} onChange={(ev) => setPlaceOrgId(ev.target.value)} aria-label={t("cdOtherPlace")} className={FIELD}>
                          <option value="">{t("cdPlaceName")}</option>
                          {locations.map((l) => (
                            // Головная локация без своего названия — «основная», как в переключателе депо.
                            <option key={l.id} value={l.id}>{l.name || t("depotHead")}</option>
                          ))}
                        </select>
                      )}
                      {!placeOrgId && (
                        <>
                          <input
                            type="text"
                            value={placeLabel}
                            onChange={(ev) => setPlaceLabel(ev.target.value)}
                            list={listId}
                            maxLength={60}
                            placeholder={t("cdPlaceName")}
                            aria-label={t("cdPlaceName")}
                            className={FIELD}
                          />
                          <datalist id={listId}>
                            {suggestions.map((s) => (
                              <option key={s} value={s} />
                            ))}
                          </datalist>
                          {/* Вписанное название — тот же свободный текст, что заметка, и уходит дальше неё: в сам лист. */}
                          <p className="text-[11px] text-muted-foreground">{t("cdPlaceHint")}</p>
                        </>
                      )}
                    </div>
                  )}

                  <Radio track="kind-free" checked={choice === "free"} onPick={() => setChoice("free")}>{t("cdFreeDay")}</Radio>
                  {choice === "free" && (
                    <div className="pl-5">
                      {/* Ключи причин общие и строчные («отпуск» посреди строки) — подпись пункта начинается с заглавной. */}
                      <div className="flex gap-1.5" role="radiogroup" aria-label={t("cdFreeDay")}>
                        <Radio track="free-vacation" compact checked={free === "vacation"} disabled={hasPast} onPick={() => setFree("vacation")}>{capFirst(t("tpAbsVacation"), locale)}</Radio>
                        <Radio track="free-unpaid" compact checked={free === "unpaid"} disabled={hasPast} onPick={() => setFree("unpaid")}>{capFirst(t("tpAbsUnpaid"), locale)}</Radio>
                        <Radio track="free-frei" compact checked={free === "frei"} onPick={() => setFree("frei")}>{capFirst(t("cdFrei"), locale)}</Radio>
                      </div>
                      {hasPast && (
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {t("cdLeavePast")}{" "}
                          <Link href={leavesHref(row.employee_id)} className="text-accent">{t("scheduling")} ›</Link>
                        </p>
                      )}
                      {balance && <p className="mt-1 text-[11px] text-muted-foreground">{balance}</p>}
                    </div>
                  )}
                </div>
              </>
            )}

            {!providerBlocked && (
              <div className="mt-3">
                <textarea
                  value={note}
                  onChange={(ev) => setNote(ev.target.value)}
                  maxLength={500}
                  rows={2}
                  placeholder={t("cdNote")}
                  aria-label={t("cdNote")}
                  className={`${FIELD} py-2`}
                />
                <p className="mt-1 text-[11px] text-muted-foreground">{t("cdNoteHint")}</p>
              </div>
            )}

            {/* По строке на каждый другой день, где сохранение заменит то, что стоит. */}
            {replaced.length > 0 && (
              <ul data-testid="cd-replaces" className="mt-3 space-y-0.5 text-[11px] text-warning">
                {replaced.map((r) => (
                  <li key={r.date}>{tf("cdReplacesDay", { day: `${dayShort(r.date, locale)} ${dayNum(r.date, locale)}`, what: r.what })}</li>
                ))}
              </ul>
            )}

            <div className="mt-3 flex items-center justify-between gap-2">
              <button type="button" data-track="courier-form:save" disabled={pending || !canSave} onClick={save} className="min-h-10 rounded-full bg-accent px-5 text-sm font-medium text-accent-foreground disabled:opacity-50">
                {t("save")}
              </button>
              {/* «Убрать» снимает назначение и заметку выбранных дней; нечего снимать — кнопки нет. */}
              {hasEntry && (
                <button
                  type="button"
                  data-track="courier-form:remove"
                  disabled={pending}
                  onClick={() => run(() => removeCourierDays({ employeeId: row.employee_id, dates }))}
                  className="min-h-10 rounded-full border border-danger/40 px-4 text-sm text-danger disabled:opacity-50"
                >
                  {t("tpRemove")}
                </button>
              )}
            </div>
          </>
        )}
        <DayLink href={dayHref} />
    </SheetShell>
  );
}

/**
 * Лист дня, у которого формы нет (курьер отсутствует, ушёл или больше не FLEX), а запись
 * осталась, — для клетки месячного листа. То же, что строка такого дня в «Дне»: что стоит
 * (`standing`), заметка и «убрать». Без права — те же строки и причина вместо кнопки.
 */
export function CourierRemoveSheet({
  row, locale, canEdit, subscriptionReadOnly, moduleLabel, providerBlocked, dayHref, onClose,
}: {
  row: CourierDayRow;
  locale: string;
  canEdit: boolean;
  subscriptionReadOnly: boolean;
  moduleLabel: string;
  providerBlocked: boolean;
  dayHref?: string;
  onClose: () => void;
}) {
  const { t, tError } = useI18n();
  const labels = useCourierLabels(locale);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const note = providerBlocked ? "" : row.note.trim();
  const remove = () => {
    setError(null);
    start(async () => {
      try {
        await removeCourierDays({ employeeId: row.employee_id, dates: [row.date] });
        onClose();
        router.refresh();
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };
  return (
    <SheetShell title={`${row.name} · ${dayShort(row.date, locale)} ${dayNum(row.date, locale)}`} pending={pending} error={error} onClose={onClose}>
      <div className="mt-2 space-y-1 text-sm">
        {labels.standing(row).map((line) => (
          <p key={line}>{line}</p>
        ))}
        {note && <p className="whitespace-pre-line text-muted-foreground">{note}</p>}
      </div>
      {/* Отпуск и больничный убирают в «Отпусках», здесь — только запись дня. */}
      {row.state.kind === "absent" && <Link href={leavesHref(row.employee_id)} className="mt-2 inline-flex text-xs text-accent">{t("scheduling")} ›</Link>}
      {canEdit ? (
        <div className="mt-3">
          <button
            type="button"
            data-track="courier-form:remove"
            disabled={pending}
            onClick={remove}
            className="min-h-10 rounded-full border border-danger/40 px-4 text-sm text-danger disabled:opacity-50"
          >
            {t("tpRemove")}
          </button>
        </div>
      ) : (
        <ReadOnlyReason providerBlocked={providerBlocked} subscriptionReadOnly={subscriptionReadOnly} moduleLabel={moduleLabel} />
      )}
      <DayLink href={dayHref} />
    </SheetShell>
  );
}

/**
 * После этих отказов повторять «Отменить» нечем: отпуска уже нет (убрали в «Отпусках» или сама
 * отмена прошла, а журнал её не принял). После любого другого (нет сети, сбой записи) отпуск
 * стоит, и кнопка обязана остаться — данные для возврата есть только в этой плашке.
 */
const UNDO_DONE_CODES = new Set(["errRecordGone", "errLeaveUndoNotLogged"]);

/** Плашка после отпуска из формы: «Отменить» удаляет отпуск и возвращает заметки дней, как были (§ 4.3). */
export function LeaveNoticeBar({ notice, onClose }: { notice: LeaveNotice; onClose: () => void }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, start] = useTransition();
  // Код, а не текст: по нему решается, осталась ли кнопка.
  const [failure, setFailure] = useState<string | null>(null);
  const error = failure === null ? null : tError(failure);
  return (
    <div role="status" className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs ${error ? "bg-danger/15 text-danger" : "bg-success/15 text-success"}`}>
      <span className="min-w-0">{error ?? notice.text}</span>
      <span className="flex shrink-0 items-center gap-1">
        {(failure === null || !UNDO_DONE_CODES.has(failure.split(":")[0])) && (
          <button
            type="button"
            data-track="courier-day:leave-undo"
            disabled={pending}
            onClick={() => {
              // Каждое нажатие — с чистого листа: прошлый отказ не должен висеть над новой попыткой.
              setFailure(null);
              start(async () => {
                try {
                  // Ровно то, что вернуло действие: какие отпуска удалить и какие заметки дня вернуть.
                  await undoCourierLeave({ employeeId: notice.employeeId, leaveIds: notice.leaveIds, restore: notice.restore });
                  onClose();
                  router.refresh();
                } catch (e) {
                  setFailure(errorCode(e));
                  // Отмена могла пройти наполовину (отпуск удалён, заметка не вернулась) — показать, что в базе.
                  router.refresh();
                }
              });
            }}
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
