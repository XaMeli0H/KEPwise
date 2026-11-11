"use client";

// Свой календарь поля даты (решение владельца 15.10). Системный на iPhone не открывался:
// иконка звала `showPicker()` у невидимого `type="date"`, а iOS показывает выбор даты
// только от касания самого поля — водители выходили из приложения посмотреть календарь.
// Здесь всё на языке KEPwise: неделя с понедельника, «сегодня» рамкой, праздники земли
// оранжевым, у пары «с–по» — закрашенный период. Касание дня сразу выбирает и закрывает.
//
// На телефоне (до lg, как оболочка) — шторка снизу, на ПК — окошко под полем. Портал в
// body обязателен по той же причине, что у `confirm-dialog.tsx`: карточка в «стеклянной»
// теме становится точкой отсчёта для `position: fixed`, и окно уехало бы внутрь строки.
import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/lib/i18n/context";
import { localToday } from "@/lib/i18n/local-date";
import { isoToDateText } from "@/lib/i18n/date-text";
import {
  addMonths, isoOf, monthGrid, monthLabels, monthOf, monthTitle, outOfRange,
  weekdayLabels, yearPageStart, YEARS_PER_PAGE,
} from "@/lib/i18n/calendar-grid";

export type DateRangeEnd = { iso: string; role: "start" | "end" };

type Props = {
  value: string;
  min?: string;
  max?: string;
  /** Праздники (ISO) — оранжевым; передаёт форма, где они известны (отпуск). */
  holidays?: readonly string[];
  /** Вторая дата пары «с–по»: период между ними закрашен. */
  other?: DateRangeEnd | null;
  /** Подпись над месяцем — то же, что у поля («Bis», «Geburtsdatum»). */
  label?: string;
  /** Пустое значение допустимо — тогда есть «Очистить». */
  clearable?: boolean;
  anchor: RefObject<HTMLElement | null>;
  onPick: (iso: string) => void;
  onClose: () => void;
};

const DESKTOP = "(min-width: 1024px)";
const POPOVER_W = 320;

export function DatePicker({ value, min, max, holidays, other, label, clearable, anchor, onPick, onClose }: Props) {
  const { t, locale } = useI18n();
  const today = localToday();
  // Открываемся там, где дата уже есть: своя, вторая из пары, иначе сегодня (в границах).
  const startIso = value || other?.iso || (outOfRange(today, min, max) ? (min ?? max ?? today) : today);
  const [[y, m], setMonth] = useState<[number, number]>(() => monthOf(startIso) ?? monthOf(today)!);
  const [view, setView] = useState<"days" | "years">("days");
  const [yearPage, setYearPage] = useState(() => yearPageStart(y));
  // Календарь появляется только по нажатию — то есть уже в браузере: решаем сразу, без
  // второго рендера. Нет matchMedia (тесты, старый браузер) — шторка.
  const [desktop] = useState(() => window.matchMedia?.(DESKTOP).matches ?? false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const holidaySet = new Set(holidays ?? []);

  useLayoutEffect(() => {
    if (!desktop) return;
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      const h = panel.current?.offsetHeight ?? 380;
      if (!r) return;
      const room = window.innerHeight - 8;
      const below = r.bottom + 6;
      const above = r.top - 6 - h;
      // Снизу, иначе сверху; не влезает нигде — прижимаем к краю экрана, но не за него.
      const top = below + h <= room ? below : above >= 8 ? above : Math.max(8, room - h);
      const left = Math.min(Math.max(8, r.right - POPOVER_W), window.innerWidth - POPOVER_W - 8);
      setPos({ top, left });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor, view, desktop]);

  // Шторка: страница под ней не прокручивается, как у системных шторок iOS.
  useEffect(() => {
    if (desktop) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [desktop]);

  // Родитель передаёт новый onClose на каждом рендере — держим последний в ref, чтобы
  // эффект ниже шёл один раз и не уводил фокус обратно на день при каждом наборе.
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); closeRef.current(); } };
    document.addEventListener("keydown", onKey, true);
    // Фокус — на выбранный день (или сегодня): с клавиатуры сразу Enter.
    panel.current?.querySelector<HTMLButtonElement>("[data-focus='1']")?.focus({ preventScroll: true });
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);

  const lo = other?.role === "start" ? other.iso : value;
  const hi = other?.role === "start" ? value : other?.iso;
  const inRange = (iso: string) => Boolean(lo && hi && lo < hi && iso > lo && iso < hi);
  const focusIso = value || (monthOf(today)?.[0] === y && monthOf(today)?.[1] === m ? today : isoOf(y, m, 1));

  const navBtn = "flex size-10 items-center justify-center rounded-xl bg-foreground/[0.06] text-lg text-foreground hover:bg-foreground/[0.1] disabled:opacity-30";
  const prev = view === "days" ? () => setMonth(addMonths(y, m, -1)) : () => setYearPage((p) => p - YEARS_PER_PAGE);
  const next = view === "days" ? () => setMonth(addMonths(y, m, 1)) : () => setYearPage((p) => p + YEARS_PER_PAGE);
  const minY = monthOf(min)?.[0];
  const maxY = monthOf(max)?.[0];
  const prevOff = view === "days" ? Boolean(min && isoOf(...addMonths(y, m, 0), 1) <= min) : minY !== undefined && yearPage <= minY;
  const nextOff = view === "days" ? Boolean(max && isoOf(...addMonths(y, m, 1), 1) > max) : maxY !== undefined && yearPage + YEARS_PER_PAGE > maxY;

  const body = (
    <>
      <div className="mb-1 flex items-center justify-between">
        <span className="truncate text-xs text-muted-foreground">{label}</span>
        <button type="button" onClick={onClose} aria-label={t("dateClose")} className="-mr-1 flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-foreground/5">
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => { setYearPage(yearPageStart(y)); setView(view === "days" ? "years" : "days"); }}
          aria-label={t("datePickMonthYear")}
          aria-expanded={view === "years"}
          className="flex items-center gap-1.5 rounded-lg px-1 py-1 text-lg font-semibold text-foreground hover:bg-foreground/5"
        >
          {view === "days" ? monthTitle(locale, y, m) : y}
          <svg viewBox="0 0 24 24" className={`size-4 text-muted-foreground transition-transform ${view === "years" ? "rotate-180" : ""}`} fill="currentColor" aria-hidden><path d="M7 10l5 5 5-5z" /></svg>
        </button>
        <div className="flex gap-2">
          <button type="button" onClick={prev} disabled={prevOff} aria-label={t(view === "days" ? "prevMonth" : "datePrevYears")} className={navBtn}>‹</button>
          <button type="button" onClick={next} disabled={nextOff} aria-label={t(view === "days" ? "nextMonth" : "dateNextYears")} className={navBtn}>›</button>
        </div>
      </div>

      {view === "days" ? (
        <div role="grid" className="grid grid-cols-7 gap-y-1 text-center">
          {weekdayLabels(locale).map((w, i) => (
            <div key={w} role="columnheader" className={`pb-1 text-xs ${i >= 5 ? "text-muted-foreground/70" : "text-muted-foreground"}`}>{w}</div>
          ))}
          {monthGrid(y, m).map((d) => {
            const selected = d.iso === value || d.iso === other?.iso;
            const off = outOfRange(d.iso, min, max);
            const band = inRange(d.iso)
              ? "bg-accent/20"
              : selected && lo && hi && lo < hi
                ? d.iso === lo ? "bg-[linear-gradient(90deg,transparent_50%,rgb(37_99_235/0.2)_50%)]" : "bg-[linear-gradient(90deg,rgb(37_99_235/0.2)_50%,transparent_50%)]"
                : "";
            const tone = selected
              ? "bg-accent font-semibold text-white"
              : d.iso === today
                ? "font-semibold text-accent ring-[1.5px] ring-inset ring-accent"
                : holidaySet.has(d.iso)
                  ? "text-amber-500"
                  : d.outside
                    ? "text-muted-foreground/40"
                    : d.weekday >= 5
                      ? "text-muted-foreground"
                      : "text-foreground";
            return (
              <div key={d.iso} className={`flex h-11 items-center justify-center ${band}`}>
                <button
                  type="button"
                  disabled={off}
                  data-focus={d.iso === focusIso ? "1" : undefined}
                  aria-pressed={d.iso === value}
                  aria-label={isoToDateText(d.iso)}
                  onClick={() => onPick(d.iso)}
                  className={`flex size-10 items-center justify-center rounded-xl text-base tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:pointer-events-none disabled:opacity-25 ${selected ? "" : "hover:bg-foreground/[0.06]"} ${tone}`}
                >
                  {d.day}
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <div>
          <div className="grid grid-cols-4 gap-2">
            {Array.from({ length: YEARS_PER_PAGE }, (_, i) => yearPage + i).map((yy) => (
              <button
                key={yy}
                type="button"
                disabled={(minY !== undefined && yy < minY) || (maxY !== undefined && yy > maxY)}
                data-focus={yy === y ? "1" : undefined}
                onClick={() => setMonth([yy, m])}
                className={`h-11 rounded-xl text-base tabular-nums disabled:opacity-25 ${yy === y ? "bg-accent font-semibold text-white" : "bg-foreground/[0.06] text-foreground hover:bg-foreground/[0.1]"}`}
              >
                {yy}
              </button>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-4 gap-2">
            {monthLabels(locale).map((label, i) => (
              <button
                key={label}
                type="button"
                onClick={() => { setMonth([y, i]); setView("days"); }}
                className={`h-10 rounded-xl border text-sm ${i === m ? "border-accent bg-accent/20 text-foreground" : "border-border/70 text-foreground hover:bg-foreground/[0.06]"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {view === "days" && other && lo && hi && lo <= hi && (
        <p className="mt-2 text-center text-sm text-muted-foreground tabular-nums">
          {isoToDateText(lo)} – {isoToDateText(hi)}
        </p>
      )}

      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={outOfRange(today, min, max)}
          onClick={() => onPick(today)}
          className="min-h-11 flex-1 rounded-full bg-foreground/[0.08] px-3 text-sm font-semibold text-foreground hover:bg-foreground/[0.12] disabled:opacity-40"
        >
          {t("today")}
        </button>
        {clearable && value && (
          <button
            type="button"
            onClick={() => onPick("")}
            className="min-h-11 flex-1 rounded-full bg-foreground/[0.08] px-3 text-sm font-semibold text-foreground hover:bg-foreground/[0.12]"
          >
            {t("clear")}
          </button>
        )}
      </div>
    </>
  );

  const backdrop = useBackdropDismiss(onClose);
  return createPortal(
    <div className="fixed inset-0 z-[90]" {...backdrop}>
      {/* Затемнение не ловит нажатия: тап должен дойти до фона под ним — иначе календарь
          на телефоне не закрывался тапом мимо (прогон на iPhone, 11.11). */}
      {!desktop && <div className="pointer-events-none absolute inset-0 bg-black/50" aria-hidden />}
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label || t("dateOpenCalendar")}
        // Плотный фон, не `bg-card`: в «стеклянной» теме тот на 58% прозрачен, и сквозь
        // календарь просвечивали затемнение и пятна фона — цифры терялись.
        style={{ background: "var(--card)", ...(desktop ? { top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: POPOVER_W } : {}) }}
        className={
          desktop
            ? "absolute rounded-2xl border border-border p-3 shadow-xl"
            : "absolute inset-x-0 bottom-0 max-h-[92dvh] overflow-y-auto rounded-t-[26px] border-t border-border px-4 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl"
        }
      >
        {!desktop && <div className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-foreground/20" aria-hidden />}
        {body}
      </div>
    </div>,
    document.body,
  );
}
