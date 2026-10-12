// Таблица «Численности персонала» на экране — тот же лист, что уходит в файл
// (sheet.ts): «Jahr/Monat · Jan…Dez · Durchschnitt», десять строк, итоги жирным,
// «x» — месяцы до первого приёма, пусто — месяцы впереди. Серверный компонент.
// На телефоне таблица прокручивается вбок, названия строк стоят на месте.
import { formatNumber } from "@/lib/i18n/datetime";
import { t, type Locale } from "@/lib/i18n/messages";
import { HEADCOUNT_ROWS, type HeadcountRow, type HeadcountYear } from "@/lib/reports/headcount/model";
import { HEADCOUNT_ROW_KEYS, monthNames } from "@/lib/reports/headcount/sheet";

const BOLD_ROWS = new Set<HeadcountRow>(["total", "fullTime", "partTime"]);

export function HeadcountTable({ year, locale }: { year: HeadcountYear; locale: Locale }) {
  const months = monthNames(locale);
  return (
    <div className="overflow-x-auto rounded-2xl bg-card shadow-sm">
      <table className="w-full border-collapse text-sm tabular-nums">
        <thead>
          <tr className="border-b border-border text-xs text-muted-foreground">
            <th scope="col" className="sticky left-0 z-10 bg-[var(--card)] px-3 py-2 text-left font-semibold">
              {year.year}
            </th>
            {months.map((m) => (
              <th key={m} scope="col" className="px-2 py-2 text-right font-medium">
                {m}
              </th>
            ))}
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              {t(locale, "rptHcAverage")}
            </th>
          </tr>
        </thead>
        <tbody>
          {HEADCOUNT_ROWS.map((row) => {
            const bold = BOLD_ROWS.has(row);
            return (
              <tr key={row} className={`border-b border-border last:border-b-0${bold ? " font-semibold" : ""}`}>
                <th
                  scope="row"
                  className={`sticky left-0 z-10 whitespace-nowrap bg-[var(--card)] px-3 py-2 text-left ${bold ? "font-semibold" : "font-normal"}`}
                >
                  {t(locale, HEADCOUNT_ROW_KEYS[row])}
                </th>
                {year.months.map((m, i) => (
                  <td key={i} className={`px-2 py-2 text-right${m === "x" ? " text-muted-foreground" : ""}`}>
                    {m === null ? "" : m === "x" ? "x" : m[row]}
                  </td>
                ))}
                <td className="px-3 py-2 text-right">{year.average ? formatNumber(year.average[row], locale, 2) : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
