"use client";

// Выбор периода KEPgeo — один на историю машины и ленту событий (владелец
// 28.09: «везде одинаково»): «Вчера · Сегодня · Этот месяц · Период». «Период»
// открывает свои даты «С … По …»; предел длины у каждого экрана свой (поездки
// и стоянки — 92 дня, события — 31), его передаёт экран вместе со словами отказа.
//
// Ряд переносится, а не прокручивается: на телефоне кнопки справа (трек,
// выбор машины) иначе уезжают за край.
import { useState, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n/context";
import {
  HISTORY_RANGES,
  parseCustom,
  shiftDate,
  validateCustom,
  type HistoryPreset,
  type HistoryRange,
} from "@/lib/telematics/kepgeo-history";
import { Button } from "@/components/ui/button";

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

export function PeriodPicker({
  range,
  today,
  limit,
  onChange,
  trailing,
}: {
  range: HistoryRange;
  /** Сегодня по поясу фирмы — с сервера, не часы телефона. */
  today: string;
  /** Предел своих дат этого экрана и ключ слов отказа. */
  limit: { days: number; code: string };
  onChange: (range: HistoryRange) => void;
  /** Что стоит в конце ряда (переключатель трека, выбор машины). */
  trailing?: ReactNode;
}) {
  const { t } = useI18n();
  const custom = parseCustom(range);
  // Форма открыта, если свои даты уже выбраны (пришли из адреса) или нажали «Период».
  const [open, setOpen] = useState(custom !== null);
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
      {open && (
        <form
          className="flex flex-wrap items-end gap-2 rounded-2xl bg-card p-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label className="min-w-32 flex-1 space-y-1">
            <span className="text-xs text-muted-foreground">{t("kgRepFrom")}</span>
            <input type="date" name="since" value={dates.since} max={dates.until || today} onChange={(e) => setDates((d) => ({ ...d, since: e.target.value }))} className={dateField} required />
          </label>
          <label className="min-w-32 flex-1 space-y-1">
            <span className="text-xs text-muted-foreground">{t("kgRepTo")}</span>
            <input type="date" name="until" value={dates.until} min={dates.since || undefined} max={today} onChange={(e) => setDates((d) => ({ ...d, until: e.target.value }))} className={dateField} required />
          </label>
          <Button type="submit">{t("kgRepShow")}</Button>
          {error && (
            <p role="alert" className="w-full text-xs text-warning">
              {error}
            </p>
          )}
        </form>
      )}
    </>
  );
}
