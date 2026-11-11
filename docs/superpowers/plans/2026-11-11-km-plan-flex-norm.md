# План километров: тур на реальной машине и норма без тура — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** План машины в находке о пробеге (правило K) считается по туру, который реально ехал на этой машине, а у машины курьера без тура в рабочий день появляется примерная норма километров локации, которую правят на экране «Туры».

**Architecture:** Новая таблица `tour_settings` (миграция 286, одна строка на локацию) хранит `flex_km_norm`. Чистый модуль `src/lib/fuel-audit/plan-attribution.ts` по журналу закреплений решает, какой машине принадлежит каждый тур-день и в какие дни машине кладётся норма без тура; пересчёт находок (`findings-server.ts`) только читает входы (доска плана, люди, отсутствия, отметки листа курьеров, настройки) и зовёт его. Норма и число дней по ней едут в `details` находки и в фразу карточки; сохранение нормы — server action по образцу `saveTourNorms` с журналом аудита и пересчётом двух незакрытых месяцев.

**Tech Stack:** Next.js (App Router, server actions), Supabase/PostgREST + RLS, TypeScript, Vitest + Testing Library (jsdom), Tailwind.

**Spec:** `docs/superpowers/specs/2026-11-11-km-plan-flex-norm-design.md` (прогулка пройдена 11.11). Реестр: `docs/OPEN.md`, пункты 6 и 31. Ветка `feat/fuel-audit-month-summary` — тот же выпуск, что «Итог месяца»; файлы итога месяца (`src/lib/fuel-audit/month-summary*`, `src/components/fuel-audit/month/`, `src/lib/actions/fuel-month.ts`) этот план не трогает.

## Global Constraints

- Норма без тура — целое от 1 до 2000 или пусто (тот же потолок, что у `tours.km_norm`, миграция 159); пусто — всё как сейчас.
- Один тур-день считается не больше чем одной машине.
- Машина водителя в день — обратный ответ к `driverOfVehicleOnDay`; водитель назван у нескольких машин — закрепление с самым поздним началом, при равенстве меньший id машины.
- Тур приписывается: (1) машине того, кто вёл тур в этот день; (2) у него машины нет — машине штатного водителя тура, если штатный в этот день работает в локации и это другой человек; (3) иначе никому. Тур никто не вёл — никому.
- Норма кладётся в день, когда: день рабочий по неделе локации машины и не праздник; машине не приписан ни один тур; водитель машины назван отрезком журнала с известным началом (не запасной ответ и не «с начала времён»); он `is_driver`, принят и не уволен (`placeable`); нет отпуска и больничного; в листе курьеров нет `frei` и `other_place`; машина в этот день не `in_maintenance` и не `out_of_service`. `is_flex` не участвует.
- За день по норме план равен норме; «километры вне тура» не прибавляются.
- В `details` находки K — `flexDays` и `flexNorm` (только когда `flexDays > 0`).
- Норма берётся локации МАШИНЫ; рабочая неделя и праздники — тоже её; люди, отсутствия и отметки — по всей компании.
- Пересчёт после сохранения нормы — текущий и предыдущий месяцы (`currentAndPreviousHalves`), служебным ключом, как `saveTourNorms`; закрытые месяцы не трогаются.
- Права: читают `tour_settings` те, кто читает туры (`fleet`, `scheduling`, `fuel`, `hr`); пишут — `scheduling: edit` или `hr: edit`; удаления нет (`revoke`); аудит топлива читает служебным ключом.
- Строка нормы — не тур: доска, кандидаты, импорт и выгрузка туров, отчёты и PDF по турам, ассистентский список туров её не видят.
- Ключи словаря — только `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`, немецкий — якорь по `docs/i18n-glossary.md` (`Standort` — локация, `Krankmeldung` — больничный); тон «ты».
- Ошибки server action — `ActionError` или код в результате, не `throw new Error`; даты — `dateIn`/`todayIn`, не `toISOString().slice(0, 10)` от «сейчас».
- Локальный стек общий: `npm run db:reset` и `npm run seed` НЕ запускать; миграцию — только точечным `psql` (Task 1). Не пушить.
- Коммит — списком файлов (`git add <файлы>`, никогда `git add -A`), сообщение кончается строкой `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

## Review Focus

1. **Подменный на машине заболевшего или ушедшего в отпуск штатного** — день идёт плану машины штатного, а не теряется: тесты Task 5 («подменный без машины — машина штатного») и Task 7 (сценарий недели).
2. **Человек в журнале на двух машинах в один день** — тур и норма достаются одной машине: Task 5 (тай-брейк `vehicleOfDriver`), Task 6 (`isMainVehicle`), Task 7 (сценарий).
3. **Курьер в день Frei, «в другом месте», в отпуске, на больничном, машина в ремонте** — нормы нет (завышенный план прячет перепробег): Task 6 по каждому условию, Task 7 (ремонт через журнал статусов).
4. **Таблица нормы не читается** (облако до миграции, сбой чтения) — пересчёт находок идёт дальше, норма молчит: Task 7 (`flexNormMap` на ошибке — пустая карта), Task 8 (мягкое чтение, сторож).
5. **Сбой чтения отпусков, больничных или листа курьеров** — правило K молчит, а не кладёт норму в больной день: Task 4 (`loadPlanContext` бросает исключение с именем таблицы).

---

## Карта файлов

| Файл | Что | Задачи |
|---|---|---|
| `supabase/migrations/20261111120000_286_tour_settings.sql` | таблица, RLS, триггеры | 1 |
| `src/types/database.ts` | `TourSettings` | 1 |
| `src/lib/fleet/driver-at.ts` (+ тест) | `pickVehicleDriverOnDay`, `VehicleDriverPick` | 2 |
| `src/lib/fuel-audit/expected-km.ts`, `month-km.ts` (+ тесты) | признак `flex`, `flexDays`/`flexNorm` | 3 |
| `src/lib/tourenplanung/period.ts` (+ тест) | `stammId`, `PlanContext`, `loadPlanContext`, `mergePlanContexts` | 4 |
| `src/lib/fuel-audit/plan-attribution.ts` (+ тест, новый) | чистая приписка тур-дней и нормы | 5, 6, 7 |
| `src/lib/fuel-audit/findings-server.ts` (+ тест), `company-wide-seams.guard.test.ts` | проводка | 8 |
| `src/lib/fuel-audit/findings-query.ts`, `audit-export-rows.ts` (+ тесты) | фраза карточки и выгрузки | 9 |
| `src/components/fuel-audit/finding-list.tsx`, `src/app/(app)/fuel/audit/[month]/page.tsx` | вторая строка карточки | 10 |
| `src/lib/tours/norm-input.ts` (+ тест, новый), `src/lib/actions/scheduling.ts`, `src/lib/actions/scheduling-flex-norm.test.ts` (новый), `src/lib/tours/query.ts` | разбор числа, действие, чтение | 11 |
| `src/components/tours/flex-norm-row.tsx` (+ тест, новый), `tour-manager.tsx`, `src/app/(app)/daily/tours/page.tsx` | строка на экране «Туры» | 12 |
| `scripts/seed-pilot.ts` | норма пилотной локации | 13 |
| `src/lib/assistant/app-guide.ts` | справочник | 8, 12 |
| `src/lib/i18n/messages.ts` | 5 ключей | 9, 12 |

---

### Task 1: Миграция 286 `tour_settings` и тип

**Files:**
- Create: `supabase/migrations/20261111120000_286_tour_settings.sql`
- Modify: `src/types/database.ts` (рядом с `export interface Tour`, стр. ~229)
- Modify: `qa/map.json` (генерируется `npm run qa:map`)

**Interfaces:**
- Consumes: хелперы прав `public.member_org_ids()`, `public.module_org_ids(text)`, `public.edit_org_ids(text)` (116, на `verified_uid` с 197), `public.verified_uid()` (197), `public.set_updated_at()`, `public.guard_org_change()` (194).
- Produces: таблица `public.tour_settings (organization_id uuid pk, flex_km_norm integer null 1..2000, updated_at, updated_by)`; тип
  ```ts
  export interface TourSettings { organization_id: string; flex_km_norm: number | null; updated_at: string; updated_by: string | null }
  ```

Номер выбран сверкой 11.11: `git fetch origin`, затем последняя миграция на каждой удалённой ветке (`git branch -r`, 11 веток) и на каждой локальной — максимум везде `20261108120100_285_ai_absences_parental.sql` (`origin/main`, `feat/windows-desktop`, `feat/android-play`, `feat/desktop-macos`, `feat/showcase-landing`, эта ветка); `supabase/CLOUD.md` — облако применено по 285. Свободен **286**. Перед созданием файла повторить сверку теми же командами; номер занят — взять следующий и переименовать во всём плане.

- [ ] **Step 1: Повторить сверку номера**

Run:
```bash
git fetch origin && for b in $(git branch -r | grep -v HEAD); do echo "$b $(git ls-tree -r --name-only $b supabase/migrations | tail -1)"; done; ls supabase/migrations | tail -1
```
Expected: ни одной строки с `_286_` или выше.

- [ ] **Step 2: Написать миграцию (полный текст)**

```sql
-- supabase/migrations/20261111120000_286_tour_settings.sql
-- 286. Настройки туров локации: примерная норма километров в день для курьера без тура (FLEX).
--
-- Зачем: находка о пробеге (правило K) сравнивает одометр с планом машины, а план есть
-- только в дни, когда за машиной числится тур. У курьеров без тура (KW BL 10 и 48 в
-- октябре 2026) план был в 7–8 днях из 23–26, и любая разница выглядела «планом неполным».
-- Решение владельца 11.11 (docs/OPEN.md, вопрос 31): одна примерная норма на локацию,
-- «условно 200 км», её можно менять; место — экран «Операции → Туры», закреплённая строка.
--
-- Решение:
--   • своя маленькая таблица, одна строка на локацию, ключ — organization_id. Отвергнуто:
--     строка в tours с признаком «системный» (её пришлось бы прятать от доски, подбора,
--     импорта и отчётов — «FLEX — свойство водителя, не тура»), колонка в organizations
--     (её правят только админы фирмы, а нормы туров — «Планирование» или «Кадры»),
--     fuel_audit_settings (она под правом «Топливо»);
--   • потолок 1..2000 — тот же, что у tours.km_norm (159): ловушка на опечатку метрами;
--     ноль запрещён — «не задана» это null;
--   • истории у нормы нет, как и у нормы тура (решение 45): пересчитываются текущий и
--     предыдущий незакрытые месяцы, значение нормы, с которым посчитана находка, лежит
--     в её details (flexNorm);
--   • updated_by ставит триггер из сессии (verified_uid, 197), клиент его не передаёт;
--   • удаления нет: «убрать норму» = flex_km_norm null.
-- Модуль доступа: чтение — как "tours select" (159): fleet, scheduling, fuel, hr; запись —
-- как гард requireSchedulingAccess (src/lib/actions/scheduling.ts): scheduling или hr
-- с правом «изменять». Аудит топлива читает таблицу служебным ключом.
--
-- Проверка после применения (облако):
--   select
--     to_regclass('public.tour_settings') is not null as tbl,                                       -- true
--     (select relrowsecurity from pg_class where oid = 'public.tour_settings'::regclass) as rls_on, -- true
--     (select count(*) from pg_policies
--        where schemaname = 'public' and tablename = 'tour_settings') as policies,                  -- 3
--     has_table_privilege('authenticated', 'public.tour_settings', 'UPDATE') as upd_open,           -- true
--     has_table_privilege('authenticated', 'public.tour_settings', 'DELETE') as del_open,           -- false
--     has_table_privilege('anon', 'public.tour_settings', 'SELECT') as anon_read,                   -- false
--     (select count(*) from pg_trigger where tgrelid = 'public.tour_settings'::regclass
--        and tgname in ('tour_settings_set_updated_at', 'tour_settings_stamp',
--                       'zzz_org_change_guard')) as triggers;                                       -- 3
begin;
set local lock_timeout = '5s';

create table if not exists public.tour_settings (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  flex_km_norm integer
    constraint tour_settings_flex_km_norm_check
    check (flex_km_norm is null or (flex_km_norm > 0 and flex_km_norm <= 2000)),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);

comment on table public.tour_settings is
  '286: настройки туров локации. flex_km_norm — примерная норма км в день для курьера без тура (план правила K аудита топлива). Строки нет — норма не задана.';

drop trigger if exists tour_settings_set_updated_at on public.tour_settings;
create trigger tour_settings_set_updated_at
  before update on public.tour_settings
  for each row execute function public.set_updated_at();

-- Кто правил — из сессии, не из запроса. Сервисный ключ (сид) сессии не имеет: null.
create or replace function public.tour_settings_stamp()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_by := public.verified_uid();
  return new;
end;
$$;
revoke all on function public.tour_settings_stamp() from public, anon, authenticated;

drop trigger if exists tour_settings_stamp on public.tour_settings;
create trigger tour_settings_stamp
  before insert or update on public.tour_settings
  for each row execute function public.tour_settings_stamp();

drop trigger if exists zzz_org_change_guard on public.tour_settings;
create trigger zzz_org_change_guard before update on public.tour_settings
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

alter table public.tour_settings enable row level security;

drop policy if exists "tour_settings select" on public.tour_settings;
create policy "tour_settings select" on public.tour_settings for select to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.module_org_ids('fleet'))
      or organization_id in (select public.module_org_ids('scheduling'))
      or organization_id in (select public.module_org_ids('fuel'))
      or organization_id in (select public.module_org_ids('hr'))));

drop policy if exists "tour_settings insert" on public.tour_settings;
create policy "tour_settings insert" on public.tour_settings for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.edit_org_ids('scheduling'))
      or organization_id in (select public.edit_org_ids('hr'))));

drop policy if exists "tour_settings update" on public.tour_settings;
create policy "tour_settings update" on public.tour_settings for update to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.edit_org_ids('scheduling'))
      or organization_id in (select public.edit_org_ids('hr'))))
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.edit_org_ids('scheduling'))
      or organization_id in (select public.edit_org_ids('hr'))));

-- Удаления нет (revoke delete): «убрать норму» — это flex_km_norm = null.
revoke all on public.tour_settings from anon, authenticated;
grant select, insert, update on public.tour_settings to authenticated;

commit;
```

- [ ] **Step 3: Тип в `src/types/database.ts`** — добавить `TourSettings` (Interfaces выше) сразу после `export interface Tour { … }`, с JSDoc «Настройки туров локации (286)… строки нет — норма не задана».

- [ ] **Step 4: Агент `migration-guard` на файл**

Запустить агента `migration-guard` с путём `supabase/migrations/20261111120000_286_tour_settings.sql`. Expected: замечаний уровня «блокирует» нет; замечания — исправить в файле и повторить.

- [ ] **Step 5: Текстовые сторожа миграций**

Run: `npx vitest run src/lib/qa/org-change-guard.test.ts src/lib/qa/db-second-factor.test.ts`
Expected: PASS (у новой таблицы есть `zzz_org_change_guard`; новых определителей с голым `auth.uid()` нет).

- [ ] **Step 6: Применить локально ТОЛЬКО этот файл (не `db:reset`, стек общий)**

Run:
```bash
docker exec -i supabase_db_kepwise psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/20261111120000_286_tour_settings.sql
docker exec supabase_db_kepwise psql -U postgres -d postgres -c "notify pgrst, 'reload schema';"
```
Expected: `BEGIN … CREATE TABLE … COMMIT`, затем `NOTIFY`.

- [ ] **Step 7: Права исполнением — каждая проверка в своей транзакции с откатом**

Run (запись правом scheduling: edit проходит и штампуется):
```bash
docker exec -i supabase_db_kepwise psql -U postgres -d postgres -v ON_ERROR_STOP=1 <<'SQL'
begin;
select set_config('t.uid', u.id::text, true), set_config('t.org', m.organization_id::text, true)
  from auth.users u join public.organization_members m on m.user_id = u.id and m.is_active
  where u.email = 'eval@kepwise.local' order by m.organization_id limit 1;
select set_config('request.jwt.claims', json_build_object('sub', current_setting('t.uid'), 'role', 'authenticated', 'aal', 'aal2')::text, true);
set local role authenticated;
insert into public.tour_settings (organization_id, flex_km_norm)
  values (current_setting('t.org')::uuid, 150)
  on conflict (organization_id) do update set flex_km_norm = excluded.flex_km_norm
  returning flex_km_norm, updated_by = current_setting('t.uid')::uuid as stamped;
rollback;
SQL
```
Expected: одна строка `150 | t`, затем `ROLLBACK`.

Run (удаление запрещено) — тот же блок, но вместо `insert …` строка `delete from public.tour_settings where organization_id = current_setting('t.org')::uuid;` и без `-v ON_ERROR_STOP=1`.
Expected: `ERROR:  permission denied for table tour_settings`.

Run (право только «Автопарк: изменять» — `ciprian@kepwise.local`, у которого нет scheduling и hr) — блок Step 7 с `ciprian@kepwise.local` вместо `eval@…`, без `ON_ERROR_STOP`.
Expected: `ERROR:  new row violates row-level security policy for table "tour_settings"`.

Run (потолок): `docker exec supabase_db_kepwise psql -U postgres -d postgres -c "begin; insert into public.tour_settings (organization_id, flex_km_norm) select id, 2001 from public.organizations limit 1; rollback;"`
Expected: `ERROR:  … violates check constraint "tour_settings_flex_km_norm_check"`. То же с `0`.

- [ ] **Step 8: Карта и стражи прав**

Run: `npm run qa:map && npm run qa:grants && npm run qa:rls`
Expected: все три завершаются с кодом 0; в выводе `qa:grants` и `qa:rls` нет строки с `tour_settings` среди нарушений; `qa:rls` перечисляет `tour_settings` среди проверенных таблиц.

- [ ] **Step 9: Типы**

Run: `npx tsc --noEmit`
Expected: без ошибок.

- [ ] **Step 10: Commit**

```bash
git add supabase/migrations/20261111120000_286_tour_settings.sql src/types/database.ts qa/map.json
git commit -m "feat(tours): миграция 286 — норма километров для курьеров без тура (tour_settings)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

- [ ] **Step 11: Блок «владельцу» в отчёте задачи**

В отчёт контроллеру включить: (а) полный текст файла миграции; (б) запрос-проверку из шапки файла (блок «Проверка после применения») с ожидаемыми значениями `true, true, 3, true, false, false, 3`; (в) фразу: «Применить в облаке (SQL Editor) до любого пуша этой ветки; после — `npm run qa:cloud` → `pbpaste | npm run qa:cloud`». Самому в облако не ходить и `supabase/CLOUD.md` не править.

---

### Task 2: Кто на машине в день — с подробностями отрезка

**Files:**
- Modify: `src/lib/fleet/driver-at.ts`
- Test: `src/lib/fleet/driver-at.test.ts`

**Interfaces:**
- Consumes: существующие `AssignmentSpan`, `driverOfVehicleOnDay(spans, dayFromAt, dayToAt, fallback): string | null`.
- Produces:
  ```ts
  export type VehicleDriverPick = {
    employeeId: string;
    /** Отрезок журнала с известным началом. */
    startKnown: boolean;
    /** Ответ «нынешний водитель машины»: журнала у машины нет вовсе. */
    fromFallback: boolean;
    /** Date.parse(assignedAt) при известном начале; иначе -Infinity. */
    rank: number;
  };
  export function pickVehicleDriverOnDay(spans: readonly AssignmentSpan[], dayFromAt: string, dayToAt: string, fallback: string | null): VehicleDriverPick | null;
  ```
  `driverOfVehicleOnDay` становится `pickVehicleDriverOnDay(...)?.employeeId ?? null` — ответы не меняются.

- [ ] **Step 1: Failing test** — дописать в `driver-at.test.ts` (там уже есть `from`, `to`, `span()` верхнего уровня):

```ts
import { driverOfVehicleOnDay, pickVehicleDriverOnDay, type AssignmentSpan } from "./driver-at";

describe("pickVehicleDriverOnDay — тот же водитель и откуда он взялся", () => {
  it("журнала нет — запасной ответ помечен", () => {
    expect(pickVehicleDriverOnDay([], from, to, "current")).toEqual({
      employeeId: "current", startKnown: false, fromFallback: true, rank: Number.NEGATIVE_INFINITY,
    });
    expect(pickVehicleDriverOnDay([], from, to, null)).toBeNull();
  });

  it("отрезок с известным началом несёт момент начала", () => {
    const s = span({ employeeId: "e7", assignedAt: "2026-09-01T06:00:00.000Z" });
    expect(pickVehicleDriverOnDay([s], from, to, null)).toEqual({
      employeeId: "e7", startKnown: true, fromFallback: false, rank: Date.parse("2026-09-01T06:00:00.000Z"),
    });
  });

  it("отрезок «с начала времён» — без начала и не запасной", () => {
    expect(pickVehicleDriverOnDay([span({ employeeId: "old", startKnown: false })], from, to, "current")).toEqual({
      employeeId: "old", startKnown: false, fromFallback: false, rank: Number.NEGATIVE_INFINITY,
    });
  });

  it("ответ совпадает с driverOfVehicleOnDay на любых отрезках", () => {
    const cases: AssignmentSpan[][] = [
      [],
      [span({ releasedAt: "2026-09-01T00:00:00.000Z" })],
      [span({ employeeId: "a", startKnown: false }), span({ employeeId: "b" })],
      [span({ employeeId: "z", assignedAt: "2026-09-10T06:00:00.000Z" }), span({ employeeId: "y", assignedAt: "2026-09-10T06:00:00.000Z" })],
    ];
    for (const spans of cases) {
      expect(pickVehicleDriverOnDay(spans, from, to, "fb")?.employeeId ?? null).toBe(driverOfVehicleOnDay(spans, from, to, "fb"));
    }
  });
});
```
(Импорт первой строки заменяет существующий импорт файла.)

- [ ] **Step 2:** Run `npx vitest run src/lib/fleet/driver-at.test.ts` — Expected: FAIL, `pickVehicleDriverOnDay is not a function`.

- [ ] **Step 3: Реализовать** `pickVehicleDriverOnDay` тем же циклом и тем же приоритетом, что сейчас в `driverOfVehicleOnDay` (известное начало важнее, позднейшее `assignedAt`, при равенстве меньший `employeeId`), запоминая выбранный отрезок; `driverOfVehicleOnDay` — через него. JSDoc: зачем `startKnown`/`fromFallback` (норма без тура, спек § 2).

- [ ] **Step 4:** Run `npx vitest run src/lib/fleet/driver-at.test.ts src/lib/fuel-audit/findings-server.test.ts` — Expected: PASS (старые тесты `driverOfVehicleOnDay` в обоих файлах зелёные).

- [ ] **Step 5: Commit**
```bash
git add src/lib/fleet/driver-at.ts src/lib/fleet/driver-at.test.ts
git commit -m "feat(fleet): pickVehicleDriverOnDay — водитель машины в день с признаком начала отрезка

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Дни по норме без тура в ожидании и в находке

**Files:**
- Modify: `src/lib/fuel-audit/expected-km.ts`, `src/lib/fuel-audit/month-km.ts`
- Test: `src/lib/fuel-audit/expected-km.test.ts`, `src/lib/fuel-audit/month-km.test.ts`

**Interfaces:**
- Consumes: существующие `expectedKm`, `monthKm`, `monthKmFinding`.
- Produces:
  ```ts
  // expected-km.ts
  export type DriverDay = { day: string; employeeId: string | null; tourKmNorm: number | null; extraKm: number | null;
    /** День по норме без тура (286): tourKmNorm — норма локации машины, extraKm — 0. */ flex?: boolean };
  export type ExpectedKm = { km; days; skipped; holidays; byDriver;
    /** Посчитанных дней, взятых по норме без тура. */ flexDays: number;
    /** Норма этих дней; null, когда flexDays = 0. */ flexNorm: number | null };
  ```
  `monthKmFinding` пишет в `details` `flexDays` и `flexNorm`, только когда `row.expected.flexDays > 0`.

- [ ] **Step 1: Failing tests** — в `expected-km.test.ts` (внутри `describe("expectedKm")`, используя существующие `day()` и `WEEK`):

```ts
  it("дни по норме без тура: план равен норме, считаются отдельно", () => {
    const flex = (d: string): DriverDay => ({ day: d, employeeId: "emp-9", tourKmNorm: 200, extraKm: 0, flex: true });
    const out = expectedKm([...WEEK.slice(0, 3).map((d) => day({ day: d })), flex(WEEK[3]), flex(WEEK[4])]);
    expect(out?.km).toBe(3 * 130 + 2 * 200);
    expect(out?.days).toBe(5);
    expect(out?.flexDays).toBe(2);
    expect(out?.flexNorm).toBe(200);
    expect(out?.byDriver.map((b) => [b.employeeId, b.days, b.km])).toEqual([["emp-9", 2, 400], ["emp-1", 3, 390]]);
  });

  it("без дней по норме — flexDays 0 и flexNorm null", () => {
    const out = expectedKm([day({ day: WEEK[0] })]);
    expect(out?.flexDays).toBe(0);
    expect(out?.flexNorm).toBeNull();
  });

  it("день по норме в праздник не считается", () => {
    const out = expectedKm(
      [day({ day: "2026-10-01" }), { day: "2026-10-02", employeeId: "emp-9", tourKmNorm: 200, extraKm: 0, flex: true }],
      new Map([["2026-10-02", "Feiertag"]]),
    );
    expect(out?.km).toBe(130);
    expect(out?.flexDays).toBe(0);
    expect(out?.flexNorm).toBeNull();
    expect(out?.holidays).toBe(1);
  });
```

В `month-km.test.ts` (новый `describe`, используя существующие `plan`, `run`, `MONTH`):

```ts
describe("monthKmFinding — дни по норме без тура (286)", () => {
  it("находка несёт число дней по норме и саму норму", () => {
    // Сентябрь 2026: 11 рабочих дней 1–15 (тур 100 + 20) и 11 дней 16–30 по норме 200.
    // План 11 × 120 + 11 × 200 = 3520; допуск 15 % — 4048; факт 4500 — выше.
    const days = [...plan("2026-09-01", "2026-09-15"), ...plan("2026-09-16", "2026-09-30", { employeeId: "e9", tourKmNorm: 200, extraKm: 0, flex: true })];
    const row = run([{ day: "2026-09-01", odometer: 10_000 }, { day: "2026-09-30", odometer: 14_500 }], days);
    if (row.outcome === "silent") throw new Error(`silent: ${row.reason}`);
    expect(row.outcome).toBe("over");
    const d = monthKmFinding(row, MONTH, 15).details;
    expect(d.expectedKm).toBe(3520);
    expect(d.days).toBe(22);
    expect(d.flexDays).toBe(11);
    expect(d.flexNorm).toBe(200);
    expect(d.byDriver).toBe("e9:11:2200;e1:11:1320");
  });

  it("без дней по норме полей нет вовсе", () => {
    const row = run([{ day: "2026-09-01", odometer: 10_000 }, { day: "2026-09-30", odometer: 13_500 }], plan("2026-09-01", "2026-09-30"));
    if (row.outcome === "silent") throw new Error(`silent: ${row.reason}`);
    const d = monthKmFinding(row, MONTH, 15).details;
    expect("flexDays" in d).toBe(false);
    expect("flexNorm" in d).toBe(false);
  });
});
```

- [ ] **Step 2:** Run `npx vitest run src/lib/fuel-audit/expected-km.test.ts src/lib/fuel-audit/month-km.test.ts` — Expected: FAIL (`flexDays` undefined; tsc-ошибка `flex` не в `DriverDay` не мешает vitest).

- [ ] **Step 3: Реализовать.** `expectedKm`: при подсчёте дня группы `day|employeeId`, где хоть одна строка `flex`, добавить день в множество `flexDays`, `flexNorm` — `tourKmNorm` такой строки; праздничные дни выпадают раньше (как сейчас). `monthKmFinding`: `...(row.expected.flexDays > 0 ? { flexDays: row.expected.flexDays, flexNorm: row.expected.flexNorm ?? 0 } : {})`. Шапку `expected-km.ts` (стр. 4–6: «дни … приносит вызывающий (`loadTourDays` …)») поправить: дни приносит `buildDriverDays` из `plan-attribution.ts`, тур — машине, на которой ехал, плюс дни по норме без тура. В `month-km.ts` комментарий к `plan_gaps` («закреплённый водитель тур не вёл или машина ни за кем») — «машине не приписан ни тур, ни день по норме без тура».

- [ ] **Step 4:** Run `npx vitest run src/lib/fuel-audit/expected-km.test.ts src/lib/fuel-audit/month-km.test.ts && npx tsc --noEmit` — Expected: PASS, без ошибок типов.

- [ ] **Step 5: Commit**
```bash
git add src/lib/fuel-audit/expected-km.ts src/lib/fuel-audit/expected-km.test.ts src/lib/fuel-audit/month-km.ts src/lib/fuel-audit/month-km.test.ts
git commit -m "feat(fuel-audit): дни по норме без тура в ожидаемом пробеге и в находке K

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: Доска плана отдаёт штатного, людей, отсутствия и отметки листа курьеров

**Files:**
- Modify: `src/lib/tourenplanung/period.ts`
- Test: `src/lib/tourenplanung/period.test.ts`

**Interfaces:**
- Consumes: `loadPeriod(supabase, orgId, days, today, opts)` с `strict` (`load.ts`), `buildBoard`, `driverOfTourOnDay`, `isGone` (`board.ts`), `readAll` (`@/lib/supabase/paged`), типы `BoardEmployee`, `BoardLeave`.
- Produces:
  ```ts
  export interface TourDay { day: string; tourId: string; employeeId: string | null;
    /** Штатный водитель тура (`tours.assigned_employee_id`), если в этот день он в списке локации и не ушёл (`isGone`); иначе null. */
    stammId?: string | null }
  export interface CourierMark { employeeId: string; day: string; kind: "frei" | "other_place" }
  export interface PlanContext { days: TourDay[]; employees: BoardEmployee[]; absences: BoardLeave[]; marks: CourierMark[] }
  export async function loadPlanContext(supabase: Db, orgId: string, from: string, to: string, today: string, week?: VacationWeek, tz?: string | null): Promise<PlanContext>;
  export function mergePlanContexts(parts: readonly PlanContext[]): PlanContext;
  ```
  `loadTourDays` — прежняя сигнатура и прежние шесть чтений; его `TourDay` теперь тоже несут `stammId`.

- [ ] **Step 1: Failing tests.** В `period.test.ts`: (а) расширить тип `Rows` ключом `"courier_day_entries"`; (б) `fakeDb(rows: Rows, fail?: keyof Rows)` — у таблицы `fail` `then` отдаёт `{ data: null, error: { message: "boom" } }`; (в) импорт `loadPlanContext, mergePlanContexts` из `./period`; (г) тесты:

```ts
describe("loadPlanContext — план, люди, отсутствия и отметки листа курьеров", () => {
  it("подмена: водитель дня — заменяющий, штатный остаётся в stammId", async () => {
    const { client } = fakeDb({
      tours: [tour("t1", "6401", "stamm")],
      employees: [emp("stamm"), emp("rep"), emp("c1", { is_flex: true })],
      leaves: [{ employee_id: "stamm", starts_on: "2026-09-15", ends_on: "2026-09-16", leave_type: "vacation" }],
      tour_plan_entries: [entry({ plan_date: "2026-09-15", employee_id: "rep", kind: "replacement", tour_id: "t1" })],
    });
    const ctx = await loadPlanContext(client, "org", "2026-09-14", "2026-09-18", TODAY);
    const on = (day: string) => ctx.days.find((d) => d.tourId === "t1" && d.day === day);
    expect(on("2026-09-14")).toMatchObject({ employeeId: "stamm", stammId: "stamm" });
    expect(on("2026-09-15")).toMatchObject({ employeeId: "rep", stammId: "stamm" });
    expect(on("2026-09-16")).toMatchObject({ employeeId: null, stammId: "stamm" });
    expect(ctx.employees.map((e) => e.id).sort()).toEqual(["c1", "rep", "stamm"]);
    expect(ctx.absences).toContainEqual({ employee_id: "stamm", starts_on: "2026-09-15", ends_on: "2026-09-16", reason: "vacation" });
  });

  it("штатный уволен — stammId пуст со дня после последнего рабочего", async () => {
    const { client } = fakeDb({ tours: [tour("t2", "6402", "gone")], employees: [emp("gone", { employed_until: "2026-09-15" })] });
    const ctx = await loadPlanContext(client, "org", "2026-09-14", "2026-09-18", TODAY);
    expect(ctx.days.find((d) => d.day === "2026-09-15")?.stammId).toBe("gone");
    expect(ctx.days.find((d) => d.day === "2026-09-16")?.stammId).toBeNull();
  });

  it("штатного нет в списке локации (переведён) — stammId пуст", async () => {
    const { client } = fakeDb({ tours: [tour("t3", "6403", "moved")], employees: [] });
    const ctx = await loadPlanContext(client, "org", "2026-09-14", "2026-09-18", TODAY);
    expect(ctx.days.every((d) => d.stammId === null)).toBe(true);
  });

  it("отметки листа: только живые Frei и «в другом месте»", async () => {
    const { client } = fakeDb({
      courier_day_entries: [
        { employee_id: "c1", plan_date: "2026-09-15", kind: "frei", removed_at: "2026-09-10T08:00:00Z" },
        { employee_id: "c1", plan_date: "2026-09-16", kind: "frei", removed_at: null },
        { employee_id: "c1", plan_date: "2026-09-17", kind: "other_place", removed_at: null },
        { employee_id: "c1", plan_date: "2026-09-18", kind: "own_depot", removed_at: null },
      ],
    });
    const ctx = await loadPlanContext(client, "org", "2026-09-14", "2026-09-18", TODAY);
    expect(ctx.marks).toEqual([
      { employeeId: "c1", day: "2026-09-16", kind: "frei" },
      { employeeId: "c1", day: "2026-09-17", kind: "other_place" },
    ]);
  });

  it("сбой чтения больничных — исключение, а не норма в больной день", async () => {
    const { client } = fakeDb({ tours: [tour("t1", "6401", "stamm")], employees: [emp("stamm")] }, "sick_leaves");
    await expect(loadPlanContext(client, "org", "2026-09-14", "2026-09-18", TODAY)).rejects.toThrow("sick_leaves");
  });

  it("сбой чтения листа курьеров — исключение", async () => {
    const { client } = fakeDb({}, "courier_day_entries");
    await expect(loadPlanContext(client, "org", "2026-09-14", "2026-09-18", TODAY)).rejects.toThrow("courier_day_entries");
  });

  it("окно без рабочих дней — пустой ответ без чтений", async () => {
    const { client, calls } = fakeDb({});
    const ctx = await loadPlanContext(client, "org", "2026-09-20", "2026-09-20", TODAY);
    expect(ctx).toEqual({ days: [], employees: [], absences: [], marks: [] });
    expect(calls).toHaveLength(0);
  });

  it("loadTourDays тоже несёт stammId и по-прежнему без листа курьеров", async () => {
    const { client, calls } = fakeDb({ tours: [tour("t1", "6401", "stamm")], employees: [emp("stamm")] });
    const days = await loadTourDays(client, "org", "2026-09-14", "2026-09-18", TODAY);
    expect(days[0].stammId).toBe("stamm");
    expect(calls).not.toContain("courier_day_entries");
  });
});

describe("mergePlanContexts — локации компании в один вход", () => {
  it("дни, отсутствия и отметки складываются, люди — без повторов", () => {
    const a = { days: [{ day: "2026-09-14", tourId: "t1", employeeId: "e1", stammId: "e1" }], employees: [emp("e1")], absences: [], marks: [] };
    const b = {
      days: [{ day: "2026-09-14", tourId: "t9", employeeId: "e2", stammId: null }],
      employees: [emp("e1"), emp("e2")],
      absences: [{ employee_id: "e2", starts_on: "2026-09-15", ends_on: null, reason: "sick" as const }],
      marks: [{ employeeId: "e2", day: "2026-09-16", kind: "frei" as const }],
    };
    const m = mergePlanContexts([a, b]);
    expect(m.days.map((d) => d.tourId)).toEqual(["t1", "t9"]);
    expect(m.employees.map((e) => e.id)).toEqual(["e1", "e2"]);
    expect(m.absences).toHaveLength(1);
    expect(m.marks).toHaveLength(1);
    expect(mergePlanContexts([])).toEqual({ days: [], employees: [], absences: [], marks: [] });
  });
});
```

- [ ] **Step 2:** Run `npx vitest run src/lib/tourenplanung/period.test.ts` — Expected: FAIL (`loadPlanContext is not a function`).

- [ ] **Step 3: Реализовать.** Общий внутренний обход доски (`boardTourDays(board, input, days, today)`) для `loadTourDays` и `loadPlanContext`: тот же отбор дней и архивных туров, `employeeId` — `driverOfTourOnDay`, `stammId` — `tour.assigned_employee_id`, если он есть в `input.employees` и `!isGone(e, day, input.tz)`, иначе `null`. `loadPlanContext`: `planDays(from, to, week)`; пусто — пустой контекст без чтений; иначе одной волной `loadPeriod(…, { includeArchived: from <= today, tz, strict: true })` и `readAll` по `courier_day_entries` (`select("employee_id, plan_date, kind")`, `.eq("organization_id", orgId)`, `.is("removed_at", null)`, `.in("kind", ["frei", "other_place"])`, `.gte/.lte("plan_date", …)`, `.order("plan_date").order("id").range(a, b)`); ошибка листа — `throw new Error(\`tourenplanung courier_day_entries: ${error.message}\`)`. `employees` и `absences` — из `input`. `mergePlanContexts` — конкатенация, люди без повторов по `id` (первый побеждает). Шапку файла дополнить: строгий режим — сбой чтения отпусков/листа означает «плана нет», а не «нормы есть» (спек, анти-цели).

- [ ] **Step 4:** Run `npx vitest run src/lib/tourenplanung/period.test.ts src/lib/fleet-usage && npx tsc --noEmit` — Expected: PASS (старый тест «шесть таблиц — шесть запросов» зелёный).

- [ ] **Step 5: Commit**
```bash
git add src/lib/tourenplanung/period.ts src/lib/tourenplanung/period.test.ts
git commit -m "feat(tourenplanung): loadPlanContext — штатный тура, люди, отсутствия и отметки листа курьеров

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: Тур-день — одной машине (чистая приписка)

**Files:**
- Create: `src/lib/fuel-audit/plan-attribution.ts`
- Test: `src/lib/fuel-audit/plan-attribution.test.ts`

**Interfaces:**
- Consumes: `VehicleDriverPick` (Task 2), `TourDay` с `stammId?` (Task 4), `DriverDay` (Task 3).
- Produces:
  ```ts
  /** Тур-день, приписанный машине: кто его вёл. */
  export type AttributedTourDay = { day: string; tourId: string; employeeId: string };
  /** Машина → кто на ней в день; ответ: человек → его машина в этот день. */
  export function vehicleOfDriver(picks: ReadonlyMap<string, VehicleDriverPick | null>): Map<string, string>;
  export function attributeTourDays(
    tourDays: readonly Pick<TourDay, "day" | "tourId" | "employeeId" | "stammId">[],
    vehicleOf: (day: string, employeeId: string) => string | null,
  ): Map<string, AttributedTourDay[]>;
  export function tourDriverDays(
    rows: readonly AttributedTourDay[],
    tourNorms: ReadonlyMap<string, number | null>,
    extraKm: ReadonlyMap<string, number | null>,
  ): DriverDay[];
  ```

Правила: `vehicleOfDriver` — у человека выигрывает машина с большим `rank`, при равенстве — меньший id машины; `null` никому не отдаётся. `attributeTourDays` — `employeeId === null` → пропуск; машина = `vehicleOf(day, employeeId)`; нет — `stammId && stammId !== employeeId ? vehicleOf(day, stammId) : null`; нет — пропуск. `tourDriverDays` — строка на тур-день: `{ day, employeeId, tourKmNorm: tourNorms.get(tourId) ?? null, extraKm: extraKm.get(employeeId) ?? null }` (поля `flex` нет).

- [ ] **Step 1: Failing tests** (фикстуры — внутри своих `describe`):

```ts
import { describe, expect, it } from "vitest";
import type { VehicleDriverPick } from "@/lib/fleet/driver-at";
import { attributeTourDays, tourDriverDays, vehicleOfDriver } from "./plan-attribution";

describe("vehicleOfDriver — машина человека в день", () => {
  const pick = (employeeId: string, assignedAt: string | null): VehicleDriverPick =>
    assignedAt
      ? { employeeId, startKnown: true, fromFallback: false, rank: Date.parse(assignedAt) }
      : { employeeId, startKnown: false, fromFallback: false, rank: Number.NEGATIVE_INFINITY };

  it("назван у двух машин — машина с самым поздним началом закрепления", () => {
    const picks = new Map([["v1", pick("e1", "2026-09-01T06:00:00.000Z")], ["v2", pick("e1", "2026-09-10T06:00:00.000Z")]]);
    expect(vehicleOfDriver(picks).get("e1")).toBe("v2");
  });
  it("начало одинаковое — меньший id машины", () => {
    const picks = new Map([["v9", pick("e2", "2026-09-01T06:00:00.000Z")], ["v3", pick("e2", "2026-09-01T06:00:00.000Z")]]);
    expect(vehicleOfDriver(picks).get("e2")).toBe("v3");
  });
  it("известное начало важнее «с начала времён»", () => {
    const picks = new Map([["v1", pick("e3", null)], ["v2", pick("e3", "2026-01-01T00:00:00.000Z")]]);
    expect(vehicleOfDriver(picks).get("e3")).toBe("v2");
  });
  it("машина без водителя никому не отдаётся", () => {
    expect(vehicleOfDriver(new Map([["v1", null]])).size).toBe(0);
  });
});

describe("attributeTourDays — тур дня одной машине", () => {
  const of = (m: Record<string, string>) => (day: string, emp: string) => m[`${day}|${emp}`] ?? null;

  it("водитель дня на своей машине", () => {
    const out = attributeTourDays([{ day: "2026-10-05", tourId: "t1", employeeId: "s", stammId: "s" }], of({ "2026-10-05|s": "vS" }));
    expect([...out.entries()]).toEqual([["vS", [{ day: "2026-10-05", tourId: "t1", employeeId: "s" }]]]);
  });
  it("подменный без машины — машина штатного", () => {
    const out = attributeTourDays([{ day: "2026-10-08", tourId: "t1", employeeId: "r", stammId: "s" }], of({ "2026-10-08|s": "vS" }));
    expect(out.get("vS")).toEqual([{ day: "2026-10-08", tourId: "t1", employeeId: "r" }]);
  });
  it("подменный со своей машиной — его машина, штатному ничего", () => {
    const out = attributeTourDays([{ day: "2026-10-08", tourId: "t1", employeeId: "r", stammId: "s" }], of({ "2026-10-08|r": "vR", "2026-10-08|s": "vS" }));
    expect([...out.keys()]).toEqual(["vR"]);
  });
  it("тур никто не вёл — никому", () => {
    expect(attributeTourDays([{ day: "2026-10-08", tourId: "t1", employeeId: null, stammId: "s" }], of({ "2026-10-08|s": "vS" })).size).toBe(0);
  });
  it("штатный ушёл или переведён (stammId null), у водителя машины нет — никому", () => {
    expect(attributeTourDays([{ day: "2026-10-08", tourId: "t1", employeeId: "r", stammId: null }], of({})).size).toBe(0);
  });
  it("вёл сам штатный, а машины у него в этот день нет — никому", () => {
    expect(attributeTourDays([{ day: "2026-10-08", tourId: "t1", employeeId: "s", stammId: "s" }], of({})).size).toBe(0);
  });
  it("старый тур-день без поля stammId — только машина водителя", () => {
    expect(attributeTourDays([{ day: "2026-10-08", tourId: "t1", employeeId: "r" }], of({})).size).toBe(0);
  });
  it("один тур-день — не больше одной машины", () => {
    const days = [
      { day: "2026-10-05", tourId: "t1", employeeId: "s", stammId: "s" },
      { day: "2026-10-05", tourId: "t2", employeeId: "r", stammId: "s" },
      { day: "2026-10-06", tourId: "t1", employeeId: "r", stammId: "s" },
    ];
    const out = attributeTourDays(days, of({ "2026-10-05|s": "vS", "2026-10-05|r": "vR", "2026-10-06|s": "vS", "2026-10-06|r": "vR" }));
    const all = [...out.values()].flat().map((r) => `${r.day}|${r.tourId}`);
    expect(all.sort()).toEqual(["2026-10-05|t1", "2026-10-05|t2", "2026-10-06|t1"]);
  });
});

describe("tourDriverDays — приписанные тур-дни в дни плана", () => {
  const rows = [
    { day: "2026-09-21", tourId: "t1", employeeId: "e1" },
    { day: "2026-09-21", tourId: "t2", employeeId: "e1" },
  ];
  const norms = new Map<string, number | null>([["t1", 120], ["t2", 40]]);
  const extra = new Map<string, number | null>([["e1", 15], ["e2", null]]);

  it("два тура одного дня — две строки, сложит их expectedKm", () => {
    expect(tourDriverDays(rows, norms, extra)).toEqual([
      { day: "2026-09-21", employeeId: "e1", tourKmNorm: 120, extraKm: 15 },
      { day: "2026-09-21", employeeId: "e1", tourKmNorm: 40, extraKm: 15 },
    ]);
  });
  it("нормы у тура нет — null, а не выдуманное число", () => {
    expect(tourDriverDays(rows, new Map(), extra).map((d) => d.tourKmNorm)).toEqual([null, null]);
  });
  it("километры вне тура не заполнены — null", () => {
    expect(tourDriverDays([{ day: "2026-09-22", tourId: "t1", employeeId: "e2" }], norms, extra)).toEqual([
      { day: "2026-09-22", employeeId: "e2", tourKmNorm: 120, extraKm: null },
    ]);
  });
});
```

- [ ] **Step 2:** Run `npx vitest run src/lib/fuel-audit/plan-attribution.test.ts` — Expected: FAIL (модуля нет).

- [ ] **Step 3: Реализовать** три функции по правилам выше. Шапка файла: зачем (спек § 1, подмена и курьер без тура), почему машина тура не берётся у доски (`vehicle_id` ячейки — нынешнее закрепление) и почему нет третьего запасного выхода `vehicles.tour_id` (нет истории). Без I/O.

- [ ] **Step 4:** Run `npx vitest run src/lib/fuel-audit/plan-attribution.test.ts && npx tsc --noEmit` — Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add src/lib/fuel-audit/plan-attribution.ts src/lib/fuel-audit/plan-attribution.test.ts
git commit -m "feat(fuel-audit): тур дня приписывается машине, на которой его вели

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 6: Дни по норме без тура (чистая часть)

**Files:**
- Modify: `src/lib/fuel-audit/plan-attribution.ts`
- Test: `src/lib/fuel-audit/plan-attribution.test.ts`

**Interfaces:**
- Consumes: `VehicleDriverPick` (Task 2), `DriverDay.flex` (Task 3), `placeable`, `absenceOn`, `BoardEmployee`, `BoardLeave` (`@/lib/tourenplanung/board`), `vehicleStatusesOnDay`, `StatusEvent` (`@/lib/fleet/status-at`).
- Produces:
  ```ts
  export function offRoadDays(events: readonly StatusEvent[], days: readonly string[], dayOf: (createdAt: string) => string, fallback: string): Set<string>;
  export type FlexDayInput = {
    norm: number | null;                          // flex_km_norm локации машины
    workdays: readonly string[];                  // planDays локации машины в окне
    holidays: ReadonlyMap<string, string>;        // праздники земли локации машины
    tourDays: ReadonlySet<string>;                // дни, где машине приписан тур
    picks: ReadonlyMap<string, VehicleDriverPick | null>; // день → кто на машине
    isMainVehicle: (day: string, employeeId: string) => boolean; // его машина в этот день — эта
    employees: ReadonlyMap<string, BoardEmployee>;
    absences: readonly BoardLeave[];
    marks: ReadonlySet<string>;                   // `${employeeId}|${day}` — Frei и «в другом месте»
    offRoad: ReadonlySet<string>;
    tz: string | null;
  };
  export function flexDaysForVehicle(p: FlexDayInput): DriverDay[];
  ```
  `offRoadDays` — день, в который машина хоть в какой-то момент `in_maintenance` или `out_of_service` (`vehicleStatusesOnDay`). `flexDaysForVehicle` — по `workdays` в их порядке; строка `{ day, employeeId, tourKmNorm: norm, extraKm: 0, flex: true }`, когда выполнены все условия Global Constraints плюс `isMainVehicle(day, employeeId)`.

- [ ] **Step 1: Failing tests:**

```ts
import { flexDaysForVehicle, offRoadDays, type FlexDayInput } from "./plan-attribution";
import type { BoardEmployee } from "@/lib/tourenplanung/board";
import type { DriverDay } from "./expected-km";

describe("offRoadDays — машина в ремонте или выведена из работы", () => {
  const WEEK = ["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09"];
  const dayOf = (iso: string) => iso.slice(0, 10);
  it("день начала и день конца ремонта — оба вне работы", () => {
    const events = [
      { createdAt: "2026-10-06T07:00:00Z", previousStatus: "active", newStatus: "in_maintenance" },
      { createdAt: "2026-10-07T15:00:00Z", previousStatus: "in_maintenance", newStatus: "active" },
    ];
    expect([...offRoadDays(events, WEEK, dayOf, "active")].sort()).toEqual(["2026-10-06", "2026-10-07"]);
  });
  it("выведена из работы без событий — вся неделя", () => {
    expect(offRoadDays([], WEEK, dayOf, "out_of_service").size).toBe(5);
  });
  it("резерв и база — в работе", () => {
    expect(offRoadDays([], WEEK, dayOf, "reserved").size).toBe(0);
    expect(offRoadDays([], WEEK, dayOf, "at_base").size).toBe(0);
  });
});

describe("flexDaysForVehicle — норма без тура", () => {
  const WEEK = ["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09"];
  const courier = (over: Partial<BoardEmployee> = {}): BoardEmployee => ({
    id: "c1", full_name: "c1", is_driver: true, is_flex: false, employed_since: "2024-01-01",
    internship_started_on: null, employed_until: null, archived_at: null, ...over,
  });
  const known = { employeeId: "c1", startKnown: true, fromFallback: false, rank: Date.parse("2026-01-01T00:00:00.000Z") };
  const input = (over: Partial<FlexDayInput> = {}): FlexDayInput => ({
    norm: 200, workdays: WEEK, holidays: new Map(), tourDays: new Set(),
    picks: new Map(WEEK.map((d) => [d, known])), isMainVehicle: () => true,
    employees: new Map([["c1", courier()]]), absences: [], marks: new Set(), offRoad: new Set(), tz: "Europe/Berlin",
    ...over,
  });
  const days = (rows: DriverDay[]) => rows.map((r) => r.day);

  it("рабочая неделя курьера — пять дней по норме, вне тура ноль", () => {
    expect(flexDaysForVehicle(input())).toEqual(WEEK.map((day) => ({ day, employeeId: "c1", tourKmNorm: 200, extraKm: 0, flex: true })));
  });
  it("норма не задана — ничего", () => {
    expect(flexDaysForVehicle(input({ norm: null }))).toEqual([]);
  });
  it("день с приписанным туром — без нормы", () => {
    expect(days(flexDaysForVehicle(input({ tourDays: new Set(["2026-10-06"]) })))).toEqual(["2026-10-05", "2026-10-07", "2026-10-08", "2026-10-09"]);
  });
  it("праздник и нерабочий день — без нормы", () => {
    const picks = new Map([...WEEK, "2026-10-10"].map((d) => [d, known]));
    expect(days(flexDaysForVehicle(input({ picks, holidays: new Map([["2026-10-07", "Feiertag"]]) })))).toEqual(["2026-10-05", "2026-10-06", "2026-10-08", "2026-10-09"]);
  });
  it("запасной ответ и отрезок «с начала времён» — без нормы", () => {
    const picks = new Map(WEEK.map((d) => [d, known]));
    picks.set("2026-10-05", { ...known, startKnown: false, rank: Number.NEGATIVE_INFINITY });
    picks.set("2026-10-06", { ...known, startKnown: false, fromFallback: true, rank: Number.NEGATIVE_INFINITY });
    picks.set("2026-10-07", null);
    expect(days(flexDaysForVehicle(input({ picks })))).toEqual(["2026-10-08", "2026-10-09"]);
  });
  it("в этот день его машина — другая: норма не этой машине", () => {
    expect(days(flexDaysForVehicle(input({ isMainVehicle: (day) => day !== "2026-10-08" })))).toEqual(["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-09"]);
  });
  it("не водитель — ничего; уволен после 07.10 и принят с 07.10 — только рабочие дни", () => {
    expect(flexDaysForVehicle(input({ employees: new Map([["c1", courier({ is_driver: false })]]) }))).toEqual([]);
    expect(days(flexDaysForVehicle(input({ employees: new Map([["c1", courier({ employed_until: "2026-10-07" })]]) })))).toEqual(["2026-10-05", "2026-10-06", "2026-10-07"]);
    expect(days(flexDaysForVehicle(input({ employees: new Map([["c1", courier({ employed_since: "2026-10-07" })]]) })))).toEqual(["2026-10-07", "2026-10-08", "2026-10-09"]);
  });
  it("отпуск и открытый больничный — без нормы", () => {
    const absences = [
      { employee_id: "c1", starts_on: "2026-10-06", ends_on: "2026-10-07", reason: "vacation" as const },
      { employee_id: "c1", starts_on: "2026-10-09", ends_on: null, reason: "sick" as const },
    ];
    expect(days(flexDaysForVehicle(input({ absences })))).toEqual(["2026-10-05", "2026-10-08"]);
  });
  it("Frei и «в другом месте» в листе курьеров — без нормы", () => {
    expect(days(flexDaysForVehicle(input({ marks: new Set(["c1|2026-10-05", "c1|2026-10-08"]) })))).toEqual(["2026-10-06", "2026-10-07", "2026-10-09"]);
  });
  it("машина в ремонте — без нормы", () => {
    expect(days(flexDaysForVehicle(input({ offRoad: new Set(["2026-10-09"]) })))).toEqual(["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08"]);
  });
  it("человек не найден среди сотрудников компании — ничего", () => {
    expect(flexDaysForVehicle(input({ employees: new Map() }))).toEqual([]);
  });
  it("признак FLEX не участвует", () => {
    expect(flexDaysForVehicle(input({ employees: new Map([["c1", courier({ is_flex: true })]]) }))).toHaveLength(5);
  });
});
```
(Импорты — в начало файла рядом с импортами Task 5.)

- [ ] **Step 2:** Run `npx vitest run src/lib/fuel-audit/plan-attribution.test.ts` — Expected: FAIL (`flexDaysForVehicle is not a function`).

- [ ] **Step 3: Реализовать** обе функции; `absenceOn` принимает изменяемый массив — скопировать `p.absences` один раз. JSDoc у `flexDaysForVehicle` — каждое условие одной строкой со ссылкой на спек § 2 и решение плана 9 (одна машина на человека в день).

- [ ] **Step 4:** Run `npx vitest run src/lib/fuel-audit/plan-attribution.test.ts && npx tsc --noEmit` — Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add src/lib/fuel-audit/plan-attribution.ts src/lib/fuel-audit/plan-attribution.test.ts
git commit -m "feat(fuel-audit): дни по норме для курьера без тура — только когда он работал

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 7: Сборка дней плана по всем машинам

**Files:**
- Modify: `src/lib/fuel-audit/plan-attribution.ts`
- Test: `src/lib/fuel-audit/plan-attribution.test.ts`

**Interfaces:**
- Consumes: `pickVehicleDriverOnDay`, `AssignmentSpan` (Task 2 / `@/lib/fleet/driver-at`), `PlanContext` (Task 4), `vehicleOfDriver`, `attributeTourDays`, `tourDriverDays` (Task 5), `offRoadDays`, `flexDaysForVehicle` (Task 6), `StatusEvent`, `dateIn` (`@/lib/i18n/datetime`), `toNumOrNull` (`./recompute-diff`).
- Produces:
  ```ts
  export type PlanVehicle = { id: string; organizationId: string; status: string; assignedEmployeeId: string | null };
  export type BuildDriverDaysInput = {
    vehicles: readonly PlanVehicle[];
    spans: Readonly<Record<string, readonly AssignmentSpan[]>>;            // журнал по машинам
    dayBounds: ReadonlyMap<string, { from: string; to: string }>;          // день → [from, to) в UTC
    plan: PlanContext;
    tourNorms: ReadonlyMap<string, number | null>;
    extraKm: ReadonlyMap<string, number | null>;
    statusEvents: Readonly<Record<string, readonly StatusEvent[]>>;
    flexNorms: ReadonlyMap<string, number | null>;                         // локация → норма
    workdaysOf: (vehicleId: string) => readonly string[] | undefined;
    holidaysOf: (vehicleId: string) => ReadonlyMap<string, string>;
    tz: string;
  };
  export function buildDriverDays(p: BuildDriverDaysInput): Record<string, DriverDay[]>;
  export function flexNormMap(res: { data: { organization_id: string; flex_km_norm: number | string | null }[] | null; error: { message: string } | null }): Map<string, number | null>;
  ```

Алгоритм `buildDriverDays` (порядок важен):
1. Для каждого дня `dayBounds`: `picks(day)` = машина → `pickVehicleDriverOnDay(spans[v.id] ?? [], from, to, v.assignedEmployeeId)`; `reverse(day)` = `vehicleOfDriver(picks(day))`. `vehicleOf = (day, emp) => reverse(day)?.get(emp) ?? null`.
2. `attributed = attributeTourDays(plan.days, vehicleOf)`.
3. `employees` — `Map` по id из `plan.employees`; `marks` — `Set` строк `${employeeId}|${day}` из `plan.marks`.
4. Для каждой машины: `tourRows = attributed.get(v.id) ?? []`; `workdays = workdaysOf(v.id) ?? []`; `flex = flexDaysForVehicle({ norm: flexNorms.get(v.organizationId) ?? null, workdays, holidays: holidaysOf(v.id), tourDays: new Set(tourRows.map(r => r.day)), picks: день → picks(day).get(v.id) ?? null, isMainVehicle: (day, emp) => vehicleOf(day, emp) === v.id, employees, absences: plan.absences, marks, offRoad: offRoadDays(statusEvents[v.id] ?? [], workdays, (at) => dateIn(at, tz), v.status), tz })`; `out[v.id] = [...tourDriverDays(tourRows, tourNorms, extraKm), ...flex]`. У каждой машины есть ключ, пусть с пустым массивом.

`flexNormMap`: ошибка — пустая карта (норма молчит, остальные правила считаются); иначе `organization_id → toNumOrNull(flex_km_norm)`.

- [ ] **Step 1: Failing tests:**

```ts
import { buildDriverDays, flexNormMap, type BuildDriverDaysInput } from "./plan-attribution";
import { expectedKm } from "./expected-km";
import { addDays } from "./period";
import type { AssignmentSpan } from "@/lib/fleet/driver-at";

describe("buildDriverDays — неделя с подменой и курьером без тура", () => {
  const DAYS = ["2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-09"];
  const dayBounds = new Map(DAYS.map((d) => [d, { from: `${d}T00:00:00.000Z`, to: `${addDays(d, 1)}T00:00:00.000Z` }]));
  const span = (employeeId: string, assignedAt = "2026-01-01T00:00:00.000Z", releasedAt: string | null = null): AssignmentSpan =>
    ({ employeeId, assignedAt, releasedAt, startKnown: true });
  const person = (id: string) => ({ id, full_name: id, is_driver: true, is_flex: false, employed_since: "2024-01-01", internship_started_on: null, employed_until: null, archived_at: null });
  const base = (over: Partial<BuildDriverDaysInput> = {}): BuildDriverDaysInput => ({
    vehicles: [
      { id: "vS", organizationId: "L1", status: "active", assignedEmployeeId: "s" },
      { id: "vF", organizationId: "L1", status: "active", assignedEmployeeId: "c" },
      { id: "vX", organizationId: "L1", status: "active", assignedEmployeeId: null },
    ],
    spans: { vS: [span("s")], vF: [span("c")] },
    dayBounds,
    plan: {
      // Штатный s ведёт t1 пн–ср, чт–пт в отпуске — тур ведёт r, у которого машины нет.
      days: DAYS.map((day) => ({ day, tourId: "t1", employeeId: day < "2026-10-08" ? "s" : "r", stammId: "s" })),
      employees: [person("s"), person("r"), person("c")],
      absences: [
        { employee_id: "s", starts_on: "2026-10-08", ends_on: "2026-10-09", reason: "vacation" },
        { employee_id: "c", starts_on: "2026-10-09", ends_on: "2026-10-09", reason: "sick" },
      ],
      marks: [],
    },
    tourNorms: new Map([["t1", 150], ["t2", 150]]),
    extraKm: new Map<string, number | null>([["s", 10], ["r", 20], ["c", null], ["old", 10]]),
    statusEvents: {},
    flexNorms: new Map([["L1", 200]]),
    workdaysOf: () => DAYS,
    holidaysOf: () => new Map(),
    tz: "Europe/Berlin",
    ...over,
  });

  it("машина штатного получает все пять дней тура: три его и два подменного", () => {
    const out = buildDriverDays(base());
    expect(out.vS).toEqual([
      ...DAYS.slice(0, 3).map((day) => ({ day, employeeId: "s", tourKmNorm: 150, extraKm: 10 })),
      ...DAYS.slice(3).map((day) => ({ day, employeeId: "r", tourKmNorm: 150, extraKm: 20 })),
    ]);
    // 3 × 160 + 2 × 170. По прежнему правилу было бы 3 × 160: дни подменного терялись.
    expect(expectedKm(out.vS)?.km).toBe(820);
    expect(expectedKm(out.vS)?.byDriver.map((b) => [b.employeeId, b.days])).toEqual([["s", 3], ["r", 2]]);
  });

  it("машина курьера без тура — норма в рабочие дни, кроме больничного", () => {
    const out = buildDriverDays(base());
    expect(out.vF).toEqual(DAYS.slice(0, 4).map((day) => ({ day, employeeId: "c", tourKmNorm: 200, extraKm: 0, flex: true })));
    expect(expectedKm(out.vF)).toMatchObject({ km: 800, flexDays: 4, flexNorm: 200 });
    expect(out.vX).toEqual([]);
  });

  it("один тур-день — одной машине во всём парке", () => {
    const out = buildDriverDays(base());
    const tourRows = Object.values(out).flat().filter((d) => !d.flex);
    expect(tourRows).toHaveLength(DAYS.length);
  });

  it("машина в ремонте со вторника — норма только в понедельник", () => {
    const statusEvents = { vF: [{ createdAt: "2026-10-06T07:00:00Z", previousStatus: "active", newStatus: "in_maintenance" }] };
    expect(buildDriverDays(base({ statusEvents })).vF.map((d) => d.day)).toEqual(["2026-10-05"]);
  });

  it("норма локации не задана — у курьера плана нет, как раньше", () => {
    expect(buildDriverDays(base({ flexNorms: new Map() })).vF).toEqual([]);
  });

  it("передача машины посреди дня: прежний водитель в этот день без машины", () => {
    // old на vH до 07.10 10:00 UTC, дальше new. old ведёт свой тур t2 06.10 и 07.10.
    const out = buildDriverDays(base({
      vehicles: [{ id: "vH", organizationId: "L1", status: "active", assignedEmployeeId: "new" }],
      spans: { vH: [span("old", "2026-01-01T00:00:00.000Z", "2026-10-07T10:00:00.000Z"), span("new", "2026-10-07T10:00:00.000Z")] },
      plan: {
        days: [
          { day: "2026-10-06", tourId: "t2", employeeId: "old", stammId: "old" },
          { day: "2026-10-07", tourId: "t2", employeeId: "old", stammId: "old" },
        ],
        employees: [person("old"), person("new")],
        absences: [],
        marks: [],
      },
      flexNorms: new Map(),
    }));
    expect(out.vH).toEqual([{ day: "2026-10-06", employeeId: "old", tourKmNorm: 150, extraKm: 10 }]);
  });
});

describe("flexNormMap — нормы локаций из tour_settings", () => {
  it("числа и пустые значения по локациям; строка из базы — число", () => {
    const m = flexNormMap({ data: [{ organization_id: "L1", flex_km_norm: 200 }, { organization_id: "L2", flex_km_norm: null }, { organization_id: "L3", flex_km_norm: "180" }], error: null });
    expect([...m.entries()]).toEqual([["L1", 200], ["L2", null], ["L3", 180]]);
  });
  it("таблица не читается — пустая карта: норма молчит, остальное считается", () => {
    expect(flexNormMap({ data: null, error: { message: 'relation "public.tour_settings" does not exist' } }).size).toBe(0);
  });
});
```

- [ ] **Step 2:** Run `npx vitest run src/lib/fuel-audit/plan-attribution.test.ts` — Expected: FAIL (`buildDriverDays is not a function`).

- [ ] **Step 3: Реализовать** `buildDriverDays` по алгоритму выше и `flexNormMap`.

- [ ] **Step 4:** Run `npx vitest run src/lib/fuel-audit/plan-attribution.test.ts && npx tsc --noEmit` — Expected: PASS.

- [ ] **Step 5: Commit**
```bash
git add src/lib/fuel-audit/plan-attribution.ts src/lib/fuel-audit/plan-attribution.test.ts
git commit -m "feat(fuel-audit): buildDriverDays — дни плана всех машин по журналу закреплений

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 8: Пересчёт находок считает план по-новому

**Files:**
- Modify: `src/lib/fuel-audit/findings-server.ts` (импорты стр. 32, 36; `tourDayIndex`/`VehicleDay`/`driverDaysForVehicle` стр. 295–337; `loadPlanDays` стр. 666–688; первая волна стр. 839–890; вторая волна и `planDays` стр. 943–986; блок дней машины стр. 1028–1054; `events` стр. 1072–1075; `workdaysByLocation` стр. 1139–1146)
- Modify: `src/lib/fuel-audit/findings-server.test.ts` (импорты стр. 9–14; удалить `describe("driverDaysForVehicle …")` стр. 456–492 — его случаи перенесены в Task 5 `tourDriverDays`)
- Modify: `src/lib/fuel-audit/company-wide-seams.guard.test.ts` (тест «движок: машины и их данные…», стр. ~96–115)
- Modify: `src/lib/assistant/app-guide.ts` (раздел «ПРОБЕГ К НОРМЕ», стр. ~3615–3654)

**Interfaces:**
- Consumes: `loadPlanContext`, `mergePlanContexts`, `PlanContext`, `planDays` (Task 4); `buildDriverDays`, `flexNormMap` (Task 7); существующие `locationWeek`, `vehicleHolidays`, `monthKmPass`.
- Produces: `recomputeFindings` с прежней сигнатурой; из модуля уходят `tourDayIndex`, `VehicleDay`, `driverDaysForVehicle` (других потребителей нет — проверено `grep`); реэкспорт `driverOfVehicleOnDay`/`AssignmentSpan` остаётся.

- [ ] **Step 1: Failing guard.** В `company-wide-seams.guard.test.ts`, тест «движок: машины и их данные — по локациям компании…»: добавить `"tour_settings"` в список таблиц, читаемых `.in("organization_id", companyIds)`, и строки
```ts
    expect(body).toContain("buildDriverDays(");
    expect(body).not.toContain("driverDaysForVehicle(");
```
Run `npx vitest run src/lib/fuel-audit/company-wide-seams.guard.test.ts` — Expected: FAIL на `tour_settings`.

- [ ] **Step 2: Проводка.**
  - `loadPlanDays(db, orgId, from, to, today, week, tz: string): Promise<PlanContext>` — куски окна как сейчас, каждый `loadPlanContext(db as unknown as Parameters<typeof loadPlanContext>[0], orgId, start, stop, today, week, tz)`, результат `mergePlanContexts(parts)`; в `catch` — `console.error` как сейчас и `mergePlanContexts([])` (K без плана молчит).
  - Первая волна: восьмой элемент `db.from("tour_settings").select("organization_id, flex_km_norm").in("organization_id", companyIds)` (строк — по числу локаций, без `readAll`); НЕ через `failed(...)`: ошибка — `console.error("[fuel-audit] findings tour settings", error.message)`, дальше `flexNormMap(...)` даёт пустую карту.
  - Вторая волна: `loadPlanDays(..., locationWeek(loc, company.head), zone)`; `const plan = mergePlanContexts(planDaysByLocation)` вместо `.flat()`.
  - `workdaysByLocation` строится до дней машин (вынести из ветки `kMonths`, та использует готовую карту); `vehicleLocation` — тоже выше.
  - `dayBounds` — по объединению рабочих дней всех локаций (`[...new Set([...workdaysByLocation.values()].flat())].sort()`), а не по дням туров: у локации без туров иначе нет ни одного дня для нормы.
  - Карта `events` (статусы) — до дней машин.
  - Вместо цикла стр. 1039–1054: `const driverDays = buildDriverDays({ vehicles: vehicles.data.map((v) => ({ id: v.id, organizationId: v.organization_id, status: v.status, assignedEmployeeId: v.assigned_employee_id })), spans, dayBounds, plan, tourNorms, extraKm, statusEvents: events, flexNorms, workdaysOf: (id) => workdaysByLocation.get(vehicleLocation.get(id) ?? ""), holidaysOf: (id) => vehicleHolidays[id] ?? holidays, tz: zone })`; `spans` — запись машина → `AssignmentSpan[]` из `assignments.data` (то же отображение, что сейчас стр. 1042–1047).
  - Удалить `tourDayIndex`, `VehicleDay`, `driverDaysForVehicle` и неиспользуемые импорты (`loadTourDays`, `TourDay`).
  - В `findings-server.test.ts` убрать `driverDaysForVehicle`, `tourDayIndex` из импорта и блок их тестов.

- [ ] **Step 3: Справочник ассистента** (`app-guide.ts`, раздел «ПРОБЕГ К НОРМЕ»). После предложения о НОРМЕ («…один раз в день); праздники вычитаются.») вставить:
  «Тур дня считается той машине, на которой его реально везли: машине того, кто вёл тур в этот день, по журналу закреплений; у него машины нет — машине штатного водителя тура (так подменный на машине коллеги в отпуске или на больничном даёт этой машине план). Тур никто не вёл — плана нет. Для курьера без тура в «Операции → Туры» задаётся примерная «Норма, км» в день — строка «Курьеры без тура (FLEX)», одна на локацию. Она идёт в план машины в рабочий день, когда машине не приписан ни один тур, за машиной по журналу закреплён курьер, он работает, у него нет отпуска, больничного, отметки Frei или «в другом месте» в листе курьеров, а машина не в ремонте и не выведена из работы; километры «Sammelpunkt → Depot → Sammelpunkt» в такой день не прибавляются. В карточке находки тогда написано «из них по норме без тура: N × 200 км». Норма не задана — всё как раньше.»
  В описании «Пробег: план неполный» заменить «(закреплённый водитель тур не вёл или машина ни за кем)» на «(машине не приписан ни тур, ни день по норме без тура)». После «Заполнил норму сегодня — пересчитаются эти два месяца.» добавить: «Так же с нормой без тура: после её сохранения находка «план неполный» может стать «в норме» или «перепробегом»; решение человека под находкой остаётся, закрытые месяцы не пересчитываются.»

- [ ] **Step 4:** Run `npx vitest run src/lib/fuel-audit src/lib/assistant/app-guide.test.ts src/lib/tourenplanung && npx tsc --noEmit && npm run lint` — Expected: PASS, без ошибок.

- [ ] **Step 5: Commit**
```bash
git add src/lib/fuel-audit/findings-server.ts src/lib/fuel-audit/findings-server.test.ts src/lib/fuel-audit/company-wide-seams.guard.test.ts src/lib/assistant/app-guide.ts
git commit -m "feat(fuel-audit): план пробега — тур машине, на которой ехал, и норма для курьеров без тура

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 9: Фраза карточки и выгрузки про дни по норме

**Files:**
- Modify: `src/lib/fuel-audit/findings-query.ts` (`FindingText` стр. 108–113; `case "K"` стр. 361–413)
- Modify: `src/lib/fuel-audit/audit-export-rows.ts` (стр. ~90–98)
- Modify: `src/lib/i18n/messages.ts` (через скрипт)
- Test: `src/lib/fuel-audit/findings-query.test.ts`, `src/lib/fuel-audit/audit-export-rows.test.ts`

**Interfaces:**
- Consumes: `details.flexDays`, `details.flexNorm` (Task 3).
- Produces:
  ```ts
  export type FindingText = { key: string; values: Record<string, string>; extra?: { key: string; values: Record<string, string> };
    /** Дни плана по норме без тура (286): «из них по норме без тура: N × 200 км». */
    flex?: { key: string; values: Record<string, string> } };
  /** Части второй строки карточки по порядку: подробность расчёта, дни по норме, «где меняют норму». */
  export function secondLine(text: FindingText, opts: { canOpenTours: boolean }): { key: string; values: Record<string, string> }[];
  ```
  `findingText` для месячной K с `flexDays > 0` во всех трёх ветках (`auditTextOverKm`, `auditTextKmPlanGaps`, `auditTextKmReadings`) ставит `flex: { key: "auditTextKmFlexDays", values: { days: fmt.num(flexDays), norm: fmt.num(flexNorm) } }`. `secondLine` = `[extra?, flex?, flex && canOpenTours ? { key: "auditKmFlexWhere", values: {} } : —]`. Выгрузка: столбец подробности — `secondLine(text, { canOpenTours: false })` через `l.tf`, соединённые « · ».

Ключи (остальные четыре локали — переводит исполнитель по глоссарию):

| Ключ | de | ru |
|---|---|---|
| `auditTextKmFlexDays` | `davon nach Norm ohne Tour: {days} × {norm} km` | `из них по норме без тура: {days} × {norm} км` |
| `auditKmFlexWhere` | `die Norm änderst du unter „Tagesgeschäft → Touren“` | `норму меняют в «Операции → Туры»` |

- [ ] **Step 1: Failing tests** — в `findings-query.test.ts` (добавить `secondLine` в импорт из `./findings-query`):

```ts
describe("пробег: дни по норме без тура (286)", () => {
  const withFlex = { ...SAMPLES["K:month"].details, flexDays: 11, flexNorm: 200 };

  it("карточка называет число дней и норму", () => {
    const text = findingText({ rule: "K", severity: "soft", details: withFlex }, fmt);
    expect(text.flex).toEqual({ key: "auditTextKmFlexDays", values: { days: "11", norm: "200" } });
  });
  it("и у «план неполный», и у «проверь показания»", () => {
    for (const sample of ["K:plan_gaps", "K:readings"]) {
      const text = findingText({ rule: "K", severity: "soft", details: { ...SAMPLES[sample].details, flexDays: 3, flexNorm: 180 } }, fmt);
      expect(text.flex?.values).toEqual({ days: "3", norm: "180" });
    }
  });
  it("без дней по норме — строки нет", () => {
    expect(findingText({ rule: "K", severity: "soft", details: SAMPLES["K:month"].details }, fmt).flex).toBeUndefined();
    expect(findingText({ rule: "K", severity: "soft", details: { ...SAMPLES["K:month"].details, flexDays: 0, flexNorm: 200 } }, fmt).flex).toBeUndefined();
  });
  it("вторая строка: «где меняют» — только тому, кто откроет «Туры»", () => {
    const text = findingText({ rule: "K", severity: "soft", details: withFlex }, fmt);
    expect(secondLine(text, { canOpenTours: true }).map((p) => p.key)).toEqual(["auditTextKmSpanSources", "auditTextKmFlexDays", "auditKmFlexWhere"]);
    expect(secondLine(text, { canOpenTours: false }).map((p) => p.key)).toEqual(["auditTextKmSpanSources", "auditTextKmFlexDays"]);
  });
  it("без дней по норме «где меняют» не пишется никому", () => {
    const text = findingText({ rule: "K", severity: "soft", details: SAMPLES["K:month"].details }, fmt);
    expect(secondLine(text, { canOpenTours: true }).map((p) => p.key)).toEqual(["auditTextKmSpanSources"]);
    expect(secondLine({ key: "x", values: {} }, { canOpenTours: true })).toEqual([]);
  });
});
```

В `audit-export-rows.test.ts`:
```ts
  it("подробность пробега несёт дни по норме без тура, без «где меняют»", () => {
    const details = {
      km: 4500, expectedKm: 3520, percent: 28, tolerancePercent: 15, limit: 4048, days: 22, skipped: 0, holidays: 0, drivers: 2,
      byDriver: "e9:11:2200;e1:11:1320", fromDay: "2026-09-01", toDay: "2026-09-30", fromKm: 10000, toKm: 14500,
      fromSource: "manual", toSource: "manual", workdays: 22,
    };
    expect(findingSheet([row({ rule: "K", severity: "soft", details: { ...details, flexDays: 11, flexNorm: 200 } })], l).rows[0][4])
      .toBe("auditTextKmSpanSources · auditTextKmFlexDays");
    expect(findingSheet([row({ rule: "K", severity: "soft", details })], l).rows[0][4]).toBe("auditTextKmSpanSources");
  });
```
(внутри `describe("findingSheet")`).

- [ ] **Step 2:** Run `npx vitest run src/lib/fuel-audit/findings-query.test.ts src/lib/fuel-audit/audit-export-rows.test.ts` — Expected: FAIL.

- [ ] **Step 3: Ключи словаря** — `npm run i18n:add -- auditTextKmFlexDays "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"` и `npm run i18n:add -- auditKmFlexWhere …` (de и ru — из таблицы; ro, en, tr, pl — перевести; en, например, «of these by the no-tour norm: {days} × {norm} km» и «the norm is changed in Daily operations → Tours»; названия разделов — как в ключах `toolsDaily` и `toursTitle` каждой локали).

- [ ] **Step 4: Реализовать** `flex` в `findingText`, `secondLine` и столбец выгрузки.

- [ ] **Step 5:** Run `npx vitest run src/lib/fuel-audit src/lib/i18n && npx tsc --noEmit` — Expected: PASS (паритет, `keys-exist`, глоссарий).

- [ ] **Step 6: Commit**
```bash
git add src/lib/fuel-audit/findings-query.ts src/lib/fuel-audit/findings-query.test.ts src/lib/fuel-audit/audit-export-rows.ts src/lib/fuel-audit/audit-export-rows.test.ts src/lib/i18n/messages.ts
git commit -m "feat(fuel-audit): находка о пробеге называет дни по норме без тура

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 10: Вторая строка карточки на экране месяца

**Files:**
- Modify: `src/components/fuel-audit/finding-list.tsx` (`FindingListShared` стр. 74–107; деструктуризация стр. 109–126; вывод `text.extra` стр. ~196–200)
- Modify: `src/app/(app)/fuel/audit/[month]/page.tsx` (объект `shared`, стр. ~344–347)

**Interfaces:**
- Consumes: `secondLine` (Task 9); `isAdmin`, `hasModuleAccess` (уже импортированы на странице, стр. 20).
- Produces: `FindingListShared.canOpenTours?: boolean` — «человек откроет «Операции → Туры»» (по умолчанию `false`).

- [ ] **Step 1: Реализовать.** `FindingList` берёт `canOpenTours = false` и вместо блока `text.extra` рисует один `<p>` (те же классы) с `secondLine(text, { canOpenTours }).map((p) => tFormat(locale, p.key, p.values)).join(" · ")`, если частей больше нуля. Ссылки нет — только слова (решение плана 12; сторож `no-underline-links.test.ts`). Страница: `canOpenTours: isAdmin(session) || hasModuleAccess(session, "scheduling") || hasModuleAccess(session, "hr")` в объекте `shared`.

- [ ] **Step 2:** Run `npx tsc --noEmit && npx vitest run src/components/fuel-audit src/lib/fuel-audit && npm run lint` — Expected: PASS.

- [ ] **Step 3:** Run `npm run build` — Expected: сборка без ошибок. (Сборка перезаписывает `.next`: если контроллер держит `next start` на :3100, сообщить ему в отчёте.)

- [ ] **Step 4: Commit**
```bash
git add src/components/fuel-audit/finding-list.tsx "src/app/(app)/fuel/audit/[month]/page.tsx"
git commit -m "feat(fuel-audit): карточка пробега — дни по норме и где её меняют

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 11: Сохранение нормы — действие и чтение

**Files:**
- Create: `src/lib/tours/norm-input.ts`, `src/lib/tours/norm-input.test.ts`
- Modify: `src/lib/actions/scheduling.ts` (стр. 193–212 — `MAX_KM_NORM`, `parseNorm` уезжают; `saveTourNorms` стр. 233 — на `parseKmNorm`; новое действие после `saveTourNorms`)
- Create: `src/lib/actions/scheduling-flex-norm.test.ts`
- Modify: `src/lib/tours/query.ts`

**Interfaces:**
- Consumes: `tour_settings` (Task 1); в `scheduling.ts` — `requireSchedulingAccess`, `recomputeExpectedKm`, `recordAuditEvent`, `trackAction`, `createClient`.
- Produces:
  ```ts
  // norm-input.ts
  export const MAX_KM_NORM = 2000;
  /** Норма из поля: число 1..2000; пусто (null, "", пробелы) — "skip"; иначе null (ошибка ввода). Пробелы и точки разрядов убираются. */
  export function parseKmNorm(value: unknown): number | null | "skip";
  // scheduling.ts
  export type FlexNormResult = { ok: boolean; error?: string; saved?: boolean };
  export async function saveFlexNorm(input: { kmNorm?: number | string | null; clear?: boolean }): Promise<FlexNormResult>;
  // tours/query.ts
  /** Норма локации для курьеров без тура; строки нет или сбой чтения — null. */
  export async function getFlexNorm(orgId: string): Promise<number | null>;
  ```
  `saveFlexNorm`: гард `requireSchedulingAccess()`; `clear === true` → значение `null`, иначе `parseKmNorm(kmNorm)`: `"skip"` → `{ ok: false, error: "tourNormNothing" }`, `null` → `{ ok: false, error: "tourNormBad" }`. Читает текущее (`from("tour_settings").select("flex_km_norm").eq("organization_id", orgId).maybeSingle()`; ошибка → `{ ok: false, error: "error" }`); не изменилось → `{ ok: true, saved: false }` без записи и пересчёта. Иначе `upsert({ organization_id: orgId, flex_km_norm: value }, { onConflict: "organization_id" }).select("organization_id")`; ошибка → `{ ok: false, error: "error" }`; ноль строк → `{ ok: false, error: "Forbidden" }`. Успех: `recordAuditEvent({ organizationId: orgId, actorId: session.userId, entityType: "tour_settings", entityId: null, action: "flex_norm_saved", payload: { from, to } })` в `try/catch` (провал — `console.error`, норма остаётся), `trackAction(session, "saveFlexNorm", "ok")`, `revalidatePath("/daily/tours")`, `await recomputeExpectedKm(session, "flex norm")`, `revalidatePath("/fuel", "layout")`; `{ ok: true, saved: true }`.

- [ ] **Step 1: Failing tests** — `norm-input.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { MAX_KM_NORM, parseKmNorm } from "./norm-input";

describe("parseKmNorm — число нормы из поля", () => {
  it("пусто — пропуск, а не ноль", () => {
    for (const v of [null, undefined, "", "   "]) expect(parseKmNorm(v)).toBe("skip");
  });
  it("целые 1..2000, разряды пробелом и точкой", () => {
    expect(parseKmNorm(200)).toBe(200);
    expect(parseKmNorm("200")).toBe(200);
    expect(parseKmNorm("1 240")).toBe(1240);
    expect(parseKmNorm("1.240")).toBe(1240);
    expect(parseKmNorm(MAX_KM_NORM)).toBe(2000);
  });
  it("ноль, сверх потолка, дробь и буквы — ошибка", () => {
    for (const v of [0, "0", 2001, "2001", 12.5, "12,5", "abc", {}]) expect(parseKmNorm(v)).toBeNull();
  });
});
```

`scheduling-flex-norm.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

let stored: { flex_km_norm: number | null } | null = null;
let upsertRows: unknown[] = [{ organization_id: "org-1" }];
const upserts: Record<string, unknown>[] = [];
let editModules = new Set(["scheduling"]);

function db() {
  return {
    from(table: string) {
      let op = "select";
      const b = {
        select: () => b,
        eq: () => b,
        maybeSingle: () => b,
        upsert: (row: Record<string, unknown>) => { op = "upsert"; upserts.push({ table, ...row }); return b; },
        then: (resolve: (r: { data: unknown; error: null }) => unknown) =>
          resolve(op === "upsert" ? { data: upsertRows, error: null } : { data: stored, error: null }),
      };
      return b;
    },
  };
}

const audit = vi.hoisted(() => ({ recordAuditEvent: vi.fn() }));
const recompute = vi.hoisted(() => ({ recomputeFindingsQuietly: vi.fn(async () => {}), currentAndPreviousHalves: () => ["2026-11-H1", "2026-10-H2"] }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => db() }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({ userId: "u1", organization: { id: "org-1", timezone: "Europe/Berlin" } }),
  hasOrgContext: () => true,
  canEditModule: (_s: unknown, m: string) => editModules.has(m),
  refuseEdit: () => Object.assign(new Error("Forbidden"), { digest: "Forbidden" }),
}));
vi.mock("@/lib/audit/log", () => audit);
vi.mock("@/lib/activity/track-server", () => ({ trackAction: async () => {} }));
vi.mock("@/lib/fuel-audit/findings-server", () => recompute);

const { saveFlexNorm } = await import("./scheduling");

beforeEach(() => {
  stored = null;
  upsertRows = [{ organization_id: "org-1" }];
  upserts.length = 0;
  editModules = new Set(["scheduling"]);
  vi.clearAllMocks();
});

describe("saveFlexNorm — норма для курьеров без тура", () => {
  it("новая норма: запись, журнал аудита, пересчёт двух месяцев", async () => {
    expect(await saveFlexNorm({ kmNorm: "200" })).toEqual({ ok: true, saved: true });
    expect(upserts).toEqual([{ table: "tour_settings", organization_id: "org-1", flex_km_norm: 200 }]);
    expect(audit.recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      organizationId: "org-1", actorId: "u1", entityType: "tour_settings", action: "flex_norm_saved", payload: { from: null, to: 200 },
    }));
    expect(recompute.recomputeFindingsQuietly).toHaveBeenCalledTimes(1);
    expect(recompute.recomputeFindingsQuietly).toHaveBeenCalledWith("org-1", "Europe/Berlin", "scheduling: flex norm", { halves: ["2026-11-H1", "2026-10-H2"] });
  });
  it("кадровик без планирования тоже может", async () => {
    editModules = new Set(["hr"]);
    expect((await saveFlexNorm({ kmNorm: 180 })).ok).toBe(true);
  });
  it("то же число — успех без записи и без пересчёта", async () => {
    stored = { flex_km_norm: 200 };
    expect(await saveFlexNorm({ kmNorm: "200" })).toEqual({ ok: true, saved: false });
    expect(upserts).toEqual([]);
    expect(recompute.recomputeFindingsQuietly).not.toHaveBeenCalled();
  });
  it("убрать норму — запись null", async () => {
    stored = { flex_km_norm: 200 };
    expect(await saveFlexNorm({ clear: true })).toEqual({ ok: true, saved: true });
    expect(upserts).toEqual([{ table: "tour_settings", organization_id: "org-1", flex_km_norm: null }]);
    expect(audit.recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ payload: { from: 200, to: null } }));
  });
  it("ноль строк в ответе — отказ, без журнала и пересчёта", async () => {
    upsertRows = [];
    expect(await saveFlexNorm({ kmNorm: 200 })).toEqual({ ok: false, error: "Forbidden" });
    expect(audit.recordAuditEvent).not.toHaveBeenCalled();
    expect(recompute.recomputeFindingsQuietly).not.toHaveBeenCalled();
  });
  it("число вне 1..2000 и пустое поле — коды, без записи", async () => {
    expect(await saveFlexNorm({ kmNorm: "2001" })).toEqual({ ok: false, error: "tourNormBad" });
    expect(await saveFlexNorm({ kmNorm: "" })).toEqual({ ok: false, error: "tourNormNothing" });
    expect(upserts).toEqual([]);
  });
  it("без права «изменять» в планировании и кадрах — отказ до базы", async () => {
    editModules = new Set(["fleet"]);
    await expect(saveFlexNorm({ kmNorm: 200 })).rejects.toMatchObject({ digest: "Forbidden" });
    expect(upserts).toEqual([]);
  });
});
```

- [ ] **Step 2:** Run `npx vitest run src/lib/tours/norm-input.test.ts src/lib/actions/scheduling-flex-norm.test.ts` — Expected: FAIL (модуля и действия нет).

- [ ] **Step 3: Реализовать.** `norm-input.ts` — тело нынешнего `parseNorm` из `scheduling.ts` (стр. 206–217) дословно, под новым именем; `scheduling.ts` импортирует `parseKmNorm`/`MAX_KM_NORM` и удаляет свои копии, `saveTourNorms` зовёт `parseKmNorm`. `saveFlexNorm` — по Interfaces. `getFlexNorm` в `tours/query.ts` — `createClient()`, `maybeSingle()`, ошибка — `console.error("[tours] flex norm read:", …)` и `null`; явный список колонок.

- [ ] **Step 4:** Run `npx vitest run src/lib/tours src/lib/actions/scheduling-flex-norm.test.ts src/lib/actions/scheduling-leave.test.ts src/lib/actions/all-scope-refusal.test.ts src/lib/qa && npx tsc --noEmit && npm run lint` — Expected: PASS.

- [ ] **Step 5:** Проверка исполнением в базе — не нужна (RLS проверен в Task 1); карта действий: `npm run qa:map && npm run qa:grants` — Expected: код 0, `tour_settings` без нарушений.

- [ ] **Step 6: Commit**
```bash
git add src/lib/tours/norm-input.ts src/lib/tours/norm-input.test.ts src/lib/actions/scheduling.ts src/lib/actions/scheduling-flex-norm.test.ts src/lib/tours/query.ts qa/map.json
git commit -m "feat(tours): saveFlexNorm — норма для курьеров без тура с журналом и пересчётом

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 12: Строка «Курьеры без тура (FLEX)» на экране «Туры»

**Files:**
- Create: `src/components/tours/flex-norm-row.tsx`, `src/components/tours/flex-norm-row.test.tsx`
- Modify: `src/components/tours/tour-manager.tsx` (пропсы стр. 37–48; вывод сразу после блока `tours.length === 0 ? … : <ul>` стр. 175–193)
- Modify: `src/app/(app)/daily/tours/page.tsx`
- Modify: `src/lib/i18n/messages.ts` (через скрипт), `src/lib/assistant/app-guide.ts` (раздел «ТУРЫ (/daily/tours)», стр. ~1870–1885, и строка FAQ ~6715)

**Interfaces:**
- Consumes: `saveFlexNorm`, `FlexNormResult` (Task 11), `getFlexNorm` (Task 11), `isAllScope` (`@/lib/auth/scope`), `depotLabel` (`@/lib/auth/active-org`), ключи `tourNorm`, `tourNormNone`, `tourNormClear`, `km`, `save`.
- Produces:
  ```ts
  export function FlexNormRow(props: { norm: number | null; locationName: string; canEdit: boolean }): JSX.Element;
  // TourManager: новый необязательный проп
  flexRow?: React.ReactNode
  ```

Вёрстка строки (решение плана 13): карточка `rounded-2xl bg-card p-3 shadow-sm` сразу под списком туров; заголовок `toursFlexRowTitle` (`text-sm font-semibold`), подсказка `toursFlexRowHint` с `{name}` (`text-xs text-muted-foreground`). С правом: подпись `tourNorm`, поле `type="text" inputMode="numeric"` (как у тура; при пустой норме placeholder `tourNormNone`), `km`, кнопка `save` — неактивна, пока поле пусто или равно сохранённому; кнопка `tourNormClear` — только когда норма задана, сразу сохраняет `{ clear: true }`. Результат: успех — `toursFlexSaved` в `role="status"` и `router.refresh()`; ошибка — `tError(res.error)` в `role="alert"`; исключение — `tError(errorCode(e))`. Без права — одна строка «`tourNorm`: 200 `km`» или «`tourNorm`: `tourNormNone`». Нет «Изменить», «В архив», «Переименовать». Режим «Все локации» — строки нет (страница не передаёт `flexRow`).

Ключи:

| Ключ | de | ru |
|---|---|---|
| `toursFlexRowTitle` | `Kuriere ohne Tour (FLEX)` | `Курьеры без тура (FLEX)` |
| `toursFlexRowHint` | `Ungefähre Kilometer pro Tag für einen Kurier, der an diesem Tag keine Tour hat. Gezählt an Arbeitstagen ohne Urlaub und Krankmeldung. Standort: {name}` | `Примерный пробег в день для курьера, у которого в этот день нет тура. Считается в рабочие дни без отпуска и больничного. Локация: {name}` |
| `toursFlexSaved` | `Norm gespeichert` | `Норма сохранена` |

- [ ] **Step 1: Ключи словаря** — три вызова `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"` (ro, en, tr, pl — перевести; «FLEX» не переводится; en: «Couriers without a tour (FLEX)»).

- [ ] **Step 2: Failing test** `flex-norm-row.test.tsx`:

```tsx
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messages } from "@/lib/i18n/messages";

const actions = vi.hoisted(() => ({ saveFlexNorm: vi.fn() }));
vi.mock("@/lib/actions/scheduling", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

import { FlexNormRow } from "./flex-norm-row";

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  actions.saveFlexNorm.mockResolvedValue({ ok: true, saved: true });
});

const show = (norm: number | null, canEdit: boolean) =>
  render(
    <I18nProvider locale="ru" messages={messages.ru}>
      <FlexNormRow norm={norm} locationName="Depot Nord" canEdit={canEdit} />
    </I18nProvider>,
  );

describe("FlexNormRow — норма для курьеров без тура", () => {
  it("заголовок и подсказка с локацией", () => {
    const { container } = show(200, false);
    expect(container.textContent).toContain("Курьеры без тура (FLEX)");
    expect(container.textContent).toContain("Локация: Depot Nord");
  });
  it("просмотр: число без поля и без кнопок", () => {
    const { container } = show(200, false);
    expect(container.textContent).toContain("Норма, км: 200 км");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
  it("просмотр без нормы: «не задана», а не пустота", () => {
    expect(show(null, false).container.textContent).toContain("Норма, км: не задана");
  });
  it("правка: две кнопки — сохранить и убрать, ни архива, ни переименования", () => {
    show(200, true);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Сохранить", "Убрать норму"]);
    expect(screen.getByRole("button", { name: "Сохранить" })).toBeDisabled();
  });
  it("без нормы кнопки «Убрать норму» нет", () => {
    show(null, true);
    expect(screen.queryByRole("button", { name: "Убрать норму" })).toBeNull();
  });
  it("сохранение уходит числом из поля и говорит «Норма сохранена»", async () => {
    show(null, true);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "180" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Норма сохранена"));
    expect(actions.saveFlexNorm).toHaveBeenCalledWith({ kmNorm: "180" });
  });
  it("«Убрать норму» сохраняет пустую норму", async () => {
    show(200, true);
    fireEvent.click(screen.getByRole("button", { name: "Убрать норму" }));
    await waitFor(() => expect(actions.saveFlexNorm).toHaveBeenCalledWith({ clear: true }));
  });
  it("отказ показывает причину словами", async () => {
    actions.saveFlexNorm.mockResolvedValue({ ok: false, error: "tourNormBad" });
    show(null, true);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "5000" } });
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Проверь норму: целое число от 1 до 2000 км"));
  });
});
```

- [ ] **Step 3:** Run `npx vitest run src/components/tours/flex-norm-row.test.tsx` — Expected: FAIL (компонента нет).

- [ ] **Step 4: Реализовать.** `flex-norm-row.tsx` (`'use client'`, `useI18n`, `interpolate`, `useGuardedSubmit`, `Button`, `Input`, `errorCode`) по описанию выше. `TourManager` — проп `flexRow?: React.ReactNode`, выводится сразу после списка/пустого состояния. Страница: `orgId = session.organization.id`; одной волной `Promise.all([getManagedTours(orgId), isAllScope(session) ? Promise.resolve(null) : getFlexNorm(orgId)])`; `depot = session.depots.find((d) => d.id === orgId)`, `locationName = depot ? depotLabel(depot, t(locale, "depotHead")) : session.organization.name`; `flexRow={isAllScope(session) ? null : <FlexNormRow norm={flexNorm} locationName={locationName} canEdit={canEdit} />}`. Шапку страницы дополнить строкой о строке нормы (не тур, право то же).

- [ ] **Step 5: Справочник ассистента** — в разделе «ТУРЫ (/daily/tours)» после фразы «…по ней аудит топлива считает ожидаемый пробег.» вставить: «Под списком туров — закреплённая строка «Курьеры без тура (FLEX)» (de «Kuriere ohne Tour (FLEX)»): примерный пробег в день для курьера, у которого в этот день нет тура, одна норма на локацию, целое от 1 до 2000 км. Это не тур: её нельзя переименовать или убрать в архив, её нет на доске Tourenplanung, в подборе, импорте, выгрузке и отчётах по турам. Правит тот же, кто правит нормы туров; с правом «просмотр» видно число или «не задана». В режиме «Все локации» строки нет — норма у каждой локации своя. «Убрать норму» — отдельная кнопка. После сохранения аудит топлива пересчитывает текущий и прошлый незакрытый месяц.» В строке FAQ «Завести тур, задать нормы километров, убрать тур в архив → «Операции» → «Туры».» — дописать «, норма для курьеров без тура».

- [ ] **Step 6:** Run `npx vitest run src/components/tours src/lib/i18n src/lib/assistant && npx tsc --noEmit && npm run lint && npm run build` — Expected: PASS, сборка без ошибок (про `.next` и :3100 — как в Task 10).

- [ ] **Step 7: Commit**
```bash
git add src/components/tours/flex-norm-row.tsx src/components/tours/flex-norm-row.test.tsx src/components/tours/tour-manager.tsx "src/app/(app)/daily/tours/page.tsx" src/lib/i18n/messages.ts src/lib/assistant/app-guide.ts
git commit -m "feat(tours): строка «Курьеры без тура (FLEX)» с нормой километров на экране «Туры»

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 13: Сид — норма пилотной локации

**Files:**
- Modify: `scripts/seed-pilot.ts` (новый блок сразу после «── Километры вне тура (159) …», перед «── Регламент обслуживания (143)», стр. ~2238)

**Interfaces:**
- Consumes: таблица `tour_settings` (Task 1); `supabase` (сервисный клиент сида), `orgId` головной пилотной локации.
- Produces: строка `tour_settings (orgId, 200)`; у Depot Süd строки нет (на стенде видно «не задана»).

- [ ] **Step 1: Реализовать** блок с комментарием «── Норма для курьеров без тура (286) ──» (зачем: FLEX-курьеры сида — три последних водителя без тура, с машинами по журналу; без нормы план их машин пуст; Depot Süd без нормы намеренно — «не задана» видна на живых данных):
```ts
  {
    const { error: flexNormErr } = await supabase
      .from("tour_settings")
      .upsert({ organization_id: orgId, flex_km_norm: 200 }, { onConflict: "organization_id", ignoreDuplicates: true });
    if (flexNormErr) throw flexNormErr;
  }
```
`ignoreDuplicates` — повторный сид не затирает норму, заданную руками на стенде.

- [ ] **Step 2:** Run `npx tsc --noEmit` — Expected: без ошибок. Сид НЕ запускать (стек общий; пересев — решение контроллера).

- [ ] **Step 3: Commit**
```bash
git add scripts/seed-pilot.ts
git commit -m "chore(seed): норма 200 км для курьеров без тура в пилотной локации

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 14: Полная проверка ветки

**Files:** — (только проверки; правки — по найденному, отдельным коммитом со списком файлов)

**Interfaces:**
- Consumes: всё выше.
- Produces: зелёная ветка.

- [ ] **Step 1:** Run `npx tsc --noEmit && npm run lint && npm run test:run` — Expected: без ошибок; все тесты зелёные (паритет 6 локалей, `keys-exist`, глоссарий, `app-guide`, `unbounded-select`, `utc-dates`, `delete-result`, `action-error`, `org-change-guard`, `db-second-factor`, `no-underline-links`).
- [ ] **Step 2:** Run `npm run qa:map && npm run qa:grants && npm run qa:rls` — Expected: код 0, `tour_settings` без нарушений.
- [ ] **Step 3:** Run `npm run build` — Expected: сборка без ошибок.
- [ ] **Step 4:** Агент `slice-check` по срезу «норма для курьеров без тура» (миграция → типы → действие → чистая логика → UI → сид → i18n) — Expected: все семь слоёв на месте; найденное — исправить и закоммитить списком файлов.
- [ ] **Step 5:** Если `qa/map.json` изменился — `git add qa/map.json && git commit -m "chore(qa): карта после плана километров

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"`.

---

## Controller checks (не для исполнителей задач)

Делает контроллер после Task 14, на прод-сборке (`npm run build && npm run start -- -p 3100`), без `db:reset`. Пилотная норма на стенде появляется не сидом (его не перезапускаем), а первой проверкой ниже.

1. **«Туры», правка — `eval@kepwise.local`** (все права «изменять»), локация KEP Pilot, ширина ПК (1280) и 390 px. `/daily/tours`: под списком туров карточка «Курьеры без тура (FLEX)», подсказка кончается «Локация: <имя пилотной>»; нет «Изменить» и «В архив»; на 390 px поле, «км» и кнопка в одну строку без горизонтальной прокрутки. Ввести `200` → «Норма сохранена», после перезагрузки в поле 200. Ввести `2001` → «Проверь норму: целое число от 1 до 2000 км». «Убрать норму» → поле пусто; снова поставить 200.
2. **Журнал и пересчёт:** `docker exec supabase_db_kepwise psql -U postgres -d postgres -c "select action, payload, created_at from audit_log where entity_type = 'tour_settings' order by created_at desc limit 3;"` — три события `flex_norm_saved` с `from/to`; `select organization_id, flex_km_norm, updated_by from tour_settings;` — `updated_by` = id eval.
3. **Другая локация:** переключиться eval в Depot Süd → в подсказке «Локация: Depot Süd», норма своя: поле пустое с подсказкой «не задана», кнопки «Убрать норму» нет.
4. **«Все локации»:** включить общий вид, открыть `/daily/tours` → уводит на «Выбери локацию» (proxy); ошибки нет.
5. **Находка о пробеге — `eval@`:** `/fuel/audit/<прошлый месяц>` → шаг 4 «Находки». Найти находку о пробеге машины FLEX-курьера: вторая строка кончается «· из них по норме без тура: N × 200 км · норму меняют в «Операции → Туры»». Если такой находки в данных стенда нет — проверить запросом `select dedupe_key, details->>'flexDays', details->>'flexNorm' from fuel_audit_findings where rule = 'K' and details ? 'flexDays';` (поле пишется только у находок «выше нормы»; пустой ответ при живых FLEX-машинах без показаний одометра — не дефект, а данные стенда; сообщить владельцу).
6. **`petru@kepwise.local`** (`fleet: edit`, `scheduling: edit`, `fuel: view`): та же находка видна с той же второй строкой (ему «Туры» открыты); кнопок решения нет. На «Турах» petru правит норму (у него `scheduling: edit`, не «просмотр»).
7. **Просмотр строки нормы живьём:** в сиде нет человека с одним «просмотром» в планировании или кадрах — состояние «Норма, км: 200 км» / «не задана» без поля проверено тестом `flex-norm-row.test.tsx`; живую проверку сделать, только если владелец разрешит временно сменить права тестового аккаунта.
8. **Выпуск (вместе с «Итогом месяца»):** миграция 286 применена владельцем в облаке и сверена `npm run qa:cloud`; заметка «Что нового» (скилл `whats-new`) упоминает подмену и норму для курьеров без тура; строки 6 и 31 из `docs/OPEN.md` убрать после выпуска.

---

## Решения плана

1. **Номер миграции 286**, файл `20261111120000_286_tour_settings.sql` — максимум на всех удалённых и локальных ветках 285 (сверка 11.11, Task 1 Step 1 повторяет её перед созданием).
2. **Ключ таблицы — `organization_id`, колонки `id` нет**; результат записи проверяется `.select("organization_id")`, а не `select("id")` из спека — нечего выбирать.
3. **`updated_by` ставит триггер `tour_settings_stamp` через `public.verified_uid()`** — тот же «кто я», что у хелперов прав (197); сид без сессии пишет null.
4. **«Кто на машине» с подробностями — `pickVehicleDriverOnDay` в `driver-at.ts`**, `driverOfVehicleOnDay` идёт через него: одно правило на продукт, признак «известное начало / запасной ответ» нужен норме без тура.
5. **Чистая приписка — новый модуль `plan-attribution.ts`**; старые `driverDaysForVehicle`, `tourDayIndex`, `VehicleDay` удаляются, их тесты перенесены на `tourDriverDays` (нынешнее поведение — частный случай шага 1).
6. **Штатный тура — поле `TourDay.stammId` (необязательное)** считает `period.ts` по доске: есть в списке локации и `!isGone` в этот день; переведённый в другое депо в списке нет — null. Поле необязательное, чтобы `fleet-usage` и старые литералы не ломались.
7. **`loadPlanContext` читает строго (`strict: true`) и бросает исключение при сбое**, пересчёт ловит его и оставляет K без плана: сбой чтения больничных не должен класть норму в больной день. `loadTourDays` для `fleet-usage` не меняется (шесть чтений).
8. **В доску плана аудита передаётся пояс фирмы** (`tz`), раньше не передавался: «уволен с какого дня» для нормы считается в поясе фирмы, как на доске.
9. **Добавлено условие нормы «его машина в этот день — эта» (обратное правило § 1)**: человек на двух машинах в журнале не даёт нормы обеим. Это сужение списка условий спека в сторону анти-цели «завышенный план прячет перепробег».
10. **«В ремонте» — любой момент дня (`vehicleStatusesOnDay`)**, а не статус на один момент (`vehicleStatusAt` в спеке): ремонт с 9 утра иначе не отнимал бы день; события те же.
11. **Дни по норме — строки `DriverDay` с `flex: true`, `tourKmNorm` = норма, `extraKm` = 0**; `ExpectedKm` получает `flexDays`/`flexNorm`; в `details` — только при `flexDays > 0` (старые находки и находки без нормы не меняются).
12. **Фраза карточки — `FindingText.flex` и чистая `secondLine`**: «…из них по норме без тура: N × 200 км» дописывается во вторую строку через « · », а «где меняют» — словами «норму меняют в «Операции → Туры»», только тому, кто откроет «Туры». Ссылки нет: сторож `no-underline-links` запрещает подчёркнутые ссылки в топливе, а «Туры» открываются в активной локации, тогда как норма — локации машины. В выгрузке — дни по норме без «где меняют».
13. **Строка на «Турах» — свой клиентский компонент `FlexNormRow`, слотом `flexRow` в `TourManager` сразу под списком**, со своей кнопкой «Сохранить» (у таблицы норм туров кнопка общая, смешивать нельзя: «Сохранить нормы» пишет туры). «Убрать норму» сохраняет сразу, без переключателя. Просмотр — «Норма, км: 200 км» / «не задана». «Все локации» — строки нет. Имя локации — `depotLabel` (основная без имени — «Основная»).
14. **Действие `saveFlexNorm({ kmNorm, clear })`** по образцу `saveTourNorms`: тот же гард, разбор числа вынесен в `src/lib/tours/norm-input.ts` и общий с нормами туров; неизменённое значение — успех без записи и без пересчёта; журнал — `entity_type 'tour_settings'`, `action 'flex_norm_saved'`, `payload {from, to}`; коды ошибок — существующие `tourNormBad`, `tourNormNothing`, `Forbidden`, `error`.
15. **Пересчёт читает `tour_settings` мягко**: ошибка — запись в лог и пустая карта норм, остальные правила считаются. Иначе код, попавший на прод раньше миграции, ронял бы весь аудит.
16. **Границы суток для приписки — по рабочим дням всех локаций окна**, а не по дням туров: у локации без туров иначе нет ни одного дня для нормы.
17. **Сид — норма 200 только у головной пилотной локации, `ignoreDuplicates`**; Depot Süd без нормы, чтобы «не задана» была видна. Исполнители сид не запускают (стек общий).

## Покрытие спека

| Раздел спека | Задача |
|---|---|
| Цели: день подменного входит в план машины штатного | 5, 7, 8 |
| Цели: у машины курьера без тура есть план | 6, 7, 8 |
| Цели: в находке видно число дней по норме и норму | 3, 9, 10 |
| Анти-цели: норма не в дни без развозки; тур-день — одной машине; строка нормы — не тур | 6, 5, 12 (+ решение 9) |
| § 1 «Машина водителя в день», тай-брейк, передача посреди дня | 2, 5, 7 |
| § 1 шаги 1–3, «тур никто не вёл — никому», «штатный работает и другой человек» | 4 (`stammId`), 5 |
| § 1 нормы туров + «километры вне тура» раз в день; раскладка по тем, кто вёл | 5, 3 (`expectedKm` как есть) |
| § 2 `flex_km_norm` 1–2000 или пусто; пусто — как сейчас | 1, 7, 11 |
| § 2 норма, неделя и праздники — локации машины; люди и отсутствия — по компании | 4 (`mergePlanContexts`), 7, 8 |
| § 2 все шесть условий нормы | 6 |
| § 2 `is_flex` не участвует; план = норма, вне тура не прибавляется | 6, 3 |
| § 2 `details.flexDays`/`flexNorm`; фраза «из них по норме без тура: N × 200 км» и «где меняют» | 3, 9, 10 |
| § 3 строка под списком, подсказка с локацией, нет архива/переименования | 12 |
| § 3 права правки; просмотр — число; пусто — «не задана»; «Все локации» — нет строки | 12, 11 |
| § 3 проверка результата записи, журнал аудита, пересчёт | 11 |
| § 3 строка не касается доски, кандидатов, импорта, отчётов, ассистентских туров | вне тура по устройству (своя таблица, 1); справочник — 12 |
| § 4 таблица, `updated_at`, `updated_by` триггером, RLS через корневые хелперы, `revoke delete`, аудит служебным ключом | 1, 8 |
| § 5 первый пересчёт меняет вид находки, решение остаётся, закрытые месяцы не трогаются | поведение существующего пересчёта; справочник — 8 |
| Что затронуто: `migration-guard`, текст владельцу до пуша, `qa:grants`, `qa:rls` | 1, 14 |
| Что затронуто: типы, сид, ключи словаря в 6 локалях, справочник ассистента | 1, 13, 9 + 12, 8 + 12 |

Не размещено: демо-фирма и витрина (`seed-demo`, `seed-showcase`, `src/lib/demo/year`) нормы не получают — спек называет только сид; решение за владельцем. Живая проверка строки нормы под «просмотром» — нет такого человека в сиде (Controller checks, п. 7).

## Сверка плана

### Пары задач с общим файлом или интерфейсом

| Пара | Общее | Производитель → потребитель | Сходится |
|---|---|---|---|
| 1 → 7, 8, 11, 13 | таблица `tour_settings (organization_id, flex_km_norm)` | 1 создаёт; 7 `flexNormMap` ждёт `{organization_id, flex_km_norm}`; 8 выбирает эти две колонки; 11 читает `flex_km_norm`, пишет upsert по `organization_id`; 13 upsert с `onConflict: "organization_id"` | да |
| 1 → 11 | RLS-право записи `scheduling`/`hr` edit | политика 1 = гард `requireSchedulingAccess` (тест 11 «кадровик без планирования», «fleet — отказ») | да |
| 2 → 5, 6, 7 | `VehicleDriverPick {employeeId, startKnown, fromFallback, rank}` | 5 тай-брейк по `rank`; 6 фильтр `startKnown && !fromFallback`; 7 строит picks через `pickVehicleDriverOnDay` | да |
| 3 → 6, 7 | `DriverDay.flex`, `extraKm: 0`, `tourKmNorm` = норма | 6 производит такие строки; 7 проверяет `expectedKm(...).flexDays/flexNorm` из 3 | да |
| 3 → 9 | `details.flexDays`/`flexNorm` (числа) | 3 пишет только при > 0; 9 читает `num(d.flexDays)`, считает «нет» при 0 | да |
| 4 → 5 | `TourDay.stammId?` | 4 ставит `string | null`; 5 принимает `Pick<TourDay, …, "stammId">`, отсутствие поля = null (тест «старый тур-день») | да |
| 4 → 7, 8 | `PlanContext {days, employees, absences, marks}`, `mergePlanContexts` | 7 принимает `plan: PlanContext`; 8 сливает куски и локации | да |
| 4 → 6 | `CourierMark` → `marks: Set<"emp|day">` | 7 строит множество из `plan.marks`; 6 проверяет `marks.has(\`${id}|${day}\`)` | да |
| 5, 6 → 7 | `attributeTourDays`, `tourDriverDays`, `offRoadDays`, `flexDaysForVehicle`, `FlexDayInput` | 7 вызывает с именами и полями из Interfaces 5 и 6 | да |
| 5, 6, 7 | один файл `plan-attribution.ts` и его тест | фикстуры внутри своих `describe` (`WEEK`, `DAYS` не на верхнем уровне) — повторных объявлений нет | да |
| 7 → 8 | `buildDriverDays(BuildDriverDaysInput)`, `flexNormMap` | 8 передаёт `vehicles` (4 поля `PlanVehicle`), `spans`, `dayBounds`, `plan`, нормы, `statusEvents: events`, `flexNorms`, `workdaysOf`, `holidaysOf`, `tz: zone` | да |
| 8 ↔ существующий `monthKmPass` | `driverDays: Record<string, DriverDay[]>`, `workdaysOf` | тип возврата `buildDriverDays` совпадает с прежним `driverDays`; `workdaysOf` — та же карта | да |
| 9 → 10 | `secondLine(text, {canOpenTours})` | 10 вызывает с `canOpenTours` из `FindingListShared` | да |
| 9 ↔ 12 | `messages.ts` (через скрипт) | разные ключи (`auditTextKmFlexDays`, `auditKmFlexWhere` / `toursFlexRowTitle`, `toursFlexRowHint`, `toursFlexSaved`); скрипт отказывает на повторе | да |
| 8 ↔ 12 | `app-guide.ts` | разные разделы («ПРОБЕГ К НОРМЕ» / «ТУРЫ» и FAQ) | да |
| 11 → 12 | `saveFlexNorm(input) → FlexNormResult`, `getFlexNorm` | 12 зовёт `{kmNorm: string}` и `{clear: true}`, читает `ok`, `error`; тест 12 мокает те же формы | да |
| 11 ↔ существующий `saveTourNorms` | `parseKmNorm` вместо приватного `parseNorm` | тело дословно, поведение норм туров прежнее | да |
| 1, 11, 14 | `qa/map.json` | генерируется `npm run qa:map`, не правится руками | да |
| 10, 12 | `npm run build` перезаписывает `.next` | предупреждение контроллеру в обеих задачах | да |

### Каждая задача: тесты против своего текста

| Задача | Проверка |
|---|---|
| 1 | Проверки исполнением (вставка со штампом, отказ удаления, отказ «только автопарк», потолок 2001/0) — ровно правила шапки и Global Constraints. |
| 2 | Ожидания `rank` = `Date.parse(assignedAt)` / `-Infinity`, `fromFallback` только при пустом журнале — как в Interfaces; тест паритета с `driverOfVehicleOnDay` держит «ответы не меняются». |
| 3 | 3 × 130 + 2 × 200 = 790; раскладка 400 > 390 → `emp-9` первым. Сентябрь: 11 + 11 рабочих дней (1.09 — вторник), 11 × 120 + 11 × 200 = 3520, допуск 4048 < 4500 → «over»; 4500 < 7040 → не «readings»; `byDriver` по км вниз: `e9:11:2200;e1:11:1320`. Праздничный день по норме не считается — `holidays: 1`. |
| 4 | Замена при отсутствующем штатном: 15.09 ведёт `rep`, 16.09 — дыра (null); `isGone` по `employed_until < date` → 16.09 null; фейковая база фильтрует `is`/`in`, поэтому снятая и `own_depot` строки выпадают; пустое окно (воскресенье) — ноль чтений. |
| 5 | Тай-брейк: позднее начало, затем меньший id (`v3` < `v9`); все случаи шагов 1–3 из текста, включая «вёл сам штатный без машины» и отсутствующее `stammId`. |
| 6 | Каждое условие — отдельный тест с ожидаемыми днями; `employed_until 07.10` оставляет 05–07, `employed_since 07.10` — 07–09 (как `isGone`/`notStarted`); отпуск 06–07 + больничный с 09 → 05, 08. |
| 7 | vS: 3 × (150 + 10) + 2 × (150 + 20) = 820; vF: больничный 09.10 → 4 × 200 = 800; ремонт с 06.10 09:00 по Берлину → только 05.10; передача 07.10: на 07.10 машина у `new`, `old` без машины и сам штатный → тур 07.10 не приписан, остаётся 06.10. |
| 8 | Сторож требует `tour_settings` с `.in("organization_id", companyIds)` и `buildDriverDays(` — как в Step 2; мягкое чтение не через `failed` — согласовано с `flexNormMap` (Task 7). |
| 9 | `fmt.num` в тесте — `toFixed(0)`: «11», «200»; ключи второй строки в порядке extra → flex → where; при `flexDays: 0` поля нет; выгрузка — `tf` возвращает ключ, отсюда «auditTextKmSpanSources · auditTextKmFlexDays». |
| 10 | Тестов нет (вёрстка); проверки — tsc, сторожа топлива, сборка; поведение `secondLine` закреплено в 9. |
| 11 | Тексты: неизменённое значение → `{ok: true, saved: false}` без пересчёта; ноль строк → `Forbidden`; аргументы `recomputeFindingsQuietly` — `("org-1", "Europe/Berlin", "scheduling: flex norm", {halves})`, как у `recomputeExpectedKm(session, "flex norm")`. |
| 12 | Тексты ru из словаря: «Норма, км», «км», «не задана», «Сохранить», «Убрать норму», «Норма сохранена», «Проверь норму: целое число от 1 до 2000 км»; «Сохранить» неактивна при неизменённом поле; ровно две кнопки при заданной норме — нет архива и переименования. |
| 13 | Проверка — только типы (сид не запускается); `ignoreDuplicates` согласован с решением 17. |
| 14 | Полный прогон; `slice-check` по семи слоям. |
