// Сторож: день недели из Intl не попадает в разметку, которую браузер оживляет.
//
// Движки пишут один язык по-разному. Сервер (Node, ICU 78) даёт русский короткий день «сб»,
// Safari и приложение для iPhone — «Сб»; в связке с датой у немецкого расходится запятая
// («So., 15. Nov.» ↔ «So. 15. Nov.»). Сервер отдал одно, браузер посчитал другое — React
// сообщает об ошибке гидрации и рисует страницу заново. 17.11.2026 так перерисовывалась карта
// KEPgeo в русском интерфейсе на iPhone; тот же вызов стоял ещё в восьми местах (доска туров,
// рабочее время, лист машин, календарь отсутствий, выбор даты).
//
// Правило: короткий день недели берут из своего справочника в `src/lib/i18n/datetime.ts`
// (`weekdayShortName`, `weekdayShortOfDay`, `weekdayShortAt`). `weekday:` в настройках Intl
// разрешён только файлам из списка ниже — у каждого причина, почему расхождения там не бывает.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(process.cwd(), "src");

/** Файл → почему в нём `weekday:` безопасен. Серверные компоненты браузер не пересчитывает. */
const ALLOWED: Record<string, string> = {
  "src/components/workshop/workshop-overview.tsx": "серверный компонент: строка даты в шапке обзора",
  "src/components/dashboard/fleet-dashboard.tsx": "серверный компонент: строка даты в шапке дашборда",
  "src/components/dashboard/employees-dashboard.tsx": "серверный компонент: строка даты в шапке дашборда",
  "src/components/dashboard/daily-chart.tsx": "серверный компонент: подпись столбика для экранного диктора",
  "src/lib/marktzugang/reminder-plan.ts": "не для экрана: разбор часа и дня недели в фиксированной локали en-GB",
};

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

const WEEKDAY_OPTION = /\bweekday:\s*["']/;

describe("день недели — из своего справочника, а не из Intl", () => {
  const hits = sources(SRC)
    .map((p) => ({ rel: relative(process.cwd(), p), text: readFileSync(p, "utf8") }))
    .filter((f) => WEEKDAY_OPTION.test(f.text));

  it("новых мест с `weekday:` в настройках Intl нет", () => {
    const fresh = hits.map((f) => f.rel).filter((rel) => !(rel in ALLOWED));
    expect(
      fresh,
      `День недели взят из Intl: ${fresh.join(", ")}.\n` +
        "Сервер и Safari пишут его по-разному («сб» ↔ «Сб»), и страница на iPhone перерисовывается заново.\n" +
        "Возьми weekdayShortOfDay / weekdayShortAt / weekdayShortName из src/lib/i18n/datetime.ts.",
    ).toEqual([]);
  });

  it("разрешённые файлы — серверные: директивы «use client» в них нет", () => {
    const client = hits.filter((f) => f.rel in ALLOWED && /^\s*["']use client["']/m.test(f.text)).map((f) => f.rel);
    expect(client, `Файл из списка исключений стал клиентским: ${client.join(", ")} — переведи его на справочник дней недели.`).toEqual([]);
  });

  it("в списке исключений нет лишних строк", () => {
    const stale = Object.keys(ALLOWED).filter((rel) => !hits.some((f) => f.rel === rel));
    expect(stale, `Исправлено — убери из списка: ${stale.join(", ")}`).toEqual([]);
  });
});
