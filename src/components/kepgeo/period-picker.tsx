"use client";

// Выбор периода KEPgeo. Лента событий: «Вчера · Сегодня · Этот месяц · Период» (владелец
// 28.09). История машины с 11.10 — «День · Неделя · Период» со стрелками (`stepper`):
// «Этот месяц» там убран, потому что трека за месяц нет (предел провайдера — 7 суток), а
// найти конкретный день среди сотни поездок было нельзя. День и неделя листаются ‹ ›,
// нажатие на дату открывает календарь; неделя — пн–вс, так что трек есть всегда.
// «Период» открывает свои даты «С … По …»; предел длины у каждого экрана свой (поездки
// и стоянки — 92 дня, события — 31), его передаёт экран вместе со словами отказа.
//
// Ряд переносится, а не прокручивается: на телефоне кнопки справа (трек,
// выбор машины) иначе уезжают за край.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n/context";
import { formatDate } from "@/lib/i18n/datetime";
import { canGoForward, isoWeekday, periodRange, shiftAnchor } from "@/lib/telematics/kepgeo-daily";
import {
  HISTORY_RANGES,
  customRange,
  parseCustom,
  shiftDate,
  validateCustom,
  type HistoryPreset,
  type HistoryRange,
} from "@/lib/telematics/kepgeo-history";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";

// «Этот месяц» — то же слово, что в «Отчётах»; «Сегодня» — общее слово приложения.
const PRESET_LABEL: Record<HistoryPreset, string> = {
  "24h": "kgRange24h",
  "7d": "kgRange7d",
  "30d": "kgHistRange30d",
  today: "today",
  yesterday: "kgHistYesterday",
  month: "kgRepMonth",
};
const dateField = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

export function periodChip(on: boolean): string {
  return `inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-[13px] ${on ? "border-accent/60 bg-accent/20 text-foreground" : "border-transparent bg-foreground/[0.07] text-muted-foreground"}`;
}

type StepMode = "day" | "week" | "custom";
/** Пауза перед запросом при листании стрелками. */
const STEP_DELAY_MS = 350;
const arrow = "flex size-9 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-base disabled:opacity-40";

/** С какого режима и дня открыть листание: по периоду, который уже выбран. */
function stepStart(range: HistoryRange, today: string): { mode: StepMode; anchor: string } {
  if (range === "yesterday") return { mode: "day", anchor: shiftDate(today, -1) };
  const c = parseCustom(range);
  if (!c) return { mode: "day", anchor: today };
  if (c.days === 1) return { mode: "day", anchor: c.since };
  // Неделя — период, который сам совпадает с неделей пн–вс своего первого дня (с обрезкой по сегодня).
  const week = periodRange("week", c.since, today);
  if (isoWeekday(c.since) === 1 && week.until === c.until) return { mode: "week", anchor: c.since };
  return { mode: "custom", anchor: today };
}

export function PeriodPicker({
  range,
  today,
  limit,
  onChange,
  trailing,
  stepper = false,
}: {
  range: HistoryRange;
  /** Сегодня по поясу фирмы — с сервера, не часы телефона. */
  today: string;
  /** Предел своих дат этого экрана и ключ слов отказа. */
  limit: { days: number; code: string };
  onChange: (range: HistoryRange) => void;
  /** Что стоит в конце ряда (переключатель трека, выбор машины). */
  trailing?: ReactNode;
  /** История машины: «День · Неделя · Период» со стрелками вместо «Вчера · Сегодня · Этот месяц». */
  stepper?: boolean;
}) {
  const { t, locale } = useI18n();
  const custom = parseCustom(range);
  const [step, setStep] = useState(() => stepStart(range, today));
  // Форма открыта, если свои даты уже выбраны (пришли из адреса) или нажали «Период».
  const [open, setOpen] = useState(stepper ? step.mode === "custom" : custom !== null);
  const [dates, setDates] = useState(() => (custom ? { since: custom.since, until: custom.until } : { since: shiftDate(today, -6), until: today }));
  const [error, setError] = useState<string | null>(null);

  const pickPreset = (r: HistoryPreset) => {
    setOpen(false);
    setError(null);
    onChange(r);
  };
  const submit = () => {
    const v = validateCustom(dates.since, dates.until, today, limit);
    if (!v.ok) {
      setError(t(v.code));
      return;
    }
    setError(null);
    onChange(v.range);
  };

  const customForm = () => (
        <form
          className="flex flex-wrap items-end gap-2 rounded-2xl bg-card p-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label className="min-w-32 flex-1 space-y-1">
            <span className="text-xs text-muted-foreground">{t("kgRepFrom")}</span>
            <DateField name="since" value={dates.since} max={dates.until || today} onChange={(e) => setDates((d) => ({ ...d, since: e.target.value }))} className={dateField} required />
          </label>
          <label className="min-w-32 flex-1 space-y-1">
            <span className="text-xs text-muted-foreground">{t("kgRepTo")}</span>
            <DateField name="until" value={dates.until} min={dates.since || undefined} max={today} onChange={(e) => setDates((d) => ({ ...d, until: e.target.value }))} className={dateField} required />
          </label>
          <Button type="submit">{t("kgRepShow")}</Button>
          {error && (
            <p role="alert" className="w-full text-xs text-warning">
              {error}
            </p>
          )}
        </form>
  );

  // Листание: день — одна дата, неделя — пн–вс вокруг неё (не дальше сегодня).
  // Подпись меняется сразу, а запрос уходит, когда человек остановился: история на
  // каждый период шлёт провайдеру три запроса, окно чтения — 60 в минуту на всю фирму,
  // и двадцать быстрых нажатий «‹» закрыли бы KEPgeo коллегам (ревью стыков 11.10).
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (pending.current) clearTimeout(pending.current);
  }, []);
  const go = (mode: "day" | "week", anchor: string) => {
    const a = anchor > today ? today : anchor;
    const r = periodRange(mode, a, today);
    setStep({ mode, anchor: a });
    setOpen(false);
    setError(null);
    if (pending.current) clearTimeout(pending.current);
    pending.current = setTimeout(() => onChange(customRange(r.since, r.until)), STEP_DELAY_MS);
  };
  const day = (d: string) => formatDate(`${d}T12:00:00Z`, "UTC", locale);

  if (stepper) {
    const mode = open ? "custom" : step.mode === "custom" ? "day" : step.mode;
    const shown = mode === "custom" ? null : periodRange(mode, step.anchor, today);
    return (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" aria-pressed={mode === "day"} className={periodChip(mode === "day")} onClick={() => go("day", step.anchor)}>
            {t("kgRepDay")}
          </button>
          <button type="button" aria-pressed={mode === "week"} className={periodChip(mode === "week")} onClick={() => go("week", step.anchor)}>
            {t("kgRepWeek")}
          </button>
          <button type="button" aria-pressed={mode === "custom"} className={periodChip(mode === "custom")} onClick={() => setOpen(true)}>
            {t("kgHistPeriod")}
          </button>
          {trailing}
        </div>
        {mode !== "custom" && shown && (
          <div className="flex items-center gap-2">
            <button type="button" className={arrow} onClick={() => go(mode, shiftAnchor(mode, step.anchor, -1, today))} aria-label={t("kgRepPrev")}>
              ‹
            </button>
            {/* Дата — кнопка календаря: невидимое поле даты лежит поверх подписи и открывает системный выбор. */}
            <label className="relative inline-flex min-h-9 cursor-pointer items-center rounded-xl border border-border bg-card px-3 text-sm tabular-nums">
              <span>{shown.since === shown.until ? day(shown.since) : `${day(shown.since)} – ${day(shown.until)}`}</span>
              <input
                type="date"
                aria-label={t("kgHistPickDate")}
                value={step.anchor}
                max={today}
                onClick={(e) => {
                  try {
                    e.currentTarget.showPicker?.();
                  } catch {
                    // нет showPicker или он отказал — поле откроется само
                  }
                }}
                onChange={(e) => e.target.value && go(mode, e.target.value)}
                className="absolute inset-0 size-full cursor-pointer opacity-0"
              />
            </label>
            <button
              type="button"
              className={arrow}
              onClick={() => go(mode, shiftAnchor(mode, step.anchor, 1, today))}
              disabled={!canGoForward(mode, step.anchor, today)}
              aria-label={t("kgRepNext")}
            >
              ›
            </button>
          </div>
        )}
        {mode === "custom" && customForm()}
      </>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {HISTORY_RANGES.map((r) => (
          <button key={r} type="button" aria-pressed={!open && range === r} className={periodChip(!open && range === r)} onClick={() => pickPreset(r)}>
            {t(PRESET_LABEL[r])}
          </button>
        ))}
        <button type="button" aria-pressed={open} className={periodChip(open)} onClick={() => setOpen(true)}>
          {t("kgHistPeriod")}
        </button>
        {trailing}
      </div>
      {open && customForm()}
    </>
  );
}
