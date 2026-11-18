// График по дням на две недели вперёд — свой SVG без библиотек, по тем же
// правилам, что TrendChart: стопка столбиков, шкала niceTicks, «сейчас N»
// справа сверху (здесь «сейчас» — сегодня, первый столбик), цвета токенами.
// Выходные и праздники остаются столбиками, но под ними приглушённая полоса:
// провал в субботу объясним с одного взгляда. Подсказку отдаёт TrendHover.
import { niceTicks } from "@/lib/dashboard/months";
import { formatNumber, intlLocale, weekdayShortOfDay } from "@/lib/i18n/datetime";
import type { Locale } from "@/lib/i18n/messages";
import { TrendHover, type HoverColumn } from "./trend-hover";

export type DailySeries = {
  key: string;
  label: string;
  /** По одному числу на день, в порядке `days`. */
  values: number[];
  /** Класс заливки столбика, например "fill-warning". */
  className: string;
};

export type DailyColumn = {
  date: string; // "YYYY-MM-DD"
  /** Нерабочий день: «выходной» или название праздника; null — рабочий. */
  off: string | null;
  /** Пометка рабочего дня в подсказке, без полосы: праздник лишь в части локаций. */
  note?: string | null;
};

/**
 * Столбик графика из дня сводки (08.10). Полоса и приглушённая подпись — только у
 * дня, нерабочего везде (`offDay`). Праздник лишь в части локаций («Все локации»)
 * — рабочий день для остальных: без полосы, но с названием праздника и локаций в
 * подсказке. В одной локации праздник всегда `offDay` — там всё как прежде.
 */
export function chartDayColumn(
  d: { date: string; offDay: boolean; holiday?: unknown },
  holidayLabel: string | null,
  dayOffLabel: string,
): DailyColumn {
  const holiday = d.holiday ? holidayLabel : null;
  if (d.offDay) return { date: d.date, off: holiday ?? dayOffLabel };
  return holiday ? { date: d.date, off: null, note: holiday } : { date: d.date, off: null };
}

type Props = {
  title: string;
  days: DailyColumn[];
  series: DailySeries[];
  /** Слово перед числом за сегодня: «сейчас». */
  nowLabel: string;
  /** Сумма стопки в подсказке: «всего {count} чел.» или «всего машин: {count}» — без склонения по числу. */
  totalTemplate: string;
  footnote?: string;
  locale: Locale;
};

const W = 460;
const H = 182;
const LEFT = 36; // место под подписи шкалы
const TOP = 20; // под «сейчас N»
const BOTTOM = 44; // три строки подписей: день недели, число, месяц
const PLOT_W = W - LEFT - 4;
const PLOT_H = H - TOP - BOTTOM;

const fmt = (date: string, locale: Locale, o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(intlLocale(locale), { timeZone: "UTC", ...o }).format(new Date(`${date}T12:00:00Z`));

export function DailyChart({ title, days, series, nowLabel, totalTemplate, footnote, locale }: Props) {
  const n = days.length;
  const totals = days.map((_, i) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0));
  const ticks = niceTicks(Math.max(0, ...totals));
  const top = ticks[ticks.length - 1];
  const yOf = (v: number) => TOP + PLOT_H - (v / top) * PLOT_H;

  const slot = PLOT_W / n;
  const barW = slot * 0.6;
  const nowText = n ? `${nowLabel} ${formatNumber(totals[0], locale)}` : null;

  const bands: React.ReactNode[] = [];
  const bars: React.ReactNode[] = [];
  const labels: React.ReactNode[] = [];
  const hover: (HoverColumn & { date: string })[] = [];

  days.forEach((d, i) => {
    const x = LEFT + slot * i;
    const cx = x + slot / 2;
    if (d.off !== null) {
      bands.push(<rect key={`off-${d.date}`} data-off="" x={x + 1} y={TOP} width={slot - 2} height={PLOT_H} rx={3} className="fill-foreground/5" />);
    }
    let acc = 0;
    for (const s of series) {
      const v = s.values[i] ?? 0;
      if (v <= 0) continue;
      acc += v;
      bars.push(
        <rect
          key={`${s.key}-${d.date}`}
          data-bar=""
          data-date={d.date}
          x={x + (slot - barW) / 2}
          y={yOf(acc)}
          width={barW}
          height={(v / top) * PLOT_H}
          rx={2}
          className={s.className}
        />,
      );
    }
    // Подписи: день недели и число у каждого столбика; месяц — у первого дня окна и у 1-го числа.
    const today = i === 0;
    const tone = today ? "fill-foreground" : d.off !== null ? "fill-muted-foreground/60" : "fill-muted-foreground";
    const day = Number(d.date.slice(8, 10));
    labels.push(
      <g key={`l-${d.date}`} className={tone} fontWeight={today ? 700 : undefined}>
        <text data-weekday="" x={cx} y={TOP + PLOT_H + 12} textAnchor="middle" fontSize="10">
          {weekdayShortOfDay(d.date, locale).replace(/\.$/, "")}
        </text>
        <text data-day="" x={cx} y={TOP + PLOT_H + 25} textAnchor="middle" fontSize="11">
          {day}
        </text>
      </g>,
    );
    if (i === 0 || day === 1) {
      labels.push(
        <text key={`m-${d.date}`} data-month="" x={x + 2} y={H - 4} fontSize="10" className="fill-muted-foreground">
          {fmt(d.date, locale, { month: "short" })}
        </text>,
      );
      if (i > 0) {
        // Граница месяцев — тонкая черта между столбиками.
        bands.push(<line key={`sep-${d.date}`} x1={x} x2={x} y1={TOP} y2={H - 14} className="stroke-border" strokeWidth={1} strokeDasharray="2 3" />);
      }
    }

    // «пн, 5 окт. (выходной): Отпуск 3 · Больничный 1 · Прочее 0 — всего 4 чел.»
    // «пн, 12 окт.: водитель в отпуске 2 · водитель отсутствует 1 · без водителя 3 — всего машин: 6»
    const name = fmt(d.date, locale, { weekday: "short", day: "numeric", month: "short" });
    const mark = d.off ?? d.note ?? null;
    const head = mark !== null ? `${name} (${mark})` : name;
    const parts = series.map((s) => `${s.label} ${formatNumber(s.values[i] ?? 0, locale)}`).join(" · ");
    const total = totalTemplate.replace("{count}", formatNumber(totals[i], locale));
    hover.push({ date: d.date, left: (x / W) * 100, width: (slot / W) * 100, text: `${head}: ${series.length > 1 ? `${parts} — ${total}` : total}` });
  });

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        {series.length > 1 && (
          <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
            {series.map((s) => (
              <span key={s.key} className="inline-flex items-center gap-1">
                <svg width="10" height="10" aria-hidden="true">
                  <rect width="10" height="10" rx="2" className={s.className} />
                </svg>
                {s.label}
              </span>
            ))}
          </p>
        )}
      </div>
      {/* Дашборд по кнопке на телефоне (`[data-dash="always"]`, globals.css): график держит
          читаемую ширину и прокручивается внутри этой рамки, а не страницы. На компьютере
          обёртка — обычный блок. */}
      <div className="dash-scroll">
        <TrendHover columns={hover} top={(TOP / H) * 100} height={(PLOT_H / H) * 100}>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label={nowText ? `${title}: ${nowText}` : title}
            data-plot-h={PLOT_H}
            className="mt-2 block w-full"
          >
            {bands}
            {ticks.map((t, i) => (
              <g key={t}>
                <line
                  x1={LEFT}
                  x2={W - 4}
                  y1={yOf(t)}
                  y2={yOf(t)}
                  className="stroke-border"
                  strokeWidth={i === 0 ? 1.5 : 1}
                  strokeDasharray={i === 0 ? undefined : "4 6"}
                />
                <text data-tick="" x={LEFT - 6} y={yOf(t) + 4} textAnchor="end" fontSize="11" className="fill-muted-foreground">
                  {formatNumber(t, locale, 0)}
                </text>
              </g>
            ))}
            {/* Столбики вырастают от оси при первом появлении (.dash-bars, globals.css). */}
            <g className="dash-bars" style={{ transformOrigin: `0 ${TOP + PLOT_H}px` }}>
              {bars}
            </g>
            {/* Без JS — та же подсказка нативным <title>. */}
            {hover.map((c) => (
              <rect key={`t-${c.date}`} data-col-title="" x={(c.left / 100) * W} y={TOP} width={(c.width / 100) * W} height={PLOT_H} fill="transparent">
                <title>{c.text}</title>
              </rect>
            ))}
            {nowText && (
              <text x={W - 4} y={12} textAnchor="end" fontSize="12" fontWeight="700" className="fill-foreground">
                {nowText}
              </text>
            )}
            {labels}
          </svg>
        </TrendHover>
      </div>
      {footnote && <p className="mt-1 text-xs text-muted-foreground">{footnote}</p>}
    </section>
  );
}
