# Аудит топлива, фазы 4–6 — план реализации

> **Для агентов:** выполнять через `superpowers:subagent-driven-development`, задача за задачей.

**Цель:** перепробег по турам (K), сравнение машины со своей группой (A11), экран
«Аналитика» и три выгрузки наружу.

**Спек:** `docs/superpowers/specs/2026-09-15-fuel-audit-design.md` — § 4.4, § 4.5, § 5.5–5.7,
§ 7 экран 3, § 10 и решения владельца § 3, в том числе 42–56, принятые 20.09 после прогулки.
**Предыдущий план (фазы 2–3):** `docs/superpowers/plans/2026-09-20-fuel-audit-phases-2-3.md`.

## Общие ограничения

Действуют для КАЖДОЙ задачи:

- Мультиарендность, RLS через set-returning хелперы, гард в action — как в фазах 2–3.
- Растущие таблицы — только `readAll` с `.order()` и `.range()`. Сторож
  `src/lib/qa/unbounded-select.test.ts`.
- Записи проверять по `.select("id")`; ошибки — `ActionError` с кодом.
- Даты: `todayIn(tz)` на сервере, `localToday()` в формах, `localToUtcIso` для моментов.
- Код правила человеку не показывается (решения 24, 35): у правила есть имя в словаре.
- i18n — `npm run i18n:add` во все 6 локалей, ПОСЛЕДОВАТЕЛЬНО, одной пачкой в конце задачи;
  немецкий на «ты», заглавные `Ihr/Ihre/Ihnen` запрещены, `docs/i18n-glossary.md` обязателен.
- Пороги `km_tolerance_percent`, `group_min_size`, `rule_weights` УЖЕ заведены (158, код,
  форма, словарь) — их только читать.
- Справочник ассистента `src/lib/assistant/app-guide.ts` правится тем же коммитом, что и
  поведение; новый экран без строки там роняет `app-guide.test.ts` после `npm run qa:map`.
- Коммитов и git-команд агенты не делают — коммитит контроллер.

---

## Задача 1: Миграция 159 — норма тура, маршрут сотрудника, права

**Файлы:** создать `supabase/migrations/20260920120000_159_tour_km_and_routes.sql`;
изменить `src/types/database.ts` (`Tour`, `Employee`).

1. `tours`: `km_norm integer check (km_norm is null or (km_norm > 0 and km_norm <= 2000))`
   — километры круга депо→район→депо за день.
2. `employees`: `route_type text check (route_type is null or route_type in ('via_depot','direct_home'))`,
   `extra_km integer check (extra_km is null or (extra_km >= 0 and extra_km <= 500))`.
   Ноль — законное значение (решение 49), поэтому `>= 0`, а не `> 0`.
3. Права (решение 42): `drop policy if exists` + пересоздать select у `tours` и
   `tour_plan_entries`, добавив `module_org_ids('fuel')` к тому, что там уже есть.
   **Тексты действующих политик снять из базы** (`pg_policy`), чтобы не потерять `fleet`
   у одной и `scheduling` у другой.

- [ ] Шаги: прочитать действующие политики → написать миграцию (шапка называет решения 42, 43,
      49) → агент `migration-guard` → `npm run db:reset` + kong + `npm run seed` → типы →
      `npx tsc --noEmit` → проверить права запросом под ролью только с `fuel`.

---

## Задача 2: «Кто вёл тур в этот день» и загрузка периода

**Файлы:** изменить `src/lib/tourenplanung/board.ts` (экспорт), `src/lib/tourenplanung/load.ts`;
создать `src/lib/tourenplanung/period.ts` + тест.

Сейчас ответ «водитель тура на день» заперт в `driverOfTourDay` внутри `buildBoard`, а
`loadWeek` жёстко берёт `is_active = true` и читает туры без постраничности.

```ts
/** Кто фактически вёл тур в этот день: замены, FLEX, отпуска — по доске, а не заново. */
export function driverOfTourOnDay(board: Board, tourId: string, day: string): string | null;

/** Дни периода с эффективным водителем каждого тура. Окно — любое, не только неделя. */
export async function loadTourDays(
  supabase: Db, orgId: string, from: string, to: string, today: string,
): Promise<{ day: string; tourId: string; employeeId: string | null }[]>;
```

Требования: архивные туры за прошедшие дни ВХОДЯТ (решение 51) — снять `is_active = true`
для исторических дат; выборка туров постраничная; правила замен/FLEX/отпусков не
дублировать — только через `buildBoard`.

**Тесты:** замена в среду отдаёт заменяющего, а не Stammfahrer; FLEX-водитель; день отпуска —
`null`; архивный тур за прошлый месяц виден; период в 31 день грузится одним вызовом.

---

## Задача 3: Статистика (чистая)

**Файлы:** создать `src/lib/stats/quantiles.ts` + тест. Ни одной такой функции в проекте нет.

```ts
export function median(values: readonly number[]): number | null;
export function quartiles(values: readonly number[]): { q1: number; q3: number; iqr: number } | null;
/** Верхняя граница выброса: Q3 + 1.5·IQR (§ 5.5). */
export function outlierBound(values: readonly number[]): number | null;
```

**Тесты:** чётное и нечётное число значений; один элемент; пустой список → `null`;
значения не сортированы на входе; одинаковые значения дают IQR 0 и границу, равную им.

---

## Задача 4: Ожидаемый пробег и правило K

**Файлы:** создать `src/lib/fuel-audit/expected-km.ts` + тест; изменить
`src/lib/fuel-audit/rules.ts` (ветка K), `findings-query.ts` (имя и фраза).

```ts
export type DriverDay = { day: string; employeeId: string | null; tourKmNorm: number | null; extraKm: number | null };
export type ExpectedKm = {
  km: number;                       // сумма по дням
  days: number;                     // дней, попавших в расчёт
  skipped: number;                  // дней без нормы или без extra_km
  byDriver: { employeeId: string; days: number; km: number }[];  // раскладка (решение 43)
};
export function expectedKm(days: readonly DriverDay[]): ExpectedKm | null;
```

День считается только когда есть И норма тура, И `extra_km` водителя (§ 5.7); иначе день в
`skipped`, и если таких дней большинство — правило молчит.

**Правило K** (`rules.ts`): факт км за половину — из `consumptionForPeriod(...).km`, и ТОЛЬКО
если обе границы закрыты реальными точками (решение 52; `estimated: true` → в находку не
идём). Срабатывает при `факт > ожидание × (1 + kmTolerancePercent/100)`. Объект —
машина+половина, `dedupeKey` `K:veh:<id>:<half>`, в `details` — факт, ожидание, процент,
число дней и раскладка по водителям.

**Тесты:** срабатывает на границе и не срабатывает на цент ниже; день без нормы не считается;
оценочный факт км находки не даёт; раскладка складывается в общий километраж.

---

## Задача 5: Группы машин и правило A11

**Файлы:** создать `src/lib/fuel-audit/groups.ts` + тест; изменить `rules.ts` (ветка A11),
`findings-query.ts`.

Ключ группы: нормализованные `make`+`model` (через `normalizeMakeModel`), `vehicle_type`,
локация (организация машины), тип маршрута эффективного водителя. Для каждой группы за
период — медиана и граница `Q3 + 1.5·IQR` (задача 3). Машины с находкой P в расчёт не идут;
с оценочным расходом — идут (§ 5.5).

Группа меньше `groupMinSize` → запасное правило: тот же период ПРОШЛОГО ГОДА × 1,2
(решение 53). Прошлого года нет → правило молчит.

**Тесты:** группа из четырёх, один выброс; группа из трёх → фолбэк; нет прошлого года →
молчание; машина с находкой P исключена; электро и дизель не попадают в одну группу.

---

## Задача 6: Пересчёт K и A11

**Файлы:** изменить `src/lib/fuel-audit/findings-server.ts`; точки вызова из решения 44 —
`src/lib/actions/scheduling.ts`, `src/lib/actions/tour-plan.ts` (или как называется),
`src/lib/actions/personnel.ts`, `src/lib/actions/import.ts`, `import-archive.ts`.

Контекст правил дополняется турами, днями водителей (задача 2), `route_type`/`extra_km`,
группировочными колонками машин. **K считается только за текущую и предыдущую половину**
(решение 45) — независимо от того, какие половины просит вызывающий.

Пересчёт зовётся служебным ключом ПОСЛЕ гарда чужого модуля (решение 44), «выстрелил и
забыл», половинами затронутых дат.

---

## Задача 7: Туры в «Операции» + массовый ввод норм

**Файлы:** создать `src/app/(app)/daily/tours/page.tsx` и компонент массового ввода;
изменить `src/app/(app)/daily/page.tsx`, `src/app/(app)/employees/page.tsx` (убрать
`TourManager`), `src/components/personnel/tour-manager.tsx` (перенести), `src/lib/tours/query.ts`
(`select("*")` → явные колонки + `km_norm`), `AGENTS.md`, `src/lib/assistant/app-guide.ts`.

Экран открыт `scheduling: edit` ИЛИ `hr: edit` (решение 50) — право не меняется. Назначение
тура на человека ОСТАЁТСЯ в карточке сотрудника. Нормы вводятся таблицей «тур — норма» и
сохраняются разом (решение 48), как обход одометра: пустое поле — пропуск, не ноль.

В `AGENTS.md` правится правило «туры создаются и назначаются только в „Сотрудниках“»:
создание и нормы — в «Операциях», назначение — в карточке.

---

## Задача 8: Блок «Маршрут» в карточке сотрудника + импорт

**Файлы:** изменить `src/app/(app)/employees/[id]/page.tsx`, форму сотрудника,
`src/lib/actions/personnel.ts`, и весь круг импорта: `template-schema.ts`, `schema.ts`,
`insert-values.ts`, `export-rows.ts`, `clearing.ts`, `actions/import.ts`.

`route_type` — выбор из двух значений с понятными подписями (через депо / сразу домой),
`extra_km` — число. Пустая ячейка файла СТИРАЕТ, `0` — законный ноль (решение 49): оба поля
обязаны попасть в `CLEARS`. Сторож `template-schema.test.ts` перечисляет колонки — обновить
осознанно.

---

## Задача 9: Станции и экран «Аналитика»

**Файлы:** создать `src/lib/fuel-audit/by-station.ts` + тест, `src/app/(app)/fuel/analytics/page.tsx`
+ `loading.tsx`, компоненты; изменить `src/app/(app)/cards/page.tsx` (пункт хаба).

Экран: период + сравнение (предыдущий / год назад, `previousPeriod`/`sameLastYear` уже есть);
KPI с дельтами; вкладки групп (модель, тип машины, тип маршрута) — БЕЗ вкладки «площадка»
(решение 46), и на экране написано, что цифры по этой локации; полосы медиан с раскрытием в
машины; «Динамика» по полумесяцам за год; «Станции» — литры, заправок, средняя нетто-цена.
Нет периода сравнения — дельта НЕ показывается, вместо неё строка с действием (решение 56).
Блок «почему сравнивать не с чем» (решение 53).

---

## Задача 10: Выгрузки фазы 6

**Файлы:** создать общий экран выбора (`src/app/(app)/reports/fuel/page.tsx` или аналог) и
маршруты `src/app/api/fuel/audit/export`, `src/app/api/fuel/groups/export`; изменить
`src/lib/reports/registry.ts`, `src/lib/fuel-audit/export-rows.ts`.

Три строки реестра ведут на общий экран «период + формат + язык» (решение 54). Галочка
«Имена водителей», по умолчанию снятая (решение 47) — без неё «Водитель 1…N» и метка карты
без держателя. В «Заправках» добавить колонку «аннулирована» с причиной и отдельный итог
аннулированного (решение 55). Все маршруты — через `beginReportExport`.

---

## Финал

- [ ] `integration-seams` по стыкам задач.
- [ ] `npm run lint`, `npm run test:run`, `npm run build`, `npm run qa:map`.
- [ ] Живой обход прод-сборкой под обычным сотрудником и под `fuel: view`.
- [ ] Заметка «Что нового» — на все фазы сразу, перед выпуском.
