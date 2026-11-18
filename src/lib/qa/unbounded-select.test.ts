// Сторож против выборки растущей таблицы без границы.
//
// PostgREST отдаёт не больше тысячи строк (`max_rows = 1000`) — со статусом 200
// и без ошибки. Код, который читает «все отпуска организации» без `range`,
// получает первую тысячу и считает, что получил всё. Первый прогон 11.09
// подтвердил это дважды: выгрузка отпусков теряла отпуска 290 сотрудников из
// 322 и завышала остаток на 7 дней; остаток склада считался по обрезанному
// журналу и давал три разных числа для одной позиции.
//
// Растущие таблицы — те, куда строки только прибавляются со временем. Выборка
// по ним обязана быть ограничена: `.range()`, `.limit()`, точечный `.single()`,
// или счётчик `head: true`. Образец постраничного чтения —
// `src/lib/actions/import-archive.ts` (`PAGE = 500`).
//
// Как и сторож UTC-дат, этот не требует нуля сразу: долг зафиксирован в
// `qa/unbounded-select-debt.txt`, расти ему нельзя.

import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";

/** Таблицы, у которых нет естественного потолка строк на организацию. */
const GROWING = [
  "leaves", "sick_leaves", "fuel_entries", "workshop_movements", "workshop_lot_takes", "audit_log",
  "vehicle_odometer_entries", "vehicle_status_events", "employee_documents",
  "vehicle_documents", "import_row_snapshots", "ai_query_log", "complaints",
  "repairs", "vehicle_inspections", "vehicle_handovers", "workshop_equipment_checks",
  "notifications", "insurance_premiums", "fuel_card_handovers", "employment_periods",
  "tour_plan_entries",
  // Заправки из выписок провайдера (151): сотни строк в месяц на фирму.
  "fuel_transactions",
  // Растут по строке в сутки (142) и по событию на клик (130/131): потолок в
  // тысячу строк PostgREST достигается тихо, со статусом 200.
  "organization_vehicle_days", "usage_events", "presence_samples", "perf_samples",
  "health_samples",
  // Годовой инструктаж (153): улика append-only на каждого сотрудника на
  // каждый инструктаж каждый год — растёт без потолка на организацию.
  "staff_briefings", "staff_briefing_participants",
  // Штрафы (162): письма приходят месяцами, потолок в тысячу строк достигается тихо.
  "fines",
  // ДТП (164): на большом парке это десятки строк в год, но живут они годами и
  // потолка на организацию у них нет — тот же случай, что у штрафов.
  "accidents",
  // Журнал команд KEPgeo (183): строка на каждую команду, append-only, без
  // потолка; экран журнала (26.09) читает его — только с `.limit`.
  "kepgeo_command_log",
  // Чат фирмы (202): сотни сообщений в день у фирмы на 60 человек, хранится год.
  // Лента — только страницами по курсору с `.limit()`, никакого readAll.
  "company_chat_messages", "company_chat_attachments", "company_chat_message_events", "company_chat_reactions",
  // Отпуск по годам (214): строка на сотрудника на год — на фирме в 60 человек
  // за 17 лет тысяча строк, и /scheduling читает их на всю организацию.
  "employee_vacation_years",
  // Отметки дня машины (217): append-only, строка на каждую правку дня — без потолка.
  "vehicle_day_marks",
  // «Инвентарь» (223): вещи фирмы копятся годами (списанные хранятся 10 лет),
  // журнал вещи и строки/отметки пересчётов только дописываются.
  "inventory_items", "inventory_events", "inventory_count_lines", "inventory_count_entries",
  // Аудит топлива: находки копятся с каждой выпиской и не удаляются (158), журнал месяца
  // append-only на 10 лет (250) — по событию на каждую пометку, закрытие и открытие.
  "fuel_audit_findings", "fuel_audit_month_events",
  // Дни курьеров FLEX (245): строка на курьера в день плюс строка на каждую правку, append-only.
  "courier_day_entries",
  // Warenschaden (267): требования GLS копятся годами (месяцы сверяются с выпиской), лента —
  // append-only, по строке на каждый шаг поиска.
  "warenschaden_claims", "warenschaden_comments",
  // Digitaler Fahrzeugschein (283): журнал append-only на 10 лет — события оригинала и копий
  // по каждой машине, плюс системные отзывы при смене телефона по всему парку.
  "vehicle_dfz_events",
  // Вызовы ИИ: строка на каждый вызов, при лимите 1500 в месяц разбивка по аккаунтам
  // (17.11.2026) обрезалась на тысяче и не сходилась с итогом.
  "ai_usage_events",
  // Точки отсчёта регламента ТО (143): строка на пару «машина × пункт» — 100 машин на 10 пунктов
  // дают тысячу. Лента напоминаний читала их одним запросом и теряла просроченные пункты (17.11.2026).
  "vehicle_service_points",
];

const BOUNDED = /\.(range|limit|single|maybeSingle)\(|head:\s*true/;

function unboundedSelects(): string[] {
  const files = execSync(`grep -rl --include=*.ts --include=*.tsx -E '\\.from\\("(${GROWING.join("|")})"\\)' src || true`, {
    encoding: "utf8",
  })
    .split("\n")
    .filter((f) => f && !f.includes(".test."));
  const hits: string[] = [];
  const seen = new Map<string, number>();
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    // Цепочка до ближайшего `;` ИЛИ следующего `.from(`: внутри `Promise.all([...])`
    // до `;` лежат все запросы блока, и по первому решалась судьба всех — 40
    // выборок оставались невидимыми (вторая волна 11.09).
    for (const m of src.matchAll(/\.from\(\s*"([a-z_]+)"\s*\)((?:(?!\.from\()[\s\S])*?)(?=;|\.from\()/g)) {
      const [, table, chain] = m;
      if (!GROWING.includes(table)) continue;
      if (!/\.select\(/.test(chain)) continue; // без select — не выборка
      // Запись с возвратом (`.update(...).select("id")`) — тоже не выборка:
      // `.select` здесь возвращает затронутые строки, а не читает таблицу.
      if (/\.(insert|update|delete|upsert)\(/.test(chain)) continue;
      if (BOUNDED.test(chain)) continue;
      // Без номера строки: правка выше по файлу сдвигала бы номера, и долг
      // выглядел бы новыми находками. Файл + таблица + порядковый номер.
      const n = (seen.get(`${file}:${table}`) ?? 0) + 1;
      seen.set(`${file}:${table}`, n);
      hits.push(`${file}:${table}#${n}`);
    }
  }
  return hits.sort();
}

const debt = readFileSync("qa/unbounded-select-debt.txt", "utf8")
  .split("\n").map((l) => l.trim()).filter(Boolean).sort();

describe("выборка растущей таблицы ограничена", () => {
  it("новых выборок без границы не появилось", () => {
    const added = unboundedSelects().filter((h) => !debt.includes(h));
    expect(
      added,
      `Выборка растущей таблицы без range/limit: PostgREST молча отдаст первую тысячу строк.\n` +
        `Образец постраничного чтения — src/lib/actions/import-archive.ts (PAGE = 500).\n` +
        `Новые места:\n${added.join("\n")}`,
    ).toEqual([]);
  });

  it("список долга не устарел", () => {
    const current = unboundedSelects();
    const stale = debt.filter((d) => !current.includes(d));
    expect(stale, `Убери из qa/unbounded-select-debt.txt:\n${stale.join("\n")}`).toEqual([]);
  });
});
