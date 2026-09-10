# Ассистент: запрос к данным — план работ

> **Для исполнителя:** задачи идут по порядку, каждая заканчивается работающим и
> проверяемым результатом. Шаги отмечаются чекбоксами.

**Цель:** ассистент отвечает на вопросы, которых мы не предусмотрели, — считая по
данным организации, а не выбирая из сорока готовых инструментов.

**Устройство:** схема `ai` с представлениями-витринами, один инструмент
`run_query`, исполнение через `security definer`-функцию с лимитами. Права —
это список доступных витрин; закрытый модуль даёт явный отказ, а не пустоту.

**Спецификация:** `docs/superpowers/specs/2026-09-10-assistant-data-query-design.md`

## Общие ограничения

- Все девятнадцать витрин из таблицы спецификации (решение 10.09.2026).
- Ни одна витрина не содержит `tax_id`, `social_security_number`, `iban`,
  `health_insurance`, `children_count`, PIN топливных карт.
- Каждая витрина: `organization_id` в фильтре **внутри** представления плюс
  `ai_require_module('<модуль>')`, который бросает исключение, а не возвращает ноль строк.
- Запись через `run_query` невозможна: только `select`, только схема `ai`.
- Каталог витрин уходит в **кэшируемый** блок системной подсказки (стабилен для
  пользователя, меняется только при смене прав).
- Ответ ограничен: 200 строк, 4 секунды, 50 КБ JSON.
- Старые сорок инструментов остаются.

---

### Задача 1. Чистая логика шлюза

> **СДЕЛАНО** (10.09.2026)

Самое ответственное место во всей затее — поэтому первым и через тесты.

**Файлы:**
- Создать: `src/lib/assistant/sql-guard.ts`
- Тест: `src/lib/assistant/sql-guard.test.ts`

**Отдаёт наружу:**
```ts
export type GuardError =
  | { kind: "not_select" }
  | { kind: "multiple_statements" }
  | { kind: "forbidden_keyword"; word: string }
  | { kind: "unknown_relation"; relation: string }
  | { kind: "module_forbidden"; module: string }
  | { kind: "too_long" };

export function checkQuery(
  sql: string,
  allowed: ReadonlyMap<string, string>, // витрина → модуль, только доступные
  known: ReadonlyMap<string, string>,   // витрина → модуль, все существующие
): { ok: true; relations: string[] } | { ok: false; error: GuardError };
```

- [ ] **Шаг 1. Тесты.** Покрыть: одиночный `select`; `with … select`; регистр;
      точка с запятой в конце допустима, в середине — нет; `insert/update/delete/
      drop/alter/create/grant/copy/call/do/set/pg_/information_schema` отвергнуты
      в любом регистре; ссылка на `public.employees` — `unknown_relation`;
      ссылка на существующую, но закрытую витрину — `module_forbidden` с именем
      модуля; запрос длиннее 4000 символов; комментарий `--` не прячет
      запрещённое слово; `ai.fuel f join ai.vehicles v` даёт обе витрины.
- [ ] **Шаг 2.** Прогнать — падает на отсутствии модуля.
- [ ] **Шаг 3.** Реализовать. Отношения искать по `\bai\.([a-z_]+)`, предварительно
      вырезав строковые литералы и комментарии, иначе `'-- drop'` в тексте даст
      ложное срабатывание.
- [ ] **Шаг 4.** Прогнать — зелёные.
- [ ] **Шаг 5.** Проверить руками пять живых запросов из спецификации.

---

### Задача 2. Миграция: схема, функция, журнал

> **СДЕЛАНО** (10.09.2026)

**Файлы:**
- Создать: `supabase/migrations/<ts>_104_ai_query_layer.sql`

**Содержит:**
- `create schema if not exists ai;`
- `ai.require_module(p_module text) returns boolean` — `security definer`,
  `stable`; читает организацию из `current_setting('kepwise.ai_org')`, права —
  через `current_user_has_module`; при отсутствии права
  `raise exception using errcode = '42501', message = 'module_forbidden:' || p_module`.
- `public.ai_run_query(p_sql text, p_org uuid) returns jsonb` — `security definer`:
  проверка `current_user_is_active_member(p_org)`; `set local statement_timeout`;
  `set local kepwise.ai_org`; оборачивание в `select jsonb_agg(t) from (…) t`.
- `public.ai_query_log` — организация, пользователь, purpose, sql, строк,
  миллисекунды, ошибка. Только на добавление, `revoke update, delete`.
- Гранты: `usage` на схему `ai` роли `authenticated`, `select` на витрины.

- [ ] **Шаг 1.** Написать миграцию (без витрин — они в задачах 3–6).
- [ ] **Шаг 2.** `npm run db:reset` — применяется без ошибок.
- [ ] **Шаг 3.** Прогнать миграцию повторно — идемпотентна.
- [ ] **Шаг 4.** Проверить руками: `select public.ai_run_query('select 1 as x', '<org>')`.
- [ ] **Шаг 5.** Отдать `migration-guard`.

---

### Задача 3. Витрины: автопарк

> **СДЕЛАНО** (10.09.2026)

`ai.vehicles`, `ai.vehicle_documents`, `ai.handovers`, `ai.odometer` — модуль `fleet`.

Образец, по которому строятся все остальные:

```sql
create or replace view ai.vehicles as
select
  v.id, v.organization_id,
  v.fleet_number, v.plate_number, v.make, v.model, v.year,
  v.vehicle_class, v.fuel_type, v.status, v.current_odometer, v.tank_liters,
  e.full_name as driver, v.is_archived
from public.vehicles v
left join public.employees e on e.id = v.assigned_employee_id
where v.organization_id = current_setting('kepwise.ai_org')::uuid
  and ai.require_module('fleet');
```

- [ ] **Шаг 1.** Добавить четыре представления в миграцию 104.
- [ ] **Шаг 2.** `npm run db:reset`, `npm run seed`.
- [ ] **Шаг 3.** Проверить: под пользователем с `fleet` строки есть; под
      пользователем без `fleet` запрос падает с `module_forbidden:fleet`, а НЕ
      возвращает ноль строк.
- [ ] **Шаг 4.** Проверить изоляцию: под пользователем чужой организации — пусто.

---

### Задача 4. Витрины: топливо и мастерская

> **СДЕЛАНО** (10.09.2026)

`ai.fuel`, `ai.fuel_cards` (модуль `fuel`); `ai.repairs`, `ai.stock`,
`ai.equipment` (модуль `maintenance`).

`ai.fuel` считает километры и расход — модель не должна делать это сама:

```sql
create or replace view ai.fuel as
with base as (
  select f.organization_id, f.vehicle_id, f.period_month, f.liters, f.odometer,
         lag(f.odometer) over (partition by f.vehicle_id order by f.period_month) as prev_odometer
  from public.fuel_entries f
  where f.organization_id = current_setting('kepwise.ai_org')::uuid
)
select b.organization_id, v.plate_number, v.make, v.model,
       b.period_month as month, b.liters, b.odometer,
       (b.odometer - b.prev_odometer) as km,
       case when b.odometer > b.prev_odometer
            then round(b.liters * 100.0 / (b.odometer - b.prev_odometer), 1) end as l_per_100km
from base b
join public.vehicles v on v.id = b.vehicle_id
where ai.require_module('fuel');
```

- [ ] **Шаг 1.** Добавить пять представлений.
- [ ] **Шаг 2.** `db:reset` + `seed`.
- [ ] **Шаг 3.** Проверить на сиде: «самый экономичный Mercedes» даёт осмысленные
      цифры, а не `null` в расходе.
- [ ] **Шаг 4.** Убедиться, что `fuel_cards` не содержит PIN.

---

### Задача 5. Витрины: кадры и график

> **СДЕЛАНО** (10.09.2026)

`ai.employees` (модуль `hr`); `ai.absences`, `ai.vacation_balance`, `ai.tours`
(модуль `scheduling`).

`ai.absences` обязана содержать **число дней** и год, иначе «кто не был в
отпуске» снова не отвечается. `ai.employees` — без кадровых номеров, IBAN,
больничной кассы и числа детей.

- [ ] **Шаг 1.** Добавить четыре представления.
- [ ] **Шаг 2.** `db:reset` + `seed`.
- [ ] **Шаг 3.** Проверить контрольный вопрос: сотрудники, у которых в этом году
      ноль дней отпуска, — в выборке ЕСТЬ (иначе вопрос «кто не был» неразрешим).
- [ ] **Шаг 4.** Проверить, что запретных колонок в `ai.employees` нет:
      `select * from ai.employees limit 1` не содержит `tax_id` и соседей.

---

### Задача 6. Витрины: остальное

> **СДЕЛАНО** (10.09.2026)

`ai.inspections`, `ai.damages` (`inspection`); `ai.complaints` (`claims`);
`ai.policies`, `ai.premiums` (`insurance`); `ai.marktzugang` (`compliance`).

`ai.premiums` содержит сумму в год — приведение периодичности делает база.

- [ ] **Шаг 1.** Добавить шесть представлений.
- [ ] **Шаг 2.** `db:reset` + `seed`, проверить каждую выборкой.
- [ ] **Шаг 3.** Свести список: девятнадцать витрин, у каждой модуль и проверка.

---

### Задача 7. Каталог витрин для подсказки

> **СДЕЛАНО** (10.09.2026)

**Файлы:**
- Создать: `src/lib/assistant/datasets.ts`, `src/lib/assistant/datasets.test.ts`

**Отдаёт наружу:**
```ts
export interface Dataset {
  name: string;          // "ai.fuel"
  module: ModuleKey;
  purpose: string;       // одна строка
  columns: string;       // "plate_number text, month date, liters numeric, l_per_100km numeric"
}
export const DATASETS: Dataset[];
export function datasetsFor(access: ModuleAccess, adminBypass: boolean): Dataset[];
export function catalogText(available: Dataset[], closedModules: string[]): string;
```

- [ ] **Шаг 1. Тесты.** Каталог содержит только доступные витрины; закрытые
      модули перечислены **по названию** отдельной строкой; у админа доступны все;
      текст каталога не содержит имён закрытых витрин; список витрин совпадает с
      тем, что реально создано в миграции (сверка по списку имён).
- [ ] **Шаг 2.** Прогнать — падает.
- [ ] **Шаг 3.** Реализовать.
- [ ] **Шаг 4.** Прогнать — зелёные.

---

### Задача 8. Инструмент `run_query`

> **СДЕЛАНО** (10.09.2026)

**Файлы:**
- Изменить: `src/lib/assistant/tools.ts`, `src/lib/assistant/execute.ts`

Инструмент: `{ sql: string, purpose: string }`, модуль — особый (доступен всем,
кто вообще имеет чат), режим `read`.

Порядок в `execute.ts`: `checkQuery` → RPC `ai_run_query` → обрезка ответа →
запись в `ai_query_log`. Ошибки возвращаются модели структурой, а не текстом:
`{ error: "module_forbidden", module: "insurance" }`, `{ error: "sql_error",
message }`, `{ error: "too_much", hint }`.

- [ ] **Шаг 1.** Тест: закрытый модуль даёт `module_forbidden` с именем; ошибка
      базы возвращается модели, а не роняет ответ; превышение объёма даёт `too_much`.
- [ ] **Шаг 2.** Прогнать — падает.
- [ ] **Шаг 3.** Реализовать.
- [ ] **Шаг 4.** Прогнать — зелёные. Ограничить три повтора внутри одного ответа.

---

### Задача 9. Подсказка

> **СДЕЛАНО** (10.09.2026)

**Файлы:**
- Изменить: `src/lib/assistant/prompt.ts`, `src/app/api/assistant/route.ts`

Каталог и правила уходят в **кэшируемый** блок. Правила: только чтение; при
ошибке переписать запрос; для частых вопросов брать готовый инструмент; если
раздел закрыт — сказать об этом прямо и назвать раздел, а не «я не знаю».

- [ ] **Шаг 1.** Вставить каталог в кэшируемый блок, не в `volatileContext`.
- [ ] **Шаг 2.** Дописать правила.
- [ ] **Шаг 3.** Проверить, что кэш не сломан: два запроса подряд от одного
      пользователя дают попадание в кэш (по расходу токенов).

---

### Задача 10. «Показать, как посчитано»

> **СДЕЛАНО** (10.09.2026)

**Файлы:**
- Изменить: компонент чата ассистента

Свёрнутый блок под ответом: запрос и таблица результата. Раскрывается нажатием.

- [ ] **Шаг 1.** Отдавать `sql` и первые строки результата вместе с ответом.
- [ ] **Шаг 2.** Свёрнутый блок в чате, i18n ×6.
- [ ] **Шаг 3.** Визуальная проверка на телефонной ширине: блок не ломает окошко.

---

### Задача 11. Проверка

> **ПОЧТИ ГОТОВО** (10.09.2026): security-guard и migration-guard прошли, все
> находки закрыты миграциями 111 и 112 и воспроизведены до/после — платформенный
> админ больше не читает больничные клиента (было 1 строка, стало 0), обход
> белого списка кавычками (`"net".wake()`, `"public".employees`) отвергается,
> ложные отказы на алиасах и CTE ушли. Остался один хвост: живая проверка на
> настоящей модели — она тратит токены и ключ, запускать по слову пользователя.

- [ ] **Шаг 1.** `security-guard` на `execute.ts` и шлюз.
- [ ] **Шаг 2.** `migration-guard` на итоговую миграцию.
- [ ] **Шаг 3.** Живая проверка на демо-данных, пять вопросов:
      «какой Mercedes самый экономичный», «кто не был в отпуске в этом году»,
      «сколько ушло на ремонты этой машины за год», «у кого расход выше нормы»,
      и один вопрос к **закрытому** модулю — ответ должен назвать раздел.
- [ ] **Шаг 4.** `npm run lint`, `npm run test:run`, `npm run build`.
