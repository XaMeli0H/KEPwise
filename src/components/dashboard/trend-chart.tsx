// Тренд за 13 месяцев — свой SVG без библиотек (спек 05.10): столбики, шкала
// круглыми шагами (niceTicks, ≤4 деления), справа «сейчас N». Цвета только
// токенами темы: серия задаёт `fill-*` класс, оси — muted-foreground/border.
// Серверный компонент: рисует SVG сам, а наведение и фокус столбиков отдаёт
// клиентскому TrendHover (подсказка — единственное, что живёт в браузере).
import { niceTicks, type TrendMonth } from "@/lib/dashboard/months";
import { formatNumber, intlLocale } from "@/lib/i18n/datetime";
import type { Locale } from "@/lib/i18n/messages";
import { TrendHover, type HoverColumn } from "./trend-hover";

export type TrendSeries = {
  key: string;
  label: string;
  /** null — месяца нет в данных: столбика и подписи нет (это не «0»). */
  values: (number | null)[];
  /** Класс заливки столбика, например "fill-accent". */
  className: string;
};

type Props = {
  title: string;
  months: TrendMonth[];
  series: TrendSeries[];
  stacked?: boolean;
  /** Слово перед числом: «сейчас». Число считает сам график. */
  nowLabel: string;
  /**
   * Столбик, чьё число стоит справа. Без него — последний (окно «13 месяцев до
   * сегодня»). Календарный год кончается декабрём, а «сейчас» — посреди него.
   */
  nowIndex?: number;
  footnote?: string;
  locale: Locale;
  /** Единица в подсказке столбика: «раб. дн.», «чел.». */
  unit?: string;
  /** Слово перед суммой стопки в подсказке: «всего». */
  totalLabel?: string;
  /**
   * Подпись текущего (последнего, неполного) месяца — на оси и в подсказке
   * вместо «окт. 2026»: «октябрь, по 5-е». Без неё — как у прошлых месяцев.
   */
  currentLabel?: string;
  /** Знаков после запятой у «сейчас N» и в подсказке (тыс. км малого парка). */
  digits?: number;
  /**
   * Текст вместо пустых осей, когда во всех сериях все месяцы null (данных нет
   * вовсе): «пока мало показаний — график появится после…». Без него — пустые оси.
   */
  emptyText?: string;
};

const W = 460;
const H = 170;
const LEFT = 36; // место под подписи шкалы
const TOP = 20; // под «сейчас N»
const BOTTOM = 22; // под подписи месяцев
const PLOT_W = W - LEFT - 4;
const PLOT_H = H - TOP - BOTTOM;

function monthLabel(month: string, locale: Locale): string {
  const [y, m] = month.split("-").map(Number);
  const name = new Intl.DateTimeFormat(intlLocale(locale), { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
  return `${name} ${y}`;
}

/** «сентябрь 2026 г.» — месяц в подсказке столбика полностью. */
function monthLong(month: string, locale: Locale): string {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(intlLocale(locale), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
}

export function TrendChart({
  title,
  months,
  series,
  stacked = false,
  nowLabel,
  nowIndex,
  footnote,
  locale,
  unit,
  totalLabel,
  currentLabel,
  digits = 0,
  emptyText,
}: Props) {
  const n = months.length;
  // Сумма месяца по сериям; null, если во всех сериях месяц пуст.
  const totals = months.map((_, i) => {
    const vs = series.map((s) => s.values[i]).filter((v): v is number => v !== null && v !== undefined);
    return vs.length ? vs.reduce((a, b) => a + b, 0) : null;
  });
  const dataMax = stacked
    ? Math.max(0, ...totals.map((t) => t ?? 0))
    : Math.max(0, ...series.flatMap((s) => s.values.map((v) => v ?? 0)));
  const ticks = niceTicks(dataMax);
  const top = ticks[ticks.length - 1];
  const yOf = (v: number) => TOP + PLOT_H - (v / top) * PLOT_H;

  const slot = PLOT_W / n;
  const groupW = slot * 0.6;
  const barW = stacked ? groupW : groupW / series.length;

  const last = n - 1;
  const nowValue = totals[nowIndex ?? last] ?? null;
  const nowText = nowValue === null ? null : `${nowLabel} ${formatNumber(nowValue, locale, digits)}`;

  const bars: React.ReactNode[] = [];
  months.forEach((m, i) => {
    const x0 = LEFT + slot * i + (slot - groupW) / 2;
    let acc = 0;
    series.forEach((s, si) => {
      const v = s.values[i];
      if (v === null || v === undefined || v <= 0) return;
      const h = (v / top) * PLOT_H;
      const y = stacked ? TOP + PLOT_H - ((acc + v) / top) * PLOT_H : TOP + PLOT_H - h;
      const x = stacked ? x0 : x0 + barW * si;
      if (stacked) acc += v;
      bars.push(
        <rect key={`${s.key}-${m.month}`} data-bar="" data-month={m.month} x={x} y={y} width={barW} height={h} rx={2} className={s.className} />,
      );
    });
  });

  // Подсказка столбика (владелец 05.10): тексты здесь, на сервере; пустой месяц
  // (все серии null) — без колонки. Больничный — только числом, имён тут нет.
  const withUnit = (v: number) => (unit ? `${formatNumber(v, locale, digits)} ${unit}` : formatNumber(v, locale, digits));
  const hover: (HoverColumn & { month: string })[] = [];
  months.forEach((m, i) => {
    const total = totals[i];
    if (total === null) return;
    const body =
      series.length > 1
        ? `${series.map((s) => `${s.label} ${formatNumber(s.values[i] ?? 0, locale, digits)}`).join(" · ")} — ${totalLabel ? `${totalLabel} ` : ""}${withUnit(total)}`
        : withUnit(total);
    const name = i === last && currentLabel ? currentLabel : monthLong(m.month, locale);
    hover.push({ month: m.month, left: ((LEFT + slot * i) / W) * 100, width: (slot / W) * 100, text: `${name}: ${body}` });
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
      {emptyText && totals.every((v) => v === null) ? (
        <p
          data-empty=""
          className="mt-2 flex min-h-32 items-center justify-center rounded-xl border border-dashed border-border px-4 text-center text-sm text-muted-foreground"
        >
          {emptyText}
        </p>
      ) : (
        // Дашборд по кнопке на телефоне: прокрутка внутри рамки графика (см. DailyChart).
        <div className="dash-scroll">
          <TrendHover columns={hover} top={(TOP / H) * 100} height={(PLOT_H / H) * 100}>
            <svg
              viewBox={`0 0 ${W} ${H}`}
              role="img"
              aria-label={nowText ? `${title}: ${nowText}` : title}
              data-plot-h={PLOT_H}
              className="mt-2 block w-full"
            >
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
                <rect key={`t-${c.month}`} data-col-title="" x={(c.left / 100) * W} y={TOP} width={(c.width / 100) * W} height={PLOT_H} fill="transparent">
                  <title>{c.text}</title>
                </rect>
              ))}
              {nowText && (
                <text x={W - 4} y={12} textAnchor="end" fontSize="12" fontWeight="700" className="fill-foreground">
                  {nowText}
                </text>
              )}
              <text x={LEFT} y={H - 6} fontSize="11" className="fill-muted-foreground">
                {monthLabel(months[0].month, locale)}
              </text>
              <text x={W - 4} y={H - 6} textAnchor="end" fontSize="11" className="fill-muted-foreground">
                {currentLabel ?? monthLabel(months[last].month, locale)}
              </text>
            </svg>
          </TrendHover>
        </div>
      )}
      {footnote && <p className="mt-1 text-xs text-muted-foreground">{footnote}</p>}
    </section>
  );
}
