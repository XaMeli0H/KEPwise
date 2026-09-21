# ДТП и штрафы — план фазы 1 (Bußgeld)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Человек с правом «ДТП и штрафы» заводит пришедший Bußgeldbescheid за минуту: машина и момент нарушения подставляют водителя из журнала закреплений и плана туров, экран показывает, на чём построен вывод, и человек подтверждает или правит. Срок Anhörungsbogen и срок оплаты сами приходят напоминанием ответственному, статистика по водителям отвечает «кто копит штрафы», а ошибочный штраф помечается, а не исчезает.

**Architecture:** Две миграции (162 — таблицы `fines`/`fine_files`, RLS в форме 116, политики бакета для префикса `incidents`, расширение `move_vehicle_to_location`; 163 — значение enum вне транзакции). Чистая логика в `src/lib/incidents/*.ts` с колокейт-тестами Vitest. Чтение машин и людей — узкая служебная функция `incidentsLookup` после гарда (политики чужих таблиц не расширяем, спек § 3.1а). Server actions в `src/lib/actions/fines.ts`. Четыре экрана в разделе `/incidents`. Напоминания — отдельный чистый блок `src/lib/reminders/fines-block.ts` по образцу `briefing-block.ts`.

**Tech Stack:** Next.js 16 App Router, React 19, Supabase (Postgres + RLS + Storage), Vitest, Tailwind.

**Spec:** `docs/superpowers/specs/2026-09-20-incidents-design.md` — читать вместе с планом. Разделы 3.1а, 3.2, 3.3, 4.1, 4.2, 6 и 8 — решения прогулки, исполнять буквально, не переизобретать.

---

## Global Constraints

- **Модуль — `incidents`.** Чтение: `organization_id in (select public.module_org_ids('incidents'))` в RLS и `hasModuleAccess(session, "incidents")` на страницах. Запись: `edit_org_ids('incidents')` в RLS и `canEditModule(session, "incidents")` в actions. Админ и владелец уже внутри обоих хелперов (`supabase/migrations/20260912180000_116_rls_set_returning_helpers.sql:44-70`) — отдельной ветки «или админ» в политике писать не надо.
- **RLS — только set-returning хелперы 116** (`member_org_ids()`, `module_org_ids(text)`, `edit_org_ids(text)`, `admin_org_ids()`). Скалярные `current_user_has_module` — никогда: перф-инцидент 12.09 описан в шапке 116.
- **Ошибки из server actions — `new ActionError("код")`** из `src/lib/actions/action-error.ts`, на клиенте `errorCode(e)` из `@/lib/i18n/action-errors` (`src/lib/i18n/action-errors.ts:172`). `throw new Error` в прод-сборке теряет текст. Сторож — `src/lib/qa/action-error.test.ts`.
- **Даты «сегодня»** на сервере — `todayIn(session.organization.timezone)` из `src/lib/i18n/datetime.ts:160`, в клиентских формах — `localToday()` из `src/lib/i18n/local-date.ts`. `new Date().toISOString().slice(0,10)` запрещён сторожем `src/lib/qa/utc-dates.test.ts`. Календарный день момента нарушения берём тем же `todayIn(tz, new Date(occurred_at))` — функция принимает `now` вторым аргументом.
- **Выборки растущих таблиц — `readAll`** из `src/lib/supabase/paged.ts` (PostgREST режет на 1000 строк со статусом 200). `fines` вносится в список `GROWING` сторожа `src/lib/qa/unbounded-select.test.ts:23-39` в задаче 2, до первой выборки.
- **`.delete()` и `.update()`, от результата которых зависит логика, — с `.select("id")`**: отказ RLS даёт ноль строк без ошибки. Сторож — `src/lib/qa/delete-result.test.ts`.
- **i18n — паритет 6 локалей сразу:** `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`. Сторожа: `messages.test.ts`, `keys-exist.test.ts`, `glossary.test.ts`. Ключ, **равный имени модуля** (`incidents`), обязателен: экран прав рисует `t(MODULE_LABEL[m] ?? m)` (`src/components/team/module-access-picker.tsx:46`), а «Ответственные» — `t(MODULE_LABEL[cat] ?? cat)` (`src/components/team/responsibilities-form.tsx:78`); динамику сторож ключей не видит.
- **Миграции в облако применяет владелец сам** через SQL Editor, полным текстом в чат, **до** пуша зависимого кода. Файлы всё равно лежат в `supabase/migrations/` для `npm run db:reset`. Правка применённой миграции запрещена хуком. Очередь на сегодня: 157 → 158 → 159 → 160 → 161 → **162 → 163**.
- **Справочник ассистента правится в том же коммите, что и новый экран** (`src/lib/assistant/app-guide.ts`); карта берётся из `qa/map.json`, поэтому после нового маршрута — `npm run qa:map`. Иначе падает `src/lib/assistant/app-guide.test.ts:48`.
- **`view` не скрывает суммы** (спек § 6, находка B4): RLS работает строками, разница между `view` и `edit` — только право менять. В `audit_log` пишем без сумм и имён: политика `members can read audit log` (116:141-144) открывает журнал любому члену фирмы.
- **Без права — пустое место, а не ноль** (спек § 6, находка A2). Строка «Штрафы: N» в карточке машины и сотрудника рисуется только при `hasModuleAccess(session, "incidents")`.
- Никаких `select("*")` в payload страниц — явные списки колонок. Независимые запросы страницы — волной `Promise.all`.
- После `npm run db:reset` — `docker restart supabase_kong_kepwise`, иначе сид падает с 502 (скилл `local-stack`).
- Проверка текстов ошибок и поведения — прод-сборкой: `npm run build && PORT=3100 npm run start`.

---

## Структура файлов

| Файл | Ответственность |
|---|---|
| `supabase/migrations/20260920150000_162_incidents_fines.sql` | `fines`, `fine_files`, RLS, гранты, страж удаления, политики бакета, `move_vehicle_to_location` |
| `supabase/migrations/20260920160000_163_responsibility_incidents.sql` | `alter type responsibility_category add value 'incidents'` вне транзакции |
| `src/types/database.ts` | `ModuleKey`, `MODULE_KEYS`, `ResponsibilityCategory`, `RESPONSIBILITY_CATEGORIES`, `Fine`, `FineFile`, `FineKind`, `FineDriverSource` |
| `src/lib/incidents/fine-status.ts` + `.test.ts` | `fineStatus`, `fineBucket` — статус и чипы списка |
| `src/lib/incidents/fine-deadlines.ts` + `.test.ts` | `fineDeadlines`, `suggestHearingDue` |
| `src/lib/incidents/by-driver.ts` + `.test.ts` | `fineStatsByDriver` — агрегация периодом в поясе фирмы |
| `src/lib/incidents/suggest.ts` + `.test.ts` | `pickDriver` — чистое правило 3.2 (пять исходов `driver_source`) |
| `src/lib/incidents/lookup-server.ts` | `incidentsLookup`, `suggestDriverAt` — гард, затем узкий служебный клиент |
| `src/lib/actions/fines.ts` | все server actions + гарды + журнал |
| `src/app/(app)/incidents/page.tsx` | хаб раздела |
| `src/app/(app)/incidents/fines/page.tsx` | список с чипами и поиском |
| `src/app/(app)/incidents/fines/new/page.tsx` | новый штраф |
| `src/app/(app)/incidents/fines/[id]/page.tsx` | карточка |
| `src/app/(app)/incidents/fines/by-driver/page.tsx` | статистика по водителям |
| `src/components/incidents/*` | клиентские формы, кнопки дат, файлы |
| `src/lib/reminders/fines-block.ts` + `.test.ts` | напоминания категории `incident` |

---

### Task 1: Миграции 162 и 163

**Files:**
- Create: `supabase/migrations/20260920150000_162_incidents_fines.sql`
- Create: `supabase/migrations/20260920160000_163_responsibility_incidents.sql`

**Interfaces:**
- Consumes: `public.member_org_ids()`, `public.module_org_ids(text)`, `public.edit_org_ids(text)`, `public.admin_org_ids()` (116), `public.try_cast_uuid(text)` (008), `public.set_updated_at()`, `public.current_user_is_active_member_direct(uuid)` / `public.has_active_support_session(uuid)` (060).
- Produces: таблицы `public.fines`, `public.fine_files`; триггер `fines_guard_delete`; политики `storage.objects` для префикса `incidents`; значение `'incidents'` в `public.responsibility_category`; переписанная `public.move_vehicle_to_location`.

**Почему два файла.** Спек § 8 («Отдельные миграции») и образец `20260914120000_139_responsibility_insurance.sql`: `alter type … add value` живёт в своём файле без `begin`/`commit`. Файл 162 наоборот идёт под `begin; set local lock_timeout = '5s'; … commit;` — как 116, 121, 140, 150, 151: каждый `drop policy` берёт AccessExclusiveLock, и лучше упасть по таймауту, чем заморозить прод.

- [ ] **Шаг 1: Написать 162**

```sql
-- 162. Штрафы (Bußgeld) — первый модуль раздела «ДТП и штрафы».
--
-- Письмо приходит на фирму и называет номер машины. Пока водитель не установлен
-- и Anhörungsbogen не возвращён (7 дней с получения, срок стоит в самом письме),
-- штраф висит на фирме. Кто копит штрафы — сегодня не видно ниоткуда.
--
-- Право отдельное (`incidents`): штрафы ведёт конкретный человек, и давать ему
-- весь автопарк неправильно, а диспетчеру с автопарком не нужны суммы штрафов по
-- людям (решение владельца 20.09, спек § 2.1). Перечня модулей в базе нет: хелперы
-- 116 принимают ключ параметром, поэтому регистрация ключа — целиком в коде.
--
-- Статус НЕ хранится: он выводится из дат чистой функцией fineStatus (спек § 4.1).
-- Хранить статус рядом с датами значит однажды получить «оплачен» без даты оплаты.
--
-- Ошибочный штраф помечается (voided_at / voided_by / void_reason), а не стирается:
-- штраф на чужую машину находят уже после отправки Anhörungsbogen, и след правки
-- должен остаться. Удаление разрешено только у записи без файлов и без единой даты
-- исхода — это держит страж fines_guard_delete, а не только экран.
begin;
set local lock_timeout = '5s';

create table public.fines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- on delete restrict, а не cascade: каскад стёр бы расходы фирмы вместе с машиной.
  -- Экран объясняет причину отказа словами (спек § 4.1).
  vehicle_id uuid not null references public.vehicles (id) on delete restrict,
  -- Момент нарушения, вводится в поясе фирмы. Нарушение в 23:50 по Берлину — день
  -- по Берлину, поэтому timestamptz, а не date: день считает приложение.
  occurred_at timestamptz not null,
  kind text not null default 'other'
    check (kind in ('speed','parking','phone','distance','red_light','other')),
  amount numeric(10,2) check (amount is null or amount >= 0),
  authority text not null default '',
  case_number text not null default '',
  received_on date,
  -- nullable намеренно: у Halterhaftung (парковка) ответа не бывает вовсе, и пустой
  -- срок там — норма. Срок берётся ИЗ ПИСЬМА, «получение + 7» — только подсказка ввода.
  hearing_due_on date,
  payment_due_on date,
  driver_id uuid references public.employees (id) on delete restrict,
  -- Все пять исходов заводятся сразу (четыре значения + null): добавлять значение в
  -- check-constraint потом значит миграция на проде (спек § 3.2).
  --   plan       — по плану туров на тот день
  --   assignment — по журналу закреплений
  --   current    — истории на тот момент нет, подставлен нынешний водитель
  --   manual     — человек выбрал сам
  --   null       — не подставлено
  driver_source text check (driver_source in ('plan','assignment','current','manual')),
  -- Отдельный исход «водитель не установлен, платит фирма». Без него штраф вечно
  -- висел бы в списке «нужен водитель» (решение владельца 20.09).
  driver_unresolved boolean not null default false,
  forwarded_on date,
  paid_on date,
  appealed_on date,
  charged_to_driver boolean not null default false,
  charged_amount numeric(10,2) check (charged_amount is null or charged_amount >= 0),
  voided_at timestamptz,
  voided_by uuid references auth.users (id) on delete set null,
  void_reason text,
  note text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Источник без водителя — бессмыслица: «подставлено планом» и пустой водитель
  -- вместе читались бы как «кто-то был, но кто — забыли».
  constraint fines_source_needs_driver check (driver_id is not null or driver_source is null),
  -- «Не установлен» и названный водитель исключают друг друга.
  constraint fines_unresolved_excludes_driver check (not (driver_unresolved and driver_id is not null)),
  -- Сумма удержания только при самом удержании (спек § 4.1, находка B3).
  constraint fines_charged_amount check (charged_to_driver or charged_amount is null),
  -- Пометка «ошибочный» без причины — это молчаливое стирание.
  constraint fines_void_reason check (
    voided_at is null or length(btrim(coalesce(void_reason, ''))) > 0),
  constraint fines_voided_pair check ((voided_at is null) = (voided_by is null))
);
create index fines_org_idx on public.fines (organization_id);
create index fines_org_occurred_idx on public.fines (organization_id, occurred_at desc);
create index fines_org_vehicle_idx on public.fines (organization_id, vehicle_id, occurred_at desc);
create index fines_org_driver_idx on public.fines (organization_id, driver_id, occurred_at desc);
-- Живые сроки: лента напоминаний спрашивает именно их.
create index fines_org_open_idx on public.fines (organization_id, hearing_due_on, payment_due_on)
  where voided_at is null and paid_on is null;

comment on column public.fines.driver_source is
  'plan | assignment | current | manual | null. current — истории закреплений на тот момент не было, подставлен нынешний водитель; такие строки в статистике отличимы от достоверных.';
comment on column public.fines.amount is
  'Сумма по ТЕКУЩЕМУ постановлению: 35 € предупреждения превращаются в 60 € с пошлинами после Anhörung. Правится, прежнее значение остаётся в audit_log.';

create table public.fine_files (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  fine_id uuid not null references public.fines (id) on delete cascade,
  file_path text not null,
  title text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index fine_files_org_idx on public.fine_files (organization_id);
create index fine_files_fine_idx on public.fine_files (fine_id, created_at);

create trigger fines_set_updated_at
  before update on public.fines
  for each row execute function public.set_updated_at();

-- Страж удаления. Оплаченный штраф — это расход фирмы, его следы не стираются;
-- отправленный Anhörungsbogen — факт переписки с органом. Удалить можно только
-- запись без файлов и без единой даты исхода (спек § 4.1). SECURITY DEFINER:
-- страж обязан видеть файлы независимо от RLS вызывающего, иначе невидимая
-- строка даёт ноль в count и проверка тихо пропускается.
create or replace function public.fines_guard_delete()
returns trigger language plpgsql
security definer set search_path = public
as $$
begin
  if old.forwarded_on is not null or old.paid_on is not null
     or old.appealed_on is not null or old.voided_at is not null then
    raise exception 'fine_has_outcome' using errcode = '42501';
  end if;
  if exists (select 1 from public.fine_files f where f.fine_id = old.id) then
    raise exception 'fine_has_files' using errcode = '42501';
  end if;
  return old;
end;
$$;
revoke all on function public.fines_guard_delete() from public, anon, authenticated;

drop trigger if exists fines_guard_delete on public.fines;
create trigger fines_guard_delete
  before delete on public.fines
  for each row execute function public.fines_guard_delete();

-- ── Права ────────────────────────────────────────────────────────────────────
alter table public.fines enable row level security;
alter table public.fine_files enable row level security;

grant select, insert, update, delete on public.fines to authenticated;
grant select, insert, update, delete on public.fine_files to authenticated;

-- Форма 116 (set-returning), не форма 091: подзапрос без ссылки на строку
-- становится hashed SubPlan и считается один раз на запрос, а не на строку.
create policy "fines select" on public.fines
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('incidents')));

create policy "fines write" on public.fines
  for all to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents')))
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents')));

create policy "fine files select" on public.fine_files
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('incidents')));

create policy "fine files write" on public.fine_files
  for all to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents')))
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents')));

-- ── Файлы штрафов в бакете documents ─────────────────────────────────────────
-- Путь: <org>/incidents/fines/<fine_id>/<файл>.
--
-- Сегодня чтение documents разрешено любому члену организации (008), кроме
-- второго сегмента employee-docs (121); страховки открыты всем — это
-- существующий долг, и копировать его нельзя: Bußgeldbescheid несёт имя водителя
-- и фото с камеры. Образец — 121 (исключение префикса в общей политике плюс своя
-- политика по модулю) и 151 (гейт вставки по праву правки модуля).
--
-- Политики на storage.objects РАЗРЕШАЮЩИЕ и складываются по OR, поэтому узкая
-- политика ничего не закрывает сама: общую надо переписать с исключением.
drop policy if exists "org members read their files" on storage.objects;
create policy "org members read their files" on storage.objects
  for select to authenticated
  using (
    bucket_id = any (array['vehicle-photos', 'damage-photos', 'documents', 'invoices'])
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and not (bucket_id = 'documents' and (storage.foldername(name))[2] = 'employee-docs')
    and not (bucket_id = 'documents' and (storage.foldername(name))[2] = 'incidents')
  );

drop policy if exists "incidents module reads incident files" on storage.objects;
create policy "incidents module reads incident files" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[2] = 'incidents'
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('incidents'))
  );

-- Загрузка: общая политика (последнее определение — 060) переписывается с тем же
-- исключением, рядом — своя по праву правки incidents.
drop policy if exists "org members upload their files" on storage.objects;
create policy "org members upload their files" on storage.objects
  for insert to authenticated
  with check (
    bucket_id in ('vehicle-photos', 'damage-photos', 'documents', 'invoices')
    and (
      public.current_user_is_active_member_direct(
        public.try_cast_uuid((storage.foldername(name))[1])
      )
      or (public.is_platform_admin() and public.has_active_support_session(
        public.try_cast_uuid((storage.foldername(name))[1])
      ))
    )
    and not (bucket_id = 'documents' and (storage.foldername(name))[2] = 'incidents')
  );

drop policy if exists "incidents module uploads incident files" on storage.objects;
create policy "incidents module uploads incident files" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'documents'
    and (storage.foldername(name))[2] = 'incidents'
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('incidents'))
  );

-- Удаление файла политику НЕ получает намеренно: в бакете удаляет только
-- администратор организации («org admins delete their files», 008). У человека с
-- incidents: edit без админства удаление пользовательским клиентом дало бы ноль
-- строк без ошибки — строка fine_files исчезла бы, а файл остался навсегда.
-- Поэтому удаление идёт служебным ключом ПОСЛЕ гарда (спек § 3.4, action
-- deleteFineFile).

-- ── Переезд машины между депо ────────────────────────────────────────────────
-- move_vehicle_to_location переписывает организацию поимённо по двадцати с лишним
-- таблицам, и новые туда сами не попадут (находка A3). Штраф едет за машиной: он
-- про машину, и в её карточке должен остаться. При переезде ЧЕЛОВЕКА штраф
-- остаётся с машиной, а driver_id продолжает указывать на него.
--
-- Функция переписана целиком из 150 (create or replace требует всего тела);
-- изменены только строки, помеченные «162». `accidents` и `accident_signatures`
-- появятся в фазе 2 и допишутся тогда же — ссылаться на несуществующие таблицы
-- здесь нельзя. Права на функцию (132) create or replace сохраняет.
create or replace function public.move_vehicle_to_location(p_vehicle uuid, p_target uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_source uuid;
  v_company uuid;
  v_target_company uuid;
  v_fleet text;
  v_new_fleet text;
  v_driver uuid;
  v_driver_org uuid;
  v_unassigned boolean := false;
  v_seq integer;
begin
  select organization_id, fleet_number, assigned_employee_id into v_source, v_fleet, v_driver
    from public.vehicles where id = p_vehicle for update;
  if v_source is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_source = p_target then raise exception 'same_location' using errcode = '22023'; end if;
  select coalesce(parent_id, id) into v_company from public.organizations where id = v_source;
  select coalesce(parent_id, id) into v_target_company from public.organizations where id = p_target;
  if v_target_company is null or v_target_company <> v_company then
    raise exception 'other_company' using errcode = '42501';
  end if;
  perform public.company_admin_or_raise(v_company);

  -- Номер парка: занят в целевой — следующий из её счётчика.
  v_new_fleet := v_fleet;
  if exists (select 1 from public.vehicles where organization_id = p_target and fleet_number = v_fleet) then
    update public.organizations set vehicle_seq = vehicle_seq + 1 where id = p_target returning vehicle_seq into v_seq;
    v_new_fleet := v_seq::text;
  end if;

  -- Водитель из другой локации — закрепление снимаем.
  if v_driver is not null then
    select organization_id into v_driver_org from public.employees where id = v_driver;
    if v_driver_org is distinct from p_target then v_unassigned := true; end if;
  end if;

  -- keep_fleet_number (063) не даёт менять номер через UPDATE; переезд — единственное
  -- законное исключение, и триггер пропускает его по локальному флагу транзакции.
  perform set_config('kepwise.renumber', 'on', true);
  update public.vehicles
     set organization_id = p_target,
         fleet_number = v_new_fleet,
         assigned_employee_id = case when v_unassigned then null else assigned_employee_id end
   where id = p_vehicle;
  perform set_config('kepwise.renumber', 'off', true);

  update public.vehicle_documents set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_tasks set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_odometer_entries set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_status_events set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_inspections set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_damage_inspections set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_damage_repairs set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_handovers set organization_id = p_target where vehicle_id = p_vehicle;
  -- 150: снятый водитель больше не ездит на машине — открытое закрепление закрываем
  -- моментом переезда, иначе история («кто ездил») показывала бы его по сей день.
  -- Машина без водителя с открытой строкой (висящая запись) закрывается тем же.
  if v_unassigned or v_driver is null then
    update public.vehicle_assignments
       set released_at = now()
     where vehicle_id = p_vehicle and released_at is null;
  end if;
  -- 150: смену organization_id истории страж пропускает только под флагом переезда.
  perform set_config('kepwise.move', 'on', true);
  update public.vehicle_assignments set organization_id = p_target where vehicle_id = p_vehicle;
  perform set_config('kepwise.move', 'off', true);
  update public.vehicle_telematics_map set organization_id = p_target where vehicle_id = p_vehicle;
  update public.fuel_entries set organization_id = p_target where vehicle_id = p_vehicle;
  update public.repairs set organization_id = p_target where vehicle_id = p_vehicle;
  update public.insurance_policies set organization_id = p_target where vehicle_id = p_vehicle;
  update public.notifications set organization_id = p_target where vehicle_id = p_vehicle;
  update public.workshop_movements set organization_id = p_target where vehicle_id = p_vehicle;
  -- 162: штраф едет за машиной.
  update public.fines set organization_id = p_target where vehicle_id = p_vehicle;

  -- Дочерние таблицы без vehicle_id — через родителя.
  update public.vehicle_damage_marks m set organization_id = p_target
    from public.vehicle_damage_inspections i
   where i.id = m.inspection_id and i.vehicle_id = p_vehicle;
  update public.vehicle_damage_signatures s set organization_id = p_target
    from public.vehicle_damage_inspections i
   where i.id = s.inspection_id and i.vehicle_id = p_vehicle;
  update public.vehicle_damage_inspection_completions c set organization_id = p_target
    from public.vehicle_damage_inspections i
   where i.id = c.inspection_id and i.vehicle_id = p_vehicle;
  update public.vehicle_damage_report_hashes h set organization_id = p_target
   where h.inspection_id in (select id from public.vehicle_damage_inspections where vehicle_id = p_vehicle)
      or h.repair_id in (select id from public.vehicle_damage_repairs where vehicle_id = p_vehicle);
  update public.vehicle_damage_repair_items it set organization_id = p_target
    from public.vehicle_damage_repairs r
   where r.id = it.repair_id and r.vehicle_id = p_vehicle;
  update public.vehicle_handover_signatures s set organization_id = p_target
    from public.vehicle_handovers h
   where h.id = s.handover_id and h.vehicle_id = p_vehicle;
  update public.vehicle_handover_photos p set organization_id = p_target
    from public.vehicle_handovers h
   where h.id = p.handover_id and h.vehicle_id = p_vehicle;
  update public.vehicle_handover_report_hashes rh set organization_id = p_target
    from public.vehicle_handovers h
   where h.id = rh.handover_id and h.vehicle_id = p_vehicle;
  update public.insurance_premiums pr set organization_id = p_target
    from public.insurance_policies pol
   where pol.id = pr.policy_id and pol.vehicle_id = p_vehicle;
  update public.insurance_files f set organization_id = p_target
    from public.insurance_policies pol
   where pol.id = f.policy_id and pol.vehicle_id = p_vehicle;
  update public.repair_parts rp set organization_id = p_target
    from public.repairs r
   where r.id = rp.repair_id and r.vehicle_id = p_vehicle;
  -- 162: файлы штрафа — через родителя.
  update public.fine_files ff set organization_id = p_target
    from public.fines fn
   where fn.id = ff.fine_id and fn.vehicle_id = p_vehicle;

  return jsonb_build_object(
    'from', v_source, 'to', p_target,
    'fleet_number', v_new_fleet, 'fleet_number_before', v_fleet,
    'fleet_number_changed', v_new_fleet <> v_fleet,
    'driver_unassigned', v_unassigned
  );
end;
$$;

commit;
```

- [ ] **Шаг 2: Написать 163**

```sql
-- 163. Категория ответственности «ДТП и штрафы» (20.09).
--
-- Значение перечисления совпадает с ключом модуля `incidents` — на этом стоит общее
-- правило маршрутизации: ответственный за область X обязан иметь модуль X, иначе
-- напоминание уходит владельцу (src/lib/reminders/query.ts, responsibleCanRead).
-- Без этой записи срок Anhörungsbogen не адресовался бы никому.
--
-- Отдельным файлом и БЕЗ begin/commit: `alter type … add value` в одной транзакции
-- с использованием этого значения не работает. Образец — 139 (та же операция для
-- 'insurance') и 071 (для 'compliance'). Своих таблиц, политик и прав миграция не
-- добавляет: org_responsibilities уже существует со своей RLS (только админ
-- компании), меняется лишь домен колонки category.
alter type public.responsibility_category add value if not exists 'incidents';
```

- [ ] **Шаг 3: Прогнать локально**

```bash
npm run db:reset && docker restart supabase_kong_kepwise
```
**Ожидаемо:** обе миграции применяются без ошибок, сид проходит.

- [ ] **Шаг 4: Проверить стражей и политики запросом** (в локальном psql)

```sql
-- 1. on delete restrict держит машину со штрафом
select count(*) from pg_constraint c
  join pg_class t on t.oid = c.conrelid
 where t.relname = 'fines' and c.confdeltype = 'r';   -- ожидаем >= 2 (vehicle_id, driver_id)

-- 2. страж удаления не пускает штраф с исходом
insert into public.fines (organization_id, vehicle_id, occurred_at, paid_on)
  select organization_id, id, now(), current_date from public.vehicles limit 1
  returning id \gset
delete from public.fines where id = :'id';            -- ожидаем ERROR: fine_has_outcome

-- 3. префикс incidents выпал из общей политики чтения
select policyname from pg_policies
 where schemaname = 'storage' and tablename = 'objects'
   and qual like '%incidents%';                       -- ожидаем 2 строки: общая (not …) и своя

-- 4. функция переезда знает про штрафы
select position('public.fines' in pg_get_functiondef(
  'public.move_vehicle_to_location(uuid,uuid)'::regprocedure)) > 0;   -- ожидаем t

-- 5. значение enum на месте
select 'incidents'::public.responsibility_category;   -- ожидаем строку без ошибки
```

- [ ] **Шаг 5: Проверки и коммит**

```bash
npm run qa:grants && npm run qa:rls && npm run lint && npm run test:run
```
**Ожидаемо:** `qa:grants` не находит права без политики (у `fines` и `fine_files` grant и policy идут парой); `qa:rls` зелёный.

Отдать владельцу текст 162 и 163 в чат полным текстом + проверочный запрос из шага 4 (пункты 1, 3, 4, 5) для SQL Editor. Зависимый код не пушить, пока `supabase/CLOUD.md` не обновлён через `npm run qa:cloud`.

Коммит: `feat(incidents): миграции 162 и 163 — штрафы, политики и область ответственных`.

---

### Task 2: Регистрация ключа модуля и типы

Всё, о чём компилятор НЕ напомнит (спек § 8): единственный `Record` по `ModuleKey` — `Partial`.

**Files:**
- Modify: `src/types/database.ts`, `src/lib/auth/home.ts`, `src/lib/team/module-access.ts`, `src/app/(app)/tools/page.tsx`, `src/lib/activity/aggregate.ts`, `src/lib/qa/unbounded-select.test.ts`, `scripts/qa-routes.mjs`, `src/lib/i18n/glossary.ts`
- Create: `src/app/(app)/incidents/page.tsx`

**Interfaces:**
- Produces: `ModuleKey | "incidents"`, `ResponsibilityCategory | "incidents"`, типы `Fine`, `FineFile`, `FineKind`, `FineDriverSource`, `FineStatusDateField`; маршрут `/incidents`.

- [ ] **Шаг 1: Типы**

`src/types/database.ts` — четыре точки, все проверены по коду 20.09:
- `ModuleKey` (строка 108–127): добавить `| "incidents"` после `| "insurance"` (строка 119), до комментария про разделы настроек.
- `MODULE_KEYS` (строка 166–189): добавить `"incidents",` после `"insurance",` (строка 177).
- `ResponsibilityCategory` (строка 141–152): добавить после `| "insurance"`:
```ts
  // Штрафы и ДТП ведёт отдельный человек, и право под них отдельное (162/163) —
  // значит и ответственный отдельный, иначе срок Anhörungsbogen не видит никто.
  | "incidents";
```
- `RESPONSIBILITY_CATEGORIES` (строка 154–164): добавить `"incidents",` после `"insurance",`.

Туда же — прикладные типы:
```ts
/** Вид нарушения из постановления (миграция 162). */
export type FineKind = "speed" | "parking" | "phone" | "distance" | "red_light" | "other";

/**
 * Откуда взялся водитель штрафа. `null` — не подставлен.
 * `current` — истории закреплений на тот момент не было, подставлен нынешний
 * водитель: в статистике такие строки отличимы от достоверных (спек § 3.2).
 */
export type FineDriverSource = "plan" | "assignment" | "current" | "manual";

/** Даты исхода, каждая ставится своей кнопкой и отменяется очисткой. */
export type FineStatusDateField = "forwarded_on" | "paid_on" | "appealed_on";

export interface Fine {
  id: string;
  organization_id: string;
  vehicle_id: string;
  occurred_at: string;
  kind: FineKind;
  amount: number | null;
  authority: string;
  case_number: string;
  received_on: string | null;
  /** Срок ответа ИЗ ПИСЬМА; пусто у парковочного штрафа — это норма. */
  hearing_due_on: string | null;
  payment_due_on: string | null;
  driver_id: string | null;
  driver_source: FineDriverSource | null;
  /** «Водитель не установлен, платит фирма» — штатный исход, не недоделка. */
  driver_unresolved: boolean;
  forwarded_on: string | null;
  paid_on: string | null;
  appealed_on: string | null;
  charged_to_driver: boolean;
  charged_amount: number | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  note: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface FineFile {
  id: string;
  organization_id: string;
  fine_id: string;
  file_path: string;
  title: string;
  created_by: string | null;
  created_at: string;
}
```

- [ ] **Шаг 2: Домашний путь**

`src/lib/auth/home.ts:13-23` — в `HOMES` после `["insurance", "/insurance"]` (строка 21):
```ts
  ["incidents", "/incidents"],
```
Без этой строки человек с единственным правом `incidents` уезжает на `/tools`, а `/incidents` без права — на `homePath`, и получается «вход есть, а дома нет».

- [ ] **Шаг 3: Экран прав и подсказки**

`src/lib/team/module-access.ts`:
- `MODULES` (строка 9–13): `"incidents"` после `"insurance"`.
- `MODULE_HELP` (строка 48–66): `incidents: { opens: "helpIncidentsOpens", risk: "helpIncidentsRisk" },` после строки `insurance`.
- `MODULE_LABEL` (строка 69–79) **не трогаем**: подпись берётся `t(MODULE_LABEL[m] ?? m)`, то есть ключом `incidents`, — ровно то, чего требует спек § 8.

- [ ] **Шаг 4: i18n-минимум этой задачи**

Ключи `MODULE_HELP` — литералы, их видит `keys-exist.test.ts`, поэтому добавляем сразу, а не в задаче 12:
```bash
npm run i18n:add -- incidents "Unfälle & Bußgelder" "ДТП и штрафы" "Accidente și amenzi" "Incidents & fines" "Kazalar ve cezalar" "Wypadki i mandaty"
npm run i18n:add -- helpIncidentsOpens "Bußgelder und Unfälle: Fahrer ermitteln, Fristen, Beträge, Belege." "Штрафы и ДТП: установление водителя, сроки, суммы, сканы." "Amenzi și accidente: stabilirea șoferului, termene, sume, documente." "Fines and accidents: identify the driver, deadlines, amounts, scans." "Cezalar ve kazalar: sürücü tespiti, süreler, tutarlar, belgeler." "Mandaty i wypadki: ustalenie kierowcy, terminy, kwoty, skany."
npm run i18n:add -- helpIncidentsRisk "Sieht Namen der Fahrer und Beträge der Bußgelder; kann Fahrer und Fristen ändern." "Видит имена водителей и суммы штрафов; может менять водителя и сроки." "Vede numele șoferilor și sumele amenzilor; poate schimba șoferul și termenele." "Sees driver names and fine amounts; can change the driver and deadlines." "Sürücü adlarını ve ceza tutarlarını görür; sürücüyü ve süreleri değiştirebilir." "Widzi nazwiska kierowców i kwoty mandatów; może zmienić kierowcę i terminy."
npm run i18n:add -- incidentsSubtitle "Bußgelder und Unfälle an einem Ort." "Штрафы и ДТП в одном месте." "Amenzi și accidente într-un singur loc." "Fines and accidents in one place." "Cezalar ve kazalar tek yerde." "Mandaty i wypadki w jednym miejscu."
npm run i18n:add -- incFines "Bußgelder" "Штрафы" "Amenzi" "Fines" "Cezalar" "Mandaty"
npm run i18n:add -- incAccidents "Unfälle" "ДТП" "Accidente" "Accidents" "Kazalar" "Wypadki"
npm run i18n:add -- incAccidentsSoon "Kommt im nächsten Schritt." "Появится следующим шагом." "Urmează în pasul următor." "Coming in the next step." "Bir sonraki adımda geliyor." "Pojawi się w następnym kroku."
```
Глоссарий: в `GLOSSARY_ANCHORS` (`src/lib/i18n/glossary.ts:35`) добавить якорь — немецкий рынок знает это слово, и «Strafe» его не заменяет:
```ts
  {
    key: "incFines",
    de: "Bußgeld",
    why: "Штраф по OWiG называется Bußgeld; «Strafe» — это уголовное наказание, и диспетчер с этим словом процесс не узнает.",
  },
```
(`Bußgelder` содержит `Bußgeld` — сторож проверяет вхождение подстроки, `glossary.test.ts:19`.)

- [ ] **Шаг 5: Хаб `/incidents`**

`src/app/(app)/incidents/page.tsx` — две плитки по образцу `src/app/(app)/tools/page.tsx:46-55`:
```tsx
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { HubLink } from "@/components/ui/hub-link";
import { ComingSoonItem } from "@/components/ui/coming-soon-item";

// Хаб раздела: штрафы — первыми, ДТП — вторыми, в одном разделе (решение 2 спека).
export default async function IncidentsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "incidents")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "incidents")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "incidentsSubtitle")}</p>
      </div>
      <HubLink href="/incidents/fines" icon="list" title={t(locale, "incFines")} />
      {/* Пустая плитка словами, а не пустой рамкой: раздел заявлен, и молчать о
          втором входе значит оставить человека гадать, куда заводить ДТП. */}
      <ComingSoonItem icon="shield" title={t(locale, "incAccidents")} desc={t(locale, "incAccidentsSoon")} badge={t(locale, "comingSoon")} note={t(locale, "comingSoonNote")} />
    </div>
  );
}
```

`src/app/(app)/tools/page.tsx` — после строки 30 добавить `const canIncidents = admin || hasModuleAccess(session, "incidents");`, после плитки страховок (строка 54):
```tsx
      {canIncidents && <HubLink href="/incidents" icon="alert" title={t(locale, "incidents")} />}
```
(имя иконки сверить по `src/components/ui/app-icon.tsx`; если `alert` нет — `shield`.)

- [ ] **Шаг 6: Журнал активности и сторожа**

`src/lib/activity/aggregate.ts:17-37` — в `PATH_LABEL_KEYS` перед `["/insurance", "insTitle"]`:
```ts
  ["/incidents", "incidents"],
```
Иначе в журнале активности вместо названия раздела будет сырой путь.

`src/lib/qa/unbounded-select.test.ts:23-39` — в `GROWING` добавить, до первой выборки в коде:
```ts
  // Штрафы (162): письма приходят месяцами, потолок в тысячу строк достигается тихо.
  "fines",
```

`scripts/qa-routes.mjs`:
- `realIds` (строка 41–55), после `policy:` (строка 47):
```js
    fine: q("select id from fines where organization_id='$ORG' order by occurred_at desc limit 1"),
```
- `expand` (строка 59–86), в `guess` после `insurance: ids.policy` (строка 67):
```js
    fines: ids.fine,
```
(сегмент маршрута `/incidents/fines/[id]` содержит `/fines/`, поэтому угадывание по сегменту срабатывает; `/incidents/fines/by-driver` и `/incidents/fines/new` параметров не содержат и в `expand` не попадают.)

- [ ] **Шаг 7: Проверки и коммит**

```bash
npm run qa:map && npm run lint && npm run test:run
```
**Ожидаемо:** `messages.test`, `keys-exist.test`, `glossary.test` зелёные; `app-guide.test` упадёт на `/incidents` — добавить абзац в `src/lib/assistant/app-guide.ts` в ЭТОМ же коммите (две строки: что за раздел и что в нём сейчас только штрафы).

Проверить глазами на прод-сборке под аккаунтом с одним правом `incidents`: `/settings/team` показывает «ДТП и штрафы» с подсказкой, `/settings/responsibilities` — строку области, вход ведёт на `/incidents`, а не на `/tools`.

Коммит: `feat(incidents): ключ модуля, область ответственных, хаб раздела`.

---

### Task 3: Чистая логика — статус, сроки, агрегация

**Files:**
- Create: `src/lib/incidents/fine-status.ts`, `src/lib/incidents/fine-status.test.ts`, `src/lib/incidents/fine-deadlines.ts`, `src/lib/incidents/fine-deadlines.test.ts`, `src/lib/incidents/by-driver.ts`, `src/lib/incidents/by-driver.test.ts`

**Interfaces:**
- Produces: `fineStatus`, `FineStatus`, `fineBucket`, `FineBucket`, `fineDeadlines`, `FineDeadline`, `suggestHearingDue`, `FINE_SOON_DAYS`, `fineStatsByDriver`, `DriverFineStats`.
- Consumes: `todayIn` (`src/lib/i18n/datetime.ts:160`), `daysBetween` — свой, по образцу `src/lib/insurance/deadlines.ts:44`.

- [ ] **Шаг 1: Написать падающие тесты**

`src/lib/incidents/fine-status.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { fineStatus, fineBucket } from "./fine-status";

const base = {
  voided_at: null, paid_on: null, appealed_on: null, forwarded_on: null,
  driver_id: null, driver_unresolved: false,
};

describe("fineStatus", () => {
  it("ошибочный перебивает всё — даже оплату", () => {
    expect(fineStatus({ ...base, voided_at: "2026-09-01T10:00:00Z", paid_on: "2026-08-01" })).toBe("voided");
  });
  it("оплачен важнее обжалования: обжаловали, проиграли, заплатили", () => {
    expect(fineStatus({ ...base, appealed_on: "2026-08-01", paid_on: "2026-09-01" })).toBe("paid");
  });
  it("передан в орган — когда исхода ещё нет", () => {
    expect(fineStatus({ ...base, forwarded_on: "2026-09-01", driver_id: "e1" })).toBe("forwarded");
  });
  it("водитель определён", () => {
    expect(fineStatus({ ...base, driver_id: "e1" })).toBe("driver_known");
  });
  it("водитель не установлен — отдельный исход, не «получен»", () => {
    expect(fineStatus({ ...base, driver_unresolved: true })).toBe("driver_unresolved");
  });
  it("получен — по умолчанию", () => {
    expect(fineStatus(base)).toBe("received");
  });
});

describe("fineBucket (чипы списка)", () => {
  it("«нужен водитель» исключает driver_unresolved", () => {
    expect(fineBucket({ ...base, driver_unresolved: true })).not.toBe("needs_driver");
  });
  it("«нужен водитель» исключает forwarded_on: ответ органу уже отправлен", () => {
    expect(fineBucket({ ...base, forwarded_on: "2026-09-01" })).toBe("awaiting_authority");
  });
  it("оплаченный и ошибочный — закрыты", () => {
    expect(fineBucket({ ...base, paid_on: "2026-09-01" })).toBe("closed");
    expect(fineBucket({ ...base, voided_at: "2026-09-01T00:00:00Z" })).toBe("closed");
  });
  it("водитель назван, ответ не отправлен — к оплате", () => {
    expect(fineBucket({ ...base, driver_id: "e1" })).toBe("to_pay");
  });
  it("чипы не пересекаются: сумма по корзинам равна числу строк", () => {
    const rows = [base, { ...base, driver_id: "e1" }, { ...base, forwarded_on: "2026-09-01" }, { ...base, paid_on: "2026-09-01" }];
    const counts = rows.map(fineBucket);
    expect(new Set(counts).size).toBe(4);
  });
});
```

`src/lib/incidents/fine-deadlines.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { fineDeadlines, suggestHearingDue } from "./fine-deadlines";

const open = {
  hearing_due_on: null, payment_due_on: null,
  forwarded_on: null, paid_on: null, appealed_on: null, voided_at: null,
};

describe("сроки штрафа", () => {
  it("пустой hearing_due_on не рождает срока: у парковочного ответа не бывает", () => {
    expect(fineDeadlines(open, "2026-09-20")).toEqual([]);
  });
  it("Anhörungsbogen за три дня — предупреждение", () => {
    const d = fineDeadlines({ ...open, hearing_due_on: "2026-09-23" }, "2026-09-20");
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ kind: "hearing", daysLeft: 3, severity: "yellow" });
  });
  it("просроченный Anhörungsbogen красный и не исчезает — даже месяц спустя", () => {
    const d = fineDeadlines({ ...open, hearing_due_on: "2026-08-01" }, "2026-09-20");
    expect(d[0]).toMatchObject({ kind: "hearing", severity: "red" });
    expect(d[0].daysLeft).toBeLessThan(0);
  });
  it("за неделю до срока — молчим", () => {
    expect(fineDeadlines({ ...open, hearing_due_on: "2026-09-30" }, "2026-09-20")).toEqual([]);
  });
  it("любой исход гасит Anhörungsbogen — иначе оплаченная парковка краснеет вечно", () => {
    for (const patch of [{ forwarded_on: "2026-09-19" }, { paid_on: "2026-09-19" }, { appealed_on: "2026-09-19" }, { voided_at: "2026-09-19T08:00:00Z" }]) {
      expect(fineDeadlines({ ...open, hearing_due_on: "2026-08-01", ...patch }, "2026-09-20")).toEqual([]);
    }
  });
  it("оплату гасят paid_on, appealed_on и voided_at, но НЕ forwarded_on", () => {
    expect(fineDeadlines({ ...open, payment_due_on: "2026-09-21", forwarded_on: "2026-09-10" }, "2026-09-20")).toHaveLength(1);
    expect(fineDeadlines({ ...open, payment_due_on: "2026-09-21", paid_on: "2026-09-19" }, "2026-09-20")).toEqual([]);
  });
  it("оба срока живы — два элемента", () => {
    expect(fineDeadlines({ ...open, hearing_due_on: "2026-09-21", payment_due_on: "2026-09-22" }, "2026-09-20")).toHaveLength(2);
  });
});

describe("подсказка срока ответа", () => {
  it("получение + 7 дней", () => {
    expect(suggestHearingDue("2026-09-20")).toBe("2026-09-27");
  });
  it("через границу месяца", () => {
    expect(suggestHearingDue("2026-09-28")).toBe("2026-10-05");
  });
  it("без даты получения подсказывать нечего", () => {
    expect(suggestHearingDue(null)).toBeNull();
  });
});
```

`src/lib/incidents/by-driver.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { fineStatsByDriver } from "./by-driver";

const f = (p: Partial<Parameters<typeof fineStatsByDriver>[0][number]>) => ({
  driver_id: "e1", driver_source: "assignment" as const, driver_unresolved: false,
  occurred_at: "2026-06-15T10:00:00Z", kind: "speed" as const, amount: 60,
  charged_to_driver: false, charged_amount: null, voided_at: null, ...p,
});

describe("статистика по водителям", () => {
  it("складывает штрафы и удержания одного человека", () => {
    const [row] = fineStatsByDriver(
      [f({}), f({ amount: 40, kind: "parking", charged_to_driver: true, charged_amount: 40 })],
      "2026-01-01", "2026-12-31", "Europe/Berlin",
    );
    expect(row).toMatchObject({ driverId: "e1", count: 2, amount: 100, chargedAmount: 40 });
    expect(row.byKind.speed).toBe(1);
    expect(row.byKind.parking).toBe(1);
  });
  it("ошибочный штраф в статистику не входит", () => {
    expect(fineStatsByDriver([f({ voided_at: "2026-07-01T00:00:00Z" })], "2026-01-01", "2026-12-31", "Europe/Berlin")).toEqual([]);
  });
  it("нарушение в 23:50 по Берлину считается берлинским днём, а не UTC-завтра", () => {
    // 2026-06-30T21:50:00Z = 30.06 23:50 по Берлину: период по июнь включительно берёт.
    expect(fineStatsByDriver([f({ occurred_at: "2026-06-30T21:50:00Z" })], "2026-06-01", "2026-06-30", "Europe/Berlin")).toHaveLength(1);
  });
  it("строки без водителя собираются в одну с driverId = null", () => {
    const rows = fineStatsByDriver(
      [f({ driver_id: null, driver_source: null, driver_unresolved: true }), f({ driver_id: null, driver_source: null })],
      "2026-01-01", "2026-12-31", "Europe/Berlin",
    );
    expect(rows.filter((r) => r.driverId === null)).toHaveLength(1);
    expect(rows.find((r) => r.driverId === null)!.count).toBe(2);
  });
  it("подстановка нынешним водителем считается отдельно — достоверность ниже", () => {
    const [row] = fineStatsByDriver([f({ driver_source: "current" })], "2026-01-01", "2026-12-31", "Europe/Berlin");
    expect(row.currentSourceCount).toBe(1);
  });
  it("порядок — по сумме вниз, при равенстве по числу штрафов", () => {
    const rows = fineStatsByDriver(
      [f({ driver_id: "a", amount: 30 }), f({ driver_id: "b", amount: 200 })],
      "2026-01-01", "2026-12-31", "Europe/Berlin",
    );
    expect(rows.map((r) => r.driverId)).toEqual(["b", "a"]);
  });
});
```

- [ ] **Шаг 2: Убедиться, что тесты падают**

```bash
npx vitest run src/lib/incidents
```
**Ожидаемо:** три файла не собираются («Cannot find module ./fine-status»).

- [ ] **Шаг 3: Реализовать**

`src/lib/incidents/fine-status.ts`:
```ts
// src/lib/incidents/fine-status.ts — статус штрафа и корзина для чипов списка.
//
// Статус НЕ хранится в базе (спек § 4.1): хранить его рядом с датами значит
// однажды получить «оплачен» без даты оплаты. Здесь одно правило на продукт —
// список, карточка, карточка машины и статистика читают его отсюда.
import type { FineStatusDateField } from "@/types/database";

export type FineStatus =
  | "voided" | "paid" | "appealed" | "forwarded"
  | "driver_known" | "driver_unresolved" | "received";

/** Поля, которых хватает для статуса: карточке не нужно тянуть всю строку. */
export interface FineStatusInput {
  voided_at: string | null;
  paid_on: string | null;
  appealed_on: string | null;
  forwarded_on: string | null;
  driver_id: string | null;
  driver_unresolved: boolean;
}

export function fineStatus(f: FineStatusInput): FineStatus {
  if (f.voided_at) return "voided";
  if (f.paid_on) return "paid";
  if (f.appealed_on) return "appealed";
  if (f.forwarded_on) return "forwarded";
  if (f.driver_id) return "driver_known";
  if (f.driver_unresolved) return "driver_unresolved";
  return "received";
}

/**
 * Корзина чипа. РОВНО ОДНА на штраф: корзины не пересекаются, поэтому счётчики
 * чипов складываются в общее число строк, и человек не ищет, где же «потерялся»
 * штраф, который попал сразу в два фильтра.
 *
 * Порядок проверок и есть решение спека § 4.2: чип «нужен водитель» исключает и
 * `driver_unresolved` (штатный исход «платит фирма»), и `forwarded_on` (ответ
 * «Fahrer nicht feststellbar» органу уже отправлен) — оба отпадают раньше.
 */
export type FineBucket = "needs_driver" | "awaiting_authority" | "to_pay" | "closed";

export function fineBucket(f: FineStatusInput): FineBucket {
  if (f.voided_at || f.paid_on) return "closed";
  if (f.forwarded_on || f.appealed_on) return "awaiting_authority";
  if (!f.driver_id && !f.driver_unresolved) return "needs_driver";
  return "to_pay";
}

/** Поле исхода → ключ подписи кнопки. Порядок — как на карточке. */
export const FINE_STATUS_FIELDS: { field: FineStatusDateField; labelKey: string }[] = [
  { field: "forwarded_on", labelKey: "fineForwarded" },
  { field: "paid_on", labelKey: "finePaid" },
  { field: "appealed_on", labelKey: "fineAppealed" },
];
```

`src/lib/incidents/fine-deadlines.ts`:
```ts
// src/lib/incidents/fine-deadlines.ts — сроки штрафа, о которых надо напомнить.
//
// Два срока (спек § 3.3):
//   • Anhörungsbogen — вернуть ответ органу. Срок стоит В ПИСЬМЕ и здесь НЕ
//     вычисляется: «получение + 7» — только подсказка при вводе, и только когда
//     человек отметил письмо как Anhörungsbogen. У парковочного штрафа
//     (Halterhaftung) ответа не бывает вовсе, и пустой срок там — норма.
//   • Оплата — payment_due_on.
//
// Гасить срок любой из дат исхода обязательно: иначе оплаченный парковочный штраф
// краснеет вечно, и человек ставит ложную «передачу в орган», чтобы замолчало.
//
// Без I/O: одно правило для ленты напоминаний, списка и карточки.

export interface FineDeadlineInput {
  hearing_due_on: string | null;
  payment_due_on: string | null;
  forwarded_on: string | null;
  paid_on: string | null;
  appealed_on: string | null;
  voided_at: string | null;
}

export type FineDeadlineKind = "hearing" | "payment";

export interface FineDeadline {
  kind: FineDeadlineKind;
  date: string;
  /** Дней до срока; ≤ 0 — уже наступил. */
  daysLeft: number;
  severity: "red" | "yellow";
}

/** Ближе этого — предупреждение (спек § 3.3: «≤ 3 дня»). */
export const FINE_SOON_DAYS = 3;
/** Anhörungsbogen: семь дней с получения — подсказка при вводе, не расчёт срока. */
export const HEARING_HINT_DAYS = 7;

/** Дней между календарными датами YYYY-MM-DD. Отрицательное — срок прошёл. */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

/** Подсказка «до какого числа ответить». Даты получения нет — подсказывать нечего. */
export function suggestHearingDue(receivedOn: string | null | undefined): string | null {
  if (!receivedOn) return null;
  const t = Date.parse(`${receivedOn}T00:00:00Z`);
  if (Number.isNaN(t)) return null;
  return new Date(t + HEARING_HINT_DAYS * 86_400_000).toISOString().slice(0, 10);
}

export function fineDeadlines(f: FineDeadlineInput, today: string): FineDeadline[] {
  const out: FineDeadline[] = [];
  const closed = Boolean(f.voided_at || f.paid_on || f.appealed_on);

  // Ответ органу гасит и сам ответ (forwarded_on), и любой исход.
  if (f.hearing_due_on && !closed && !f.forwarded_on) {
    const daysLeft = daysBetween(today, f.hearing_due_on);
    if (daysLeft <= FINE_SOON_DAYS) {
      out.push({ kind: "hearing", date: f.hearing_due_on, daysLeft, severity: daysLeft < 0 ? "red" : "yellow" });
    }
  }

  // Отправленный ответ оплату не гасит: орган ответит, и платить всё равно придётся.
  if (f.payment_due_on && !closed) {
    const daysLeft = daysBetween(today, f.payment_due_on);
    if (daysLeft <= FINE_SOON_DAYS) {
      out.push({ kind: "payment", date: f.payment_due_on, daysLeft, severity: daysLeft < 0 ? "red" : "yellow" });
    }
  }

  return out;
}
```

`src/lib/incidents/by-driver.ts`:
```ts
// src/lib/incidents/by-driver.ts — «кто копит штрафы» за период.
//
// Период задаётся календарными датами в поясе фирмы, а момент нарушения хранится
// как timestamptz: нарушение в 23:50 по Берлину обязано попасть в берлинский день,
// а не в UTC-завтра (спек § 7). День момента берём тем же `todayIn`, что и «сегодня»
// — функция принимает произвольный момент вторым аргументом, и второго правила
// перевода момента в день в продукте быть не должно.
//
// Ошибочные штрафы (voided_at) исключаются: они остаются в истории, но расходом
// фирмы и «счётом» водителя не являются (спек § 4.1, находка A6).
import { todayIn } from "@/lib/i18n/datetime";
import type { FineDriverSource, FineKind } from "@/types/database";

export interface FineForStats {
  driver_id: string | null;
  driver_source: FineDriverSource | null;
  driver_unresolved: boolean;
  occurred_at: string;
  kind: FineKind;
  amount: number | null;
  charged_to_driver: boolean;
  charged_amount: number | null;
  voided_at: string | null;
}

export interface DriverFineStats {
  /** `null` — строки без названного водителя, одной группой. */
  driverId: string | null;
  count: number;
  amount: number;
  chargedAmount: number;
  byKind: Record<FineKind, number>;
  /**
   * Сколько строк подставлено нынешним водителем (`source = current`): истории
   * закреплений на тот момент не было, и такая строка слабее остальных. Экран
   * показывает это числом, а не прячет — иначе «пять штрафов» читается как факт.
   */
  currentSourceCount: number;
}

const EMPTY_KINDS = (): Record<FineKind, number> => ({
  speed: 0, parking: 0, phone: 0, distance: 0, red_light: 0, other: 0,
});

export function fineStatsByDriver(
  fines: readonly FineForStats[],
  from: string,
  to: string,
  tz: string,
): DriverFineStats[] {
  const by = new Map<string, DriverFineStats>();
  for (const f of fines) {
    if (f.voided_at) continue;
    const day = todayIn(tz, new Date(f.occurred_at));
    if (day < from || day > to) continue;
    const key = f.driver_id ?? "";
    let row = by.get(key);
    if (!row) {
      row = { driverId: f.driver_id, count: 0, amount: 0, chargedAmount: 0, byKind: EMPTY_KINDS(), currentSourceCount: 0 };
      by.set(key, row);
    }
    row.count++;
    row.amount += f.amount ?? 0;
    if (f.charged_to_driver) row.chargedAmount += f.charged_amount ?? 0;
    row.byKind[f.kind]++;
    if (f.driver_source === "current") row.currentSourceCount++;
  }
  // Сумма вниз, при равенстве — число штрафов, при равенстве — идентификатор:
  // без последнего два захода на один список давали бы разный порядок.
  return [...by.values()].sort(
    (a, b) => b.amount - a.amount || b.count - a.count || (a.driverId ?? "").localeCompare(b.driverId ?? ""),
  );
}
```

- [ ] **Шаг 4: Тесты зелёные**

```bash
npx vitest run src/lib/incidents
```
**Ожидаемо:** 3 файла, все тесты проходят.

- [ ] **Шаг 5: Коммит**

```bash
npm run lint && npm run test:run
```
Коммит: `feat(incidents): статус штрафа, сроки и статистика по водителям`.

---

### Task 4: `incidentsLookup` и `suggestDriverAt`

Самая тонкая задача. Правило 3.2 целиком, пять исходов `driver_source`, находки B1 и B2.

**Files:**
- Create: `src/lib/incidents/suggest.ts`, `src/lib/incidents/suggest.test.ts`, `src/lib/incidents/lookup-server.ts`

**Interfaces:**
- Consumes: `driverOfVehicleOnDay` + `AssignmentSpan` (`src/lib/fleet/driver-at.ts:16,41`), `loadPeriod` (`src/lib/tourenplanung/load.ts:37`), `buildBoard` (`src/lib/tourenplanung/board.ts:209`), `createAdminClient` (`src/lib/supabase/admin.ts:5`), `hasModuleAccess`/`hasOrgContext` (`src/lib/auth/session.ts:221,266`), `readAll`, `todayIn`.
- Produces: `incidentsLookup(session)`, `suggestDriverAt(session, vehicleId, occurredAt)`, `pickDriver(input)`, типы `IncidentVehicle`, `IncidentPerson`, `IncidentsLookup`, `DriverSuggestion`, `DriverCandidate`, `SuggestInput`.

**Почему служебный клиент.** Проверено по живой схеме: `vehicles select` (116:862) знает `fleet`/`fuel`/`maintenance`, плюс отдельные политики для `compliance` (116:866), `inspection` (123:39), `scheduling` (135) и `insurance` (140); `employees select` (116:210) — `fleet`/`hr`/`scheduling`/`fuel`/`maintenance` плюс `compliance` (116:215); `assignments select` (150:631) — `fleet`/`scheduling`. Модуля `incidents` нет ни в одной. Человек с одним правом `incidents` не увидел бы ни машин в выборе, ни подсказки водителя — и без единой ошибки на экране (находка A1). Политики НЕ расширяем: построчное право на `employees` открыло бы IBAN, налоговый номер, страховую и документы целиком — на этом в проекте уже обжигались (решение владельца 20.09, спек § 3.1а).

- [ ] **Шаг 1: Написать падающие тесты на чистое правило**

`src/lib/incidents/suggest.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { pickDriver } from "./suggest";

const base = {
  planCandidates: [] as { employeeId: string; tourNumber: string }[],
  assignmentDriver: null as string | null,
  hasHistory: false,
  currentDriver: null as string | null,
  historySince: null as string | null,
  day: "2026-06-12",
  stammDisplaced: false,
};

describe("подсказка водителя (спек § 3.2)", () => {
  it("нет ничего — пусто, а не выдуманный человек", () => {
    expect(pickDriver(base)).toMatchObject({ employeeId: null, source: null, candidates: [] });
  });

  it("журнал закреплений называет человека — source = assignment", () => {
    expect(pickDriver({ ...base, hasHistory: true, assignmentDriver: "petru" }))
      .toMatchObject({ employeeId: "petru", source: "assignment" });
  });

  it("один человек на туре ЭТОЙ машины перебивает закрепление: замена — явное решение диспетчера", () => {
    const r = pickDriver({ ...base, hasHistory: true, assignmentDriver: "petru", planCandidates: [{ employeeId: "ion", tourNumber: "T-14" }] });
    expect(r).toMatchObject({ employeeId: "ion", source: "plan" });
    expect(r.explainKey).toBe("incSrcPlanExplain");
    expect(r.explainParams).toMatchObject({ date: "2026-06-12", tour: "T-14" });
  });

  it("двое на турах этой машины — не выбираем, показываем список", () => {
    const r = pickDriver({ ...base, hasHistory: true, assignmentDriver: "petru",
      planCandidates: [{ employeeId: "ion", tourNumber: "T-14" }, { employeeId: "vasile", tourNumber: "T-15" }] });
    expect(r.employeeId).toBeNull();
    expect(r.source).toBeNull();
    expect(r.candidates.map((c) => c.employeeId)).toEqual(["ion", "vasile"]);
  });

  it("замена со СВОИМ бусом на этой машине не появляется: доска дала ей её номер (находка B1)", () => {
    // planCandidates собраны по клетке, у которой fleet_number = наша машина.
    // У замены со своим бусом клетка несёт ЕЁ номер, значит сюда она не попадает,
    // а вытесненный Stammfahrer в этот день не ездил — говорим об этом словами.
    const r = pickDriver({ ...base, hasHistory: true, assignmentDriver: "petru", stammDisplaced: true });
    expect(r).toMatchObject({ employeeId: "petru", source: "assignment" });
    expect(r.warningKey).toBe("incSrcStammDisplaced");
  });

  it("истории нет вовсе — предлагаем нынешнего водителя отдельным исходом (находка B2)", () => {
    const r = pickDriver({ ...base, hasHistory: false, currentDriver: "petru", historySince: "2026-09-03" });
    expect(r).toMatchObject({ employeeId: "petru", source: "current", historySince: "2026-09-03" });
    expect(r.explainKey).toBe("incSrcCurrentExplain");
    expect(r.explainParams).toMatchObject({ since: "2026-09-03" });
  });

  it("история есть, но на тот момент никого — нынешний водитель только кандидат, не подставлен", () => {
    const r = pickDriver({ ...base, hasHistory: true, assignmentDriver: null, currentDriver: "petru", historySince: "2026-09-03" });
    expect(r.employeeId).toBeNull();
    expect(r.source).toBeNull();
    expect(r.candidates).toEqual([{ employeeId: "petru", reason: "current", tourNumber: null }]);
  });

  it("manual подсказка не возвращает никогда — это исход правки человеком", () => {
    const sources = [
      pickDriver(base), pickDriver({ ...base, hasHistory: true, assignmentDriver: "a" }),
      pickDriver({ ...base, planCandidates: [{ employeeId: "b", tourNumber: "T" }] }),
      pickDriver({ ...base, currentDriver: "c" }),
    ].map((r) => r.source);
    expect(sources).not.toContain("manual");
  });
});
```

- [ ] **Шаг 2: Убедиться, что тесты падают**

```bash
npx vitest run src/lib/incidents/suggest.test.ts
```
**Ожидаемо:** «Cannot find module ./suggest».

- [ ] **Шаг 3: Реализовать чистое правило**

`src/lib/incidents/suggest.ts`:
```ts
// src/lib/incidents/suggest.ts — кто был за рулём в момент (спек § 3.2).
//
// Одно правило на продукт: штраф сегодня, ДТП завтра. Чистое, без I/O — входы
// собирает lookup-server.ts, а сама развилка живёт здесь и покрыта тестами.
//
// ПЛАН ПЕРЕБИВАЕТ ЗАКРЕПЛЕНИЕ НЕ ВСЕГДА (находка B1). Доска сама решает, на какой
// машине ехала замена: сначала её собственный бус, и только если своего нет — бус
// того, кого заменяют (board.ts:294-295). Значит «на туре был Ион» не означает «Ион
// ехал на этой машине». Поэтому `planCandidates` сюда приходят УЖЕ отфильтрованными
// по номеру нашей машины: если у замены свой бус, её клетка несёт её номер, и в
// список она не попадает. Вытесненный Stammfahrer в этот день не ездил вовсе — об
// этом говорим отдельной строкой, а не молча называем его.
//
// `current` — ОТДЕЛЬНЫЙ ИСХОД (находка B2). После импорта история закреплений
// начинается днём импорта: для штрафа за прошлый месяц отрезков нет, и подстановка
// нынешнего водителя была бы подменой прошлого настоящим. Экран говорит прямо, а
// подтверждение сохраняет source = "current" — в статистике такие строки отличимы.
import type { FineDriverSource } from "@/types/database";

export interface DriverCandidate {
  employeeId: string;
  reason: "plan" | "assignment" | "current";
  /** Номер тура — только у кандидата плана. */
  tourNumber: string | null;
}

export interface DriverSuggestion {
  employeeId: string | null;
  /** `manual` здесь не рождается никогда: это исход правки человеком. */
  source: Exclude<FineDriverSource, "manual"> | null;
  candidates: DriverCandidate[];
  /** С какого дня вообще ведётся журнал закреплений фирмы; null — не ведётся. */
  historySince: string | null;
  /** На чём построен вывод — ключ i18n и его параметры, а не готовая строка. */
  explainKey: string | null;
  explainParams: Record<string, string | number>;
  /** Оговорка рядом с выводом (вытесненный Stammfahrer). */
  warningKey: string | null;
}

export interface SuggestInput {
  /** Люди, ехавшие в этот день на турах, чью клетку доска отдала НАШЕЙ машине. */
  planCandidates: { employeeId: string; tourNumber: string }[];
  /** Кого называет журнал закреплений на этот момент; null — не называет. */
  assignmentDriver: string | null;
  /** Есть ли у машины хоть один отрезок в журнале. */
  hasHistory: boolean;
  /** Нынешний закреплённый водитель машины. */
  currentDriver: string | null;
  historySince: string | null;
  /** День нарушения в поясе фирмы (YYYY-MM-DD). */
  day: string;
  /** Закреплённого вытеснила замена со своей машиной — он в этот день не ездил. */
  stammDisplaced: boolean;
}

const empty = (historySince: string | null): DriverSuggestion => ({
  employeeId: null, source: null, candidates: [], historySince,
  explainKey: null, explainParams: {}, warningKey: null,
});

export function pickDriver(input: SuggestInput): DriverSuggestion {
  const out = empty(input.historySince);

  // 1. План. Ровно один — подставляем; несколько — показываем список и не выбираем:
  //    угадывание здесь дороже пустого поля (две замены на день, два тура у одного).
  if (input.planCandidates.length > 0) {
    out.candidates = input.planCandidates.map((c) => ({ employeeId: c.employeeId, reason: "plan", tourNumber: c.tourNumber }));
    if (input.planCandidates.length === 1) {
      const only = input.planCandidates[0];
      out.employeeId = only.employeeId;
      out.source = "plan";
      // «по плану на 12.06; ответственный тура — по состоянию на сегодня»:
      // tours.assigned_employee_id сегодняшний, доска применяет его и к прошлым дням.
      out.explainKey = "incSrcPlanExplain";
      out.explainParams = { date: input.day, tour: only.tourNumber };
    }
    return out;
  }

  // 2. Закрепление.
  if (input.assignmentDriver) {
    out.employeeId = input.assignmentDriver;
    out.source = "assignment";
    out.candidates = [{ employeeId: input.assignmentDriver, reason: "assignment", tourNumber: null }];
    out.explainKey = "incSrcAssignmentExplain";
    out.explainParams = { date: input.day };
    if (input.stammDisplaced) out.warningKey = "incSrcStammDisplaced";
    return out;
  }

  // 3. Нынешний водитель. Подставляем ТОЛЬКО когда журнала нет вовсе: журнал есть,
  //    но на тот момент молчит — значит машина тогда стояла или водитель неизвестен,
  //    и называть сегодняшнего человека значило бы переписать прошлое.
  if (input.currentDriver) {
    out.candidates = [{ employeeId: input.currentDriver, reason: "current", tourNumber: null }];
    if (!input.hasHistory) {
      out.employeeId = input.currentDriver;
      out.source = "current";
      out.explainKey = "incSrcCurrentExplain";
      out.explainParams = { since: input.historySince ?? "" };
    }
    return out;
  }

  return out;
}
```

- [ ] **Шаг 4: Серверная обвязка**

`src/lib/incidents/lookup-server.ts` — гард, затем узкий служебный клиент (образец `src/lib/personnel/release-server.ts`):
```ts
// src/lib/incidents/lookup-server.ts — как роль «ДТП и штрафы» читает машины и людей.
//
// Серверная (I/O), но НЕ "use server": вызывается из экшенов и страниц, у которых
// гард уже есть; свой гард здесь — последний рубеж, а не дубль (см. release-server).
//
// ПОЧЕМУ СЛУЖЕБНЫЙ КЛИЕНТ. Политики чтения перечисляют модули поимённо и `incidents`
// среди них нет: vehicles select (116:862 + 115/123/135/140), employees select
// (116:210, 215), assignments select (150:631 — fleet/scheduling), план туров —
// scheduling. Человек с одним правом `incidents` увидел бы пустой выбор машины и
// пустую подсказку водителя — БЕЗ ЕДИНОЙ ОШИБКИ на экране (находка A1).
//
// Политики чужих таблиц не расширяем: построчное право на сотрудников открыло бы их
// реквизиты целиком (решение владельца 20.09). Вместо этого — узкая функция, которая
// отдаёт РОВНО то, что нужно экрану, и ничего больше:
//   • машины: id, plate_number, fleet_number, is_archived;
//   • люди: id, full_name, archived_at — БЕЗ РЕКВИЗИТОВ: IBAN, налоговый номер,
//     страховая и документы в этот путь не попадают по построению;
//   • закрепления и дни плана — только ради подсказки водителя.
// Каждый запрос несёт organization_id сессии; произвольного патча здесь нет вовсе —
// функция только читает.
import { createAdminClient } from "@/lib/supabase/admin";
import type { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { ActionError } from "@/lib/actions/action-error";
import { hasModuleAccess, hasOrgContext } from "@/lib/auth/session";
import { driverOfVehicleOnDay, type AssignmentSpan } from "@/lib/fleet/driver-at";
import { loadPeriod } from "@/lib/tourenplanung/load";
import { buildBoard } from "@/lib/tourenplanung/board";
import { todayIn } from "@/lib/i18n/datetime";
import { pickDriver, type DriverSuggestion } from "./suggest";
import type { SessionContext } from "@/types/database";

export interface IncidentVehicle {
  id: string;
  plate_number: string;
  fleet_number: string;
  is_archived: boolean;
}

export interface IncidentPerson {
  id: string;
  full_name: string;
  archived_at: string | null;
}

export interface IncidentsLookup {
  vehicles: IncidentVehicle[];
  people: IncidentPerson[];
}

type Db = Awaited<ReturnType<typeof createClient>>;

function guard(session: SessionContext | null, level: "view" | "edit") {
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  // Уровень проверяет вызывающий экшен (canEditModule): здесь — только «модуль есть».
  if (!hasModuleAccess(session, "incidents")) throw new ActionError("Forbidden");
  void level;
  return session;
}

/** Машины и люди для выбора на экранах раздела. Архивных отдаём тоже: штраф
 *  прошлого месяца называет машину, которую вчера убрали в архив (спек § 7). */
export async function incidentsLookup(session: SessionContext | null): Promise<IncidentsLookup> {
  const s = guard(session, "view");
  const orgId = s.organization.id;
  const db = createAdminClient();

  const [vehicles, people] = await Promise.all([
    readAll<IncidentVehicle>((a, b) =>
      db.from("vehicles").select("id, plate_number, fleet_number, is_archived")
        .eq("organization_id", orgId).order("plate_number").order("id").range(a, b),
    ),
    readAll<IncidentPerson>((a, b) =>
      db.from("employees").select("id, full_name, archived_at")
        .eq("organization_id", orgId).order("full_name").order("id").range(a, b),
    ),
  ]);
  if (vehicles.error) throw new ActionError("lookupFailed");
  if (people.error) throw new ActionError("lookupFailed");
  return { vehicles: vehicles.data, people: people.data };
}

/**
 * Кто был за рулём этой машины в этот момент. Развилку считает чистый pickDriver,
 * здесь — только сбор входов.
 *
 * Доску строим сами (loadPeriod + buildBoard), а не зовём loadTourDays: нам нужен не
 * «кто вёл тур», а «кто вёл ЭТУ машину», и решение о машине уже принято внутри доски
 * (board.ts:294-295 — свой бус водителя дня, иначе бус Stammfahrer, иначе машина
 * тура). Пересчитывать это правило здесь значило бы завести второй ответ на один
 * вопрос — ровно то, от чего уходили, вынося driverOfVehicleOnDay в общий модуль.
 */
export async function suggestDriverAt(
  session: SessionContext | null,
  vehicleId: string,
  occurredAt: string,
): Promise<DriverSuggestion> {
  const s = guard(session, "view");
  const orgId = s.organization.id;
  const tz = s.organization.timezone;
  const db = createAdminClient();
  const day = todayIn(tz, new Date(occurredAt));
  const today = todayIn(tz);

  const [vehicleRes, spansRes, sinceRes] = await Promise.all([
    db.from("vehicles").select("id, fleet_number, assigned_employee_id")
      .eq("id", vehicleId).eq("organization_id", orgId).maybeSingle(),
    readAll<{ employee_id: string; assigned_at: string; released_at: string | null; start_known: boolean }>((a, b) =>
      db.from("vehicle_assignments").select("employee_id, assigned_at, released_at, start_known")
        .eq("organization_id", orgId).eq("vehicle_id", vehicleId).order("assigned_at").order("id").range(a, b),
    ),
    // Первый день журнала ФИРМЫ: экран объясняет «история ведётся с 03.09», и это
    // свойство компании, а не одной машины.
    db.from("vehicle_assignments").select("assigned_at")
      .eq("organization_id", orgId).eq("start_known", true)
      .order("assigned_at", { ascending: true }).limit(1).maybeSingle(),
  ]);
  if (!vehicleRes.data) throw new ActionError("vehicle_not_found");

  const spans: AssignmentSpan[] = spansRes.data.map((r) => ({
    employeeId: r.employee_id,
    assignedAt: r.assigned_at,
    releasedAt: r.released_at,
    startKnown: r.start_known,
  }));
  const currentDriver = (vehicleRes.data.assigned_employee_id as string | null) ?? null;
  // Момент, а не сутки: передаём occurredAt обоими границами (спек § 3.2, п. 1).
  // fallback = null намеренно: «нынешний водитель» — отдельный исход, и решать его
  // должен pickDriver, а не подмена внутри driverOfVehicleOnDay.
  const assignmentDriver = spans.length ? driverOfVehicleOnDay(spans, occurredAt, occurredAt, null) : null;

  const { input } = await loadPeriod(db as unknown as Db, orgId, [day], today, { includeArchived: day <= today });
  const board = buildBoard(input);
  const fleetNumber = vehicleRes.data.fleet_number as string;
  const planCandidates: { employeeId: string; tourNumber: string }[] = [];
  let stammDisplaced = false;
  for (const row of board.tours) {
    const cell = row.cells.find((c) => c.date === day);
    if (!cell) continue;
    if (cell.fleet_number === fleetNumber) {
      for (const p of cell.people) {
        if (p.absent || p.gone || p.displaced) continue;
        if (assignmentDriver && p.employee_id === assignmentDriver) continue; // это и есть закрепление
        planCandidates.push({ employeeId: p.employee_id, tourNumber: row.tour.tour_number });
      }
    }
    // Закреплённого вытеснила замена со своей машиной: клетка ушла к её номеру,
    // а наш человек в этот день не ездил. Молчать об этом нельзя.
    if (assignmentDriver && cell.people.some((p) => p.employee_id === assignmentDriver && p.displaced)) {
      stammDisplaced = true;
    }
  }

  return pickDriver({
    planCandidates,
    assignmentDriver,
    hasHistory: spans.length > 0,
    currentDriver,
    historySince: (sinceRes.data?.assigned_at as string | undefined)?.slice(0, 10) ?? null,
    day,
    stammDisplaced,
  });
}
```

- [ ] **Шаг 5: Тесты и коммит**

```bash
npx vitest run src/lib/incidents/suggest.test.ts && npm run lint && npm run test:run
```
**Ожидаемо:** все тесты `suggest.test.ts` зелёные; `unbounded-select.test` не находит новых выборок без границы (в `lookup-server.ts` каждая — через `readAll` или `.maybeSingle()`/`.limit()`).

Коммит: `feat(incidents): узкое чтение машин и людей и подсказка водителя`.

---

### Task 5: Server actions

**Files:**
- Create: `src/lib/actions/fines.ts`
- Modify: `src/lib/activity/event-labels.ts`, `src/lib/i18n/action-errors.ts`

**Interfaces:**
- Consumes: Task 1 (таблицы), Task 3 (`fineStatus`), Task 4 (`incidentsLookup`, `suggestDriverAt`), `parseAmount` (`src/lib/insurance/amount.ts:18`), `STORAGE_BUCKETS` (`src/lib/storage/paths.ts:1`), `recordAuditEvent` (`src/lib/audit/log.ts:5`), `trackAction` (`src/lib/activity/track-server.ts:143`).
- Produces: `createFine`, `updateFine`, `setFineDriver`, `setFineStatusDate`, `setFineCharge`, `voidFine`, `deleteFine`, `addFineFile`, `deleteFineFile`, `suggestFineDriver`, `requireIncidentsRead`, `requireIncidentsEdit`.

- [ ] **Шаг 1: Гард и базовая валидация**

```ts
// src/lib/actions/fines.ts — штрафы (Bußgeld).
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  canEditModule, getSessionContext, hasModuleAccess, hasOrgContext, isAdmin,
} from "@/lib/auth/session";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { parseAmount } from "@/lib/insurance/amount";
import { recordAuditEvent } from "@/lib/audit/log";
import { trackAction } from "@/lib/activity/track-server";
import { todayIn } from "@/lib/i18n/datetime";
import { suggestDriverAt } from "@/lib/incidents/lookup-server";
import type { DriverSuggestion } from "@/lib/incidents/suggest";
import type { FineDriverSource, FineKind, FineStatusDateField } from "@/types/database";

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const MAX_NOTE = 2000;
const MAX_TEXT = 200;
const KINDS: FineKind[] = ["speed", "parking", "phone", "distance", "red_light", "other"];
const STATUS_FIELDS: FineStatusDateField[] = ["forwarded_on", "paid_on", "appealed_on"];

async function requireIncidentsEdit() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "incidents")) throw new ActionError("Forbidden");
  return session;
}

/** Чтение открыто и на «просмотр»: подсказка водителя нужна и тому, кто не правит. */
export async function requireIncidentsRead() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!hasModuleAccess(session, "incidents")) throw new ActionError("Forbidden");
  return session;
}

/**
 * Машина своя? Спрашиваем СЛУЖЕБНЫМ клиентом: политика `vehicles select` права
 * `incidents` не знает, и обычным клиентом проверка вернула бы «машины нет» для
 * любой машины — форма отказывала бы всегда и без объяснения (находка A1).
 */
async function assertOwnVehicle(orgId: string, vehicleId: string) {
  const { data } = await createAdminClient()
    .from("vehicles").select("id").eq("id", vehicleId).eq("organization_id", orgId).maybeSingle();
  if (!data) throw new ActionError("vehicle_not_found");
}

async function assertOwnEmployee(orgId: string, employeeId: string) {
  const { data } = await createAdminClient()
    .from("employees").select("id").eq("id", employeeId).eq("organization_id", orgId).maybeSingle();
  if (!data) throw new ActionError("employee_not_found");
}
```

- [ ] **Шаг 2: Создание и правка**

```ts
function fineFields(form: FormData, orgId: string) {
  const text = (name: string) => String(form.get(name) ?? "").trim();
  const kind = text("kind") as FineKind;
  if (!KINDS.includes(kind)) throw new ActionError("invalid_kind");
  const vehicleId = text("vehicle_id");
  if (!vehicleId) throw new ActionError("vehicle_required");
  const occurredAt = text("occurred_at");
  if (!occurredAt || Number.isNaN(Date.parse(occurredAt))) throw new ActionError("invalid_date");

  return {
    organization_id: orgId,
    vehicle_id: vehicleId,
    occurred_at: new Date(occurredAt).toISOString(),
    kind,
    amount: parseAmount(text("amount")),
    authority: text("authority").slice(0, MAX_TEXT),
    case_number: text("case_number").slice(0, MAX_TEXT),
    received_on: text("received_on") || null,
    // Срок из письма. Пусто — норма: у Halterhaftung ответа не бывает (спек § 3.3).
    hearing_due_on: text("hearing_due_on") || null,
    payment_due_on: text("payment_due_on") || null,
    note: text("note").slice(0, MAX_NOTE),
  };
}

export async function createFine(form: FormData): Promise<string> {
  const session = await requireIncidentsEdit();
  const orgId = session.organization!.id;
  const values = fineFields(form, orgId);
  await assertOwnVehicle(orgId, values.vehicle_id);

  const driverId = String(form.get("driver_id") ?? "").trim() || null;
  const unresolved = String(form.get("driver_unresolved") ?? "") === "1";
  if (driverId && unresolved) throw new ActionError("driver_conflict");
  if (driverId) await assertOwnEmployee(orgId, driverId);
  const source = driverId ? driverSourceOf(form) : null;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fines")
    .insert({ ...values, driver_id: driverId, driver_source: source, driver_unresolved: unresolved, created_by: session.userId })
    .select("id");
  if (error) throw new Error(error.message);
  const id = data?.[0]?.id as string | undefined;
  if (!id) throw new ActionError("notSaved");
  await trackAction(session, "createFine", "ok");
  revalidatePath("/incidents/fines");
  revalidatePath(`/fleet/${values.vehicle_id}`);
  return id;
}

/** Источник из формы: подсказка приносит его скрытым полем, человек — «manual». */
function driverSourceOf(form: FormData): FineDriverSource {
  const raw = String(form.get("driver_source") ?? "").trim();
  return raw === "plan" || raw === "assignment" || raw === "current" ? raw : "manual";
}

export async function updateFine(id: string, form: FormData) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization!.id;
  const values = fineFields(form, orgId);
  await assertOwnVehicle(orgId, values.vehicle_id);
  const supabase = await createClient();

  const { data: before } = await supabase
    .from("fines").select("vehicle_id, forwarded_on, voided_at, amount")
    .eq("id", id).eq("organization_id", orgId).maybeSingle();
  if (!before) throw new ActionError("fine_not_found");
  if (before.voided_at) throw new ActionError("fine_voided");
  // Не та машина правится, пока ответ органу не ушёл (спек § 7): после отправки
  // Anhörungsbogen смена машины рассинхронила бы переписку с записью.
  if (before.vehicle_id !== values.vehicle_id && before.forwarded_on) {
    throw new ActionError("vehicle_locked");
  }

  const { data, error } = await supabase
    .from("fines").update(values).eq("id", id).eq("organization_id", orgId).select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("fine_not_found");

  // Сумма меняется законно (35 € превращаются в 60 € с пошлинами) — прежнюю
  // кладём в журнал. Имён и сумм ПО ЛЮДЯМ в payload нет: audit_log читает любой
  // член фирмы (116:141). Сумма самого штрафа — свойство постановления, не человека.
  if (Number(before.amount ?? 0) !== Number(values.amount ?? 0)) {
    await recordAuditEvent({
      organizationId: orgId, actorId: session.userId, entityType: "fine", entityId: id,
      action: "fine_amount_changed", payload: { amount_before: before.amount },
    });
  }
  await trackAction(session, "updateFine", "ok");
  revalidateFine(id, values.vehicle_id);
}

function revalidateFine(id: string, vehicleId?: string | null) {
  revalidatePath("/incidents/fines");
  revalidatePath(`/incidents/fines/${id}`);
  revalidatePath("/incidents/fines/by-driver");
  if (vehicleId) revalidatePath(`/fleet/${vehicleId}`);
}
```

- [ ] **Шаг 3: Водитель, даты исхода, удержание, пометка «ошибочный»**

```ts
/** Подсказка для формы: отдельный экшен, чтобы экран не ходил за ней целиком. */
export async function suggestFineDriver(vehicleId: string, occurredAt: string): Promise<DriverSuggestion> {
  const session = await requireIncidentsRead();
  return suggestDriverAt(session, vehicleId, occurredAt);
}

export async function setFineDriver(id: string, employeeId: string | null, unresolved: boolean, source: FineDriverSource = "manual") {
  const session = await requireIncidentsEdit();
  const orgId = session.organization!.id;
  if (employeeId && unresolved) throw new ActionError("driver_conflict");
  if (employeeId) await assertOwnEmployee(orgId, employeeId);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fines")
    .update({ driver_id: employeeId, driver_source: employeeId ? source : null, driver_unresolved: unresolved })
    .eq("id", id).eq("organization_id", orgId).is("voided_at", null).select("id, vehicle_id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("fine_not_found");
  await trackAction(session, "setFineDriver", "ok");
  revalidateFine(id, data[0].vehicle_id as string);
  revalidatePath("/employees");
}

/**
 * Дата исхода кнопкой; `null` — очистка (кнопка отменяется).
 *
 * Проверки (находка B3): не в будущем и не раньше момента нарушения — второе ловит
 * опечатку года, из-за которой штраф уезжает на десять лет назад и выпадает из всех
 * периодов. Очистка пишет прежнее значение в журнал: «даты не было никогда» —
 * худший вид потери, её нечем опровергнуть.
 *
 * `appealed_on` вместе с `paid_on` НЕ блокируем: обжаловали, проиграли, заплатили —
 * законный путь.
 */
export async function setFineStatusDate(id: string, field: FineStatusDateField, value: string | null) {
  const session = await requireIncidentsEdit();
  if (!STATUS_FIELDS.includes(field)) throw new ActionError("invalid_field");
  const orgId = session.organization!.id;
  const supabase = await createClient();

  const { data: before } = await supabase
    .from("fines").select(`id, vehicle_id, occurred_at, voided_at, ${field}`)
    .eq("id", id).eq("organization_id", orgId).maybeSingle();
  if (!before) throw new ActionError("fine_not_found");
  if (before.voided_at) throw new ActionError("fine_voided");

  if (value) {
    const today = todayIn(session.organization!.timezone);
    if (value > today) throw new ActionError("date_in_future");
    const occurredDay = todayIn(session.organization!.timezone, new Date(before.occurred_at as string));
    if (value < occurredDay) throw new ActionError("date_before_offence");
  }

  const { data, error } = await supabase
    .from("fines").update({ [field]: value }).eq("id", id).eq("organization_id", orgId).select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("fine_not_found");

  if (value === null) {
    await recordAuditEvent({
      organizationId: orgId, actorId: session.userId, entityType: "fine", entityId: id,
      action: "fine_status_cleared",
      payload: { field, previous: (before as Record<string, unknown>)[field] ?? null },
    });
  }
  await trackAction(session, "setFineStatusDate", "ok");
  revalidateFine(id, before.vehicle_id as string);
}

export async function setFineCharge(id: string, form: FormData) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization!.id;
  const charged = String(form.get("charged_to_driver") ?? "") === "1";
  const amount = charged ? parseAmount(String(form.get("charged_amount") ?? "")) : null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fines").update({ charged_to_driver: charged, charged_amount: amount })
    .eq("id", id).eq("organization_id", orgId).is("voided_at", null).select("id, vehicle_id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("fine_not_found");
  await trackAction(session, "setFineCharge", "ok");
  revalidateFine(id, data[0].vehicle_id as string);
}

/** Ошибочный штраф помечается, а не живёт вечно и не стирается (находка A6). */
export async function voidFine(id: string, reason: string) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization!.id;
  const text = reason.trim().slice(0, MAX_NOTE);
  if (!text) throw new ActionError("reason_required");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fines")
    .update({ voided_at: new Date().toISOString(), voided_by: session.userId, void_reason: text })
    .eq("id", id).eq("organization_id", orgId).is("voided_at", null).select("id, vehicle_id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("fine_not_found");
  await recordAuditEvent({
    organizationId: orgId, actorId: session.userId, entityType: "fine", entityId: id,
    action: "fine_voided", payload: {},   // причина лежит в строке, журнал читают все
  });
  await trackAction(session, "voidFine", "ok");
  revalidateFine(id, data[0].vehicle_id as string);
}

/** Удаление — только у записи без файлов и без единой даты исхода (страж в 162). */
export async function deleteFine(id: string) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization!.id;
  const supabase = await createClient();
  const { data: row } = await supabase
    .from("fines").select("vehicle_id").eq("id", id).eq("organization_id", orgId).maybeSingle();
  if (!row) throw new ActionError("fine_not_found");
  const { data, error } = await supabase
    .from("fines").delete().eq("id", id).eq("organization_id", orgId).select("id");
  if (error) {
    // Страж БД говорит кодом — доносим его как есть, а не «ошибка».
    if (error.message.includes("fine_has_outcome")) throw new ActionError("fine_has_outcome");
    if (error.message.includes("fine_has_files")) throw new ActionError("fine_has_files");
    throw new Error(error.message);
  }
  if (!data?.length) throw new ActionError("fine_not_found");
  await trackAction(session, "deleteFine", "ok");
  revalidateFine(id, row.vehicle_id as string);
}
```

- [ ] **Шаг 4: Файлы**

```ts
/** Скан постановления, Anhörungsbogen, ответ органа — несколько на штраф. */
export async function addFineFile(fineId: string, form: FormData) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization!.id;
  const supabase = await createClient();

  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) throw new ActionError("no_file");
  if (file.size > MAX_FILE_BYTES) throw new ActionError("file_too_large");

  const { data: own } = await supabase
    .from("fines").select("id").eq("id", fineId).eq("organization_id", orgId).maybeSingle();
  if (!own) throw new ActionError("fine_not_found");

  // Путь строит сервер из organization_id сессии, никогда из формы. Второй сегмент
  // `incidents` — по нему политика бакета и отличает эти файлы от общего documents.
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_") || "bescheid";
  const path = `${orgId}/incidents/fines/${fineId}/${Date.now()}-${safeName}`;
  const { error: upErr } = await supabase.storage
    .from(STORAGE_BUCKETS.documents)
    .upload(path, file, { contentType: file.type || undefined, upsert: false });
  if (upErr) throw new Error(upErr.message);

  const { error } = await supabase.from("fine_files").insert({
    organization_id: orgId, fine_id: fineId, file_path: path,
    title: String(form.get("title") ?? "").trim().slice(0, MAX_TEXT), created_by: session.userId,
  });
  if (error) throw new Error(error.message);
  await trackAction(session, "addFineFile", "ok");
  revalidatePath(`/incidents/fines/${fineId}`);
}

/**
 * Удаление файла — СЛУЖЕБНЫМ КЛЮЧОМ после гарда (спек § 3.4).
 *
 * В бакете удалять вправе только администратор организации (008). У человека с
 * incidents: edit, но без админства, удаление пользовательским клиентом дало бы ноль
 * строк БЕЗ ОШИБКИ: строка fine_files исчезла бы, а файл остался в приватном
 * хранилище навсегда — и без строки его уже никто не найдёт.
 */
export async function deleteFineFile(id: string, fineId: string) {
  const session = await requireIncidentsEdit();
  const orgId = session.organization!.id;
  const supabase = await createClient();
  const { data: row } = await supabase
    .from("fine_files").select("file_path").eq("id", id).eq("organization_id", orgId)
    .eq("fine_id", fineId).maybeSingle();
  if (!row) throw new ActionError("notFound");

  // Сначала файл, потом ссылка на него: откажет бакет — строка останется на месте и
  // человек увидит ошибку. В обратном порядке файл осиротел бы навсегда.
  if (row.file_path) {
    const { error: rmErr } = await createAdminClient().storage
      .from(STORAGE_BUCKETS.documents).remove([row.file_path]);
    if (rmErr) throw new Error(rmErr.message);
  }
  const { data, error } = await supabase
    .from("fine_files").delete().eq("id", id).eq("organization_id", orgId).select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("notFound");
  await trackAction(session, "deleteFineFile", "ok");
  revalidatePath(`/incidents/fines/${fineId}`);
}

// Экспорт для экранов: список машин и людей одной функцией.
export { incidentsLookup } from "@/lib/incidents/lookup-server";
```
(последняя строка — только если ESLint разрешает re-export из `"use server"`-модуля; если нет, экраны импортируют `incidentsLookup` напрямую из `lookup-server.ts`.)

- [ ] **Шаг 5: Подписи действий и коды ошибок**

`src/lib/activity/event-labels.ts:34-72` — сторож `event-labels.test.ts` **двусторонний**: подпись без вызова он тоже не пропустит, поэтому список ровно по числу `trackAction` выше:
```ts
  // Штрафы (162).
  createFine: "actCreateFine",
  updateFine: "actUpdateFine",
  setFineDriver: "actSetFineDriver",
  setFineStatusDate: "actSetFineStatusDate",
  setFineCharge: "actSetFineCharge",
  voidFine: "actVoidFine",
  deleteFine: "actDeleteFine",
  addFineFile: "actAddFineFile",
  deleteFineFile: "actDeleteFineFile",
```

`src/lib/i18n/action-errors.ts` — коды в карту сообщений: `vehicle_not_found`, `employee_not_found`, `vehicle_required`, `invalid_kind`, `invalid_date`, `driver_conflict`, `fine_not_found`, `fine_voided`, `vehicle_locked`, `date_in_future`, `date_before_offence`, `reason_required`, `fine_has_outcome`, `fine_has_files`, `lookupFailed`, `invalid_field`.

- [ ] **Шаг 6: Тест на гард**

`src/lib/actions/fines.guard.test.ts` — по образцу существующих тестов гардов: `getSessionContext` мокается сессией без `incidents`, каждый экшен кидает `ActionError("Forbidden")`; сессия с `incidents: "view"` — тоже `Forbidden` на запись, но `suggestFineDriver` проходит.

- [ ] **Шаг 7: Проверки и коммит**

```bash
npm run lint && npm run test:run
```
**Ожидаемо:** `event-labels.test`, `action-error.test`, `delete-result.test`, `utc-dates.test`, `keys-exist.test` зелёные.

Коммит: `feat(incidents): действия по штрафам — записи, даты исходов, файлы`.

---

### Task 6: Список `/incidents/fines`

**Files:**
- Create: `src/app/(app)/incidents/fines/page.tsx`
- Modify: `src/lib/assistant/app-guide.ts`, `qa/map.json`

**Interfaces:** Consumes Task 3 (`fineBucket`, `fineDeadlines`), Task 4 (`incidentsLookup`). Produces маршрут `/incidents/fines` с параметрами `state` и переиспользуемый `FleetSearchList`.

- [ ] **Шаг 1:** Гард страницы: `getSessionContext()` → `redirect("/login")`, затем `if (!isAdmin(session) && !hasModuleAccess(session, "incidents")) redirect(homePath(session));` — как `src/app/(app)/inspection/page.tsx:18-22`.

- [ ] **Шаг 2:** Данные одной волной `Promise.all`: `readAll` по `fines` (явные колонки: `id, vehicle_id, occurred_at, kind, amount, case_number, driver_id, driver_source, driver_unresolved, forwarded_on, paid_on, appealed_on, hearing_due_on, payment_due_on, voided_at`, `.eq("organization_id", orgId).order("occurred_at", { ascending: false }).order("id").range(a, b)`) и `incidentsLookup(session)` для карт «id → госномер» и «id → ФИО». `fines` в списке `GROWING`, поэтому `readAll` обязателен — без него сторож упадёт.

- [ ] **Шаг 3:** Чипы через `searchParams` по образцу `inspection/page.tsx:27-51`: `sp.state ∈ {needs_driver, awaiting_authority, to_pay, closed}`, повторное нажатие снимает фильтр (`hrefWith({ state: isActive ? null : c.key })`), счётчик каждого чипа — `rows.filter(r => fineBucket(r) === key).length`. Пятый чип «все» с общим числом. Адрес несёт состояние целиком — экраном делятся ссылкой.

- [ ] **Шаг 4:** Сверху два счётчика (спек § 4.2): «просрочено» — сколько штрафов имеют хоть один `fineDeadlines(...)` с `severity === "red"`; «Anhörungsbogen ≤ 3 дн.» — сколько имеют живой `kind === "hearing"` с `daysLeft >= 0`. Оба — `todayIn(session.organization.timezone)`.

- [ ] **Шаг 5:** Строка: дата нарушения (`formatDate(occurred_at, tz, locale)`), госномер, тип, сумма, водитель с пометкой источника (`incSrcPlan`/`incSrcAssignment`/`incSrcCurrent`/`incSrcManual`), статус (`fineStatus`), ближайший срок. `FleetSearchList` с `haystack` = `[госномер, парковый №, case_number, ФИО водителя, орган].join(" ").toLowerCase()` (спек: поиск по номеру машины, делу, водителю). Ошибочные штрафы — серым, в корзине «закрыты».

- [ ] **Шаг 6:** Пустое состояние словами, а не пустой рамкой: `empty={stateFilter ? t(locale, "fineNoneForFilter") : t(locale, "fineNone")}`, где `fineNone` объясняет, что делать («Пришло письмо — заведи штраф: номер машины и момент нарушения подставят водителя»), и рядом кнопка «＋ Новый штраф» только при `canEditModule(session, "incidents")`.

- [ ] **Шаг 7:** `npm run qa:map`; абзац в `src/lib/assistant/app-guide.ts` про `/incidents` и `/incidents/fines` в ЭТОМ же коммите. Глазами на прод-сборке в 390 px и 1280 px: чипы в один ряд не лезут на телефоне — сетка `grid-cols-3` в два ряда.

- [ ] **Шаг 8:** `npm run lint && npm run test:run`. Коммит: `feat(incidents): список штрафов с чипами и поиском`.

---

### Task 7: Новый штраф и карточка

**Files:**
- Create: `src/app/(app)/incidents/fines/new/page.tsx`, `src/app/(app)/incidents/fines/[id]/page.tsx`, `src/components/incidents/fine-form.tsx`, `src/components/incidents/driver-suggestion.tsx`, `src/components/incidents/status-date-buttons.tsx`, `src/components/incidents/fine-files.tsx`, `src/components/incidents/void-dialog.tsx`
- Modify: `src/lib/assistant/app-guide.ts`, `qa/map.json`

**Interfaces:** Consumes Task 5 (все экшены), Task 4 (`DriverSuggestion`). Produces маршруты `/incidents/fines/new` и `/incidents/fines/[id]`.

- [ ] **Шаг 1: Форма нового штрафа** (`fine-form.tsx`, `"use client"`). Порядок полей — как в спеке § 4.2: машина → момент нарушения → подсказка водителя → тип, сумма, орган, номер дела, дата получения (`localToday()` по умолчанию), Anhörungsbogen до, оплатить до, скан. Машины — из `incidentsLookup`, архивные отдельной группой внизу с пометкой.

- [ ] **Шаг 2: Подсказка водителя** (`driver-suggestion.tsx`). При заполненных «машина» и «момент» вызывает `suggestFineDriver(vehicleId, occurredAt)` и рисует по исходу:
  - `source = "plan"` → «Подставлен Ион (по плану на 12.06, тур T-14; ответственный тура — по состоянию на сегодня)», кнопки «Подтвердить» / «Выбрать другого».
  - `source = "assignment"` → «Подставлен Петру (по журналу закреплений на 12.06)». Есть `warningKey = "incSrcStammDisplaced"` → строка «в этот день его заменяли, и замена ехала на своей машине — проверь».
  - `source = "current"` → буквально текст спека: «История закреплений ведётся с 03.09. Сейчас на машине — Петру. Подставить его?» Подтверждение сохраняет `driver_source = "current"`.
  - `employeeId === null && candidates.length > 1` → «В этот день на турах были: Ион (T-14), Василе (T-15)» и выбор; выбор пишет `driver_source = "manual"`.
  - `employeeId === null && candidates.length === 0` → поле пустое и строка-пояснение «закрепления и плана на этот день нет — выбери водителя или отметь „не установлен“».
  - Отдельная кнопка «Водитель не установлен, платит фирма» → `driver_unresolved = true` (спек § 4.1).
  - Правка «момента» или «машины» перезапрашивает подсказку.

- [ ] **Шаг 3: Подсказка срока ответа.** Галочка «это Anhörungsbogen»; только при ней `hearing_due_on` предзаполняется `suggestHearingDue(received_on)`. Правка `received_on` пересчитывает подсказку, **пока срок не тронут руками** (флаг `touched` в состоянии формы). У парковочного штрафа галочки нет — и пустой срок там норма (спек § 3.3, находка A7).

- [ ] **Шаг 4: Карточка** (`[id]/page.tsx`). Данные волной: сам штраф, `fine_files` + `getSignedUrls(STORAGE_BUCKETS.documents, paths)` (`src/lib/storage/client.ts:23`), `incidentsLookup`, события `audit_log` по `entity_type = "fine"`, `entity_id = id` (с `.order().range()` — `audit_log` в `GROWING`). Блоки: шапка (госномер, дата, тип, статус), поля, водитель с пометкой источника и кнопкой правки, три кнопки дат, «взыскано с водителя», файлы, история.

- [ ] **Шаг 5: Кнопки дат** (`status-date-buttons.tsx`). Каждая ставит свою дату (`localToday()`), отменяется очисткой; отказ показывается словами через `errorCode(e)` (`date_in_future` → «Дата не может быть в будущем», `date_before_offence` → «Дата раньше момента нарушения — проверь год»). Вместе `appealed_on` и `paid_on` разрешены.

- [ ] **Шаг 6: «Ошибочный»** (`void-dialog.tsx`): причина обязательна, после пометки карточка серая, кнопки правки скрыты, строка «ошибочный: причина» сверху. Кнопка «Удалить» видна только когда файлов нет и все даты исхода пусты; отказ стража (`fine_has_outcome`, `fine_has_files`) объясняется словами: «Удалить нельзя — есть файлы. Пометь штраф ошибочным».

- [ ] **Шаг 7:** `npm run qa:map`; абзацы в `app-guide.ts` про оба экрана, включая ответы на «почему водитель подставился не тот» и «почему штраф не удаляется». Глазами на прод-сборке: три момента спека § 7 — машина без закрепления и без плана, расхождение закрепления и плана, просроченный Anhörungsbogen.

- [ ] **Шаг 8:** `npm run lint && npm run test:run`. Коммит: `feat(incidents): заведение штрафа с подсказкой водителя и карточка`.

---

### Task 8: Статистика по водителям

**Files:**
- Create: `src/app/(app)/incidents/fines/by-driver/page.tsx`
- Modify: `src/lib/assistant/app-guide.ts`, `qa/map.json`

**Interfaces:** Consumes Task 3 (`fineStatsByDriver`), Task 4 (`incidentsLookup`). Produces маршрут `/incidents/fines/by-driver` с параметрами `period`, `from`, `to`.

- [ ] **Шаг 1:** Период через `searchParams`: `period ∈ {year, months12, custom}`, по умолчанию `months12`. Границы считаются от `todayIn(session.organization.timezone)`, `custom` берёт `from`/`to` из адреса.

- [ ] **Шаг 2:** Данные: `readAll` по `fines` за период (фильтр по `occurred_at` ставим шире на сутки в обе стороны, а точную отсечку делает `fineStatsByDriver` в поясе фирмы — граница 23:50 по Берлину иначе потерялась бы) + `incidentsLookup` для имён.

- [ ] **Шаг 3:** Таблица: водитель, штрафов, сумма, из них взыскано, по типам. Строка `driverId === null` — «Водитель не установлен», внизу отдельно. Архивные водители — отдельной группой внизу с пометкой (спек § 7). Колонка-пометка «из них подставлено нынешним водителем: N» при `currentSourceCount > 0`: достоверность такой строки ниже, и прятать это нельзя.

- [ ] **Шаг 4:** Пусто — строка словами: «За этот период штрафов нет» + ссылка сменить период, а не пустая таблица.

- [ ] **Шаг 5:** `npm run qa:map`; абзац в `app-guide.ts`. Коммит: `feat(incidents): штрафы по водителям за период`.

---

### Task 9: Счётчики в карточке машины и сотрудника

**Files:**
- Modify: `src/app/(app)/fleet/[id]/page.tsx`, `src/app/(app)/employees/[id]/page.tsx`

**Interfaces:** Consumes Task 3 (`fineBucket`). Produces строки-ссылки в обеих карточках.

**Правило (находка A2, спек § 6):** права построчные, у того, кто не видит строк, счётчик посчитает ноль — и «0 штрафов» у водителя с тремя штрафами прочтут как факт. Владелец уже наступал на это («0 из 160 л» у карты). Поэтому строка рисуется **только при наличии права**, а не с нулём.

- [ ] **Шаг 1: Карточка машины.** По образцу блока страховок (`fleet/[id]/page.tsx:130-137` и `578-586`):
```tsx
  // Штрафы машины видит только право «ДТП и штрафы»: без него строки не читаются
  // (RLS), и счётчик показал бы ноль там, где штрафов три. Поэтому не строка с
  // нулём, а отсутствие строки (спек § 6, находка A2).
  const canSeeIncidents = isAdmin(session) || hasModuleAccess(session, "incidents");
  const { data: fineRows } = canSeeIncidents
    ? await supabase
        .from("fines")
        .select("id, voided_at, paid_on, appealed_on, forwarded_on, driver_id, driver_unresolved")
        .eq("organization_id", orgId)
        .eq("vehicle_id", id)
        .order("occurred_at", { ascending: false })
        .range(0, 499)
    : { data: null };
```
(запрос — в ту же волну `Promise.all`, что и остальные, строки 112–123, а не ступенью.) Открытыми считаем `fineBucket(r) !== "closed"`. Блок: «Штрафы: N открытых» → ссылка `/incidents/fines?vehicle=<id>` (список принимает параметр `vehicle` и сужает выборку; добавить его в Task 6 при исполнении).

- [ ] **Шаг 2: Карточка сотрудника.** Тот же приём, окно — 12 месяцев: `.gte("occurred_at", <сегодня минус 12 мес. в поясе фирмы>)`, `.eq("driver_id", id)`. Строка «Штрафы за 12 мес.: N · сумма» → `/incidents/fines?driver=<id>`. Без права `incidents` строки нет вовсе — даже у кадровика с полным `hr`.

- [ ] **Шаг 3:** Отказ удаления машины со штрафом объяснить словами: в экшене архива/удаления машины поймать ошибку внешнего ключа `fines_vehicle_id_fkey` и кинуть `ActionError("vehicle_has_fines")` с текстом «У машины есть штрафы — удалить её нельзя, убери в архив» (спек § 4.1: «экран объясняет причину»).

- [ ] **Шаг 4:** Глазами на прод-сборке под тремя аккаунтами: `fleet` без `incidents` (строки нет), `hr` без `incidents` (строки нет), `incidents: view` (строка есть, ссылка работает, правки нет).

- [ ] **Шаг 5:** `npm run lint && npm run test:run`. Коммит: `feat(incidents): счётчики штрафов в карточках машины и сотрудника`.

---

### Task 10: Напоминания и маршрутизация

**Files:**
- Create: `src/lib/reminders/fines-block.ts`, `src/lib/reminders/fines-block.test.ts`
- Modify: `src/lib/reminders/query.ts`, `src/app/(app)/reminders/page.tsx`

**Interfaces:** Consumes Task 3 (`fineDeadlines`). Produces `fineReminders(input)`, категорию `ReminderCategory` `"incident"`, запись `REMINDER_RESPONSIBILITY.incident = "incidents"`.

- [ ] **Шаг 1: Падающий тест** `src/lib/reminders/fines-block.test.ts`:
```ts
import { describe, expect, it } from "vitest";
import { fineReminders } from "./fines-block";

const fine = (p: Partial<Parameters<typeof fineReminders>[0]["fines"][number]>) => ({
  id: "f1", plate: "B-DT 2002", hearing_due_on: null, payment_due_on: null,
  forwarded_on: null, paid_on: null, appealed_on: null, voided_at: null, ...p,
});

describe("напоминания о штрафах", () => {
  it("нет штрафов — нет строк", () => {
    expect(fineReminders({ fines: [], today: "2026-09-20" })).toEqual([]);
  });
  it("Anhörungsbogen через два дня — жёлтая строка с daysUntil", () => {
    const [r] = fineReminders({ fines: [fine({ hearing_due_on: "2026-09-22" })], today: "2026-09-20" });
    expect(r).toMatchObject({ key: "fine-hearing-f1", category: "incident", severity: "yellow", daysUntil: 2, href: "/incidents/fines/f1", actionRequired: true });
  });
  it("просроченный Anhörungsbogen — красная строка, и она не исчезает", () => {
    const [r] = fineReminders({ fines: [fine({ hearing_due_on: "2026-07-01" })], today: "2026-09-20" });
    expect(r.severity).toBe("red");
  });
  it("оплаченный парковочный штраф молчит — иначе человек ставит ложную «передачу в орган»", () => {
    expect(fineReminders({ fines: [fine({ hearing_due_on: "2026-07-01", paid_on: "2026-07-05" })], today: "2026-09-20" })).toEqual([]);
  });
  it("ошибочный штраф из напоминаний исключён", () => {
    expect(fineReminders({ fines: [fine({ hearing_due_on: "2026-07-01", voided_at: "2026-07-02T00:00:00Z" })], today: "2026-09-20" })).toEqual([]);
  });
  it("оба срока живы — две строки с разными ключами", () => {
    const rows = fineReminders({ fines: [fine({ hearing_due_on: "2026-09-21", payment_due_on: "2026-09-22" })], today: "2026-09-20" });
    expect(rows.map((r) => r.key)).toEqual(["fine-hearing-f1", "fine-payment-f1"]);
  });
});
```

- [ ] **Шаг 2: Реализовать блок** `src/lib/reminders/fines-block.ts` — чистый, без базы, по образцу `briefing-block.ts:37`. Каждый срок — один элемент с `daysUntil` (спек § 3.3); заголовок — госномер (подпись по образцу `vehicleTitle`, `query.ts:84`), детали — ключ срока и дата фиксированной локалью `"de"`, как весь движок (`query.ts:150-156`: `getReminders(orgId)` не знает локали зрителя). Ошибочные и закрытые фильтрует `fineDeadlines`.

- [ ] **Шаг 3: Категория и маршрут.**
- `src/lib/reminders/query.ts:43-63` — `| "incident"` в `ReminderCategory` после `"insurance"`.
- `src/lib/reminders/query.ts:111-139` — в `REMINDER_RESPONSIBILITY`:
```ts
  // Штрафы открывает отдельное право `incidents`, и ответственный за них отдельный
  // (163). Без этой записи напоминание не адресуется НИКОМУ: у ответственного за
  // парк строк нет, и движок отбрасывает их молча.
  incident: "incidents",
```
- `src/app/(app)/reminders/page.tsx:12-48` — ветка в `switch` (без `default`, иначе новая категория осталась бы без имени):
```tsx
    case "incident":
      return t(l, "remCatIncident");
```

- [ ] **Шаг 4: Блок выборки в `getReminders`.** После блока полисов (`query.ts:458-490`):
```ts
  // 6b. Штрафы: срок ответа органу и срок оплаты (162). Запрос RLS-scoped —
  // у кого нет модуля «ДТП и штрафы», тот и строк не увидит.
  //
  // «Сегодня» здесь берём В ПОЯСЕ ФИРМЫ, а не UTC: срок Anhörungsbogen календарный,
  // и с полуночи до двух ночи по Берлину UTC-дата — это вчера. Остальной движок
  // живёт на `today` из строки 261 — трогать его в этой задаче не будем.
  const { data: orgTz } = await supabase
    .from("organizations").select("timezone").eq("id", orgId).maybeSingle();
  const todayLocal = todayIn((orgTz as { timezone?: string | null } | null)?.timezone ?? null);
  const fineRows = await readAll<FineReminderRow>((a, b) =>
    supabase
      .from("fines")
      .select("id, vehicle_id, hearing_due_on, payment_due_on, forwarded_on, paid_on, appealed_on, voided_at")
      .eq("organization_id", orgId)
      .is("voided_at", null)
      .is("paid_on", null)
      .order("id")
      .range(a, b),
  );
  if (fineRows.error) console.error("[reminders] штрафы не прочитаны", fineRows.error.message);
  out.push(
    ...fineReminders({
      fines: fineRows.data.map((f) => ({ ...f, plate: fleetById.get(f.vehicle_id) ?? "" })),
      today: todayLocal,
    }),
  );
```
(`fleetById` уже собран выше в движке для блока полисов.)

- [ ] **Шаг 5: i18n** — `remCatIncident`, `fineHearingDue`, `finePaymentDue`:
```bash
npm run i18n:add -- remCatIncident "Bußgelder" "Штрафы" "Amenzi" "Fines" "Cezalar" "Mandaty"
npm run i18n:add -- fineHearingDue "Anhörungsbogen zurück bis" "Ответить органу до" "Răspuns la autoritate până la" "Reply to the authority by" "Makama yanıt tarihi" "Odpowiedź do urzędu do"
npm run i18n:add -- finePaymentDue "Bußgeld zahlen bis" "Оплатить штраф до" "Plata amenzii până la" "Pay the fine by" "Cezayı ödeme tarihi" "Zapłata mandatu do"
```

- [ ] **Шаг 6:** `npx vitest run src/lib/reminders && npm run lint && npm run test:run`.
**Ожидаемо:** все тесты зелёные. Глазами: назначить ответственного за область «ДТП и штрафы» человеку **без** права `incidents` — напоминание должно вернуться владельцу (`responsibleCanRead`, `query.ts:181`), а не пропасть.

Коммит: `feat(incidents): напоминания о сроках Anhörungsbogen и оплаты`.

---

### Task 11: Сид

**Files:**
- Modify: `scripts/seed-pilot.ts`

**Interfaces:** Consumes Task 1 (таблицы). Produces демо-данные и права `incidents` аккаунту `eval@`.

**Сначала завершить merge** (`UU scripts/seed-pilot.ts`, маркеры на строках 2454 и 2716) — иначе `tsx` не запустится.

- [ ] **Шаг 1: Права.** `scripts/seed-pilot.ts:40` — в `modules` аккаунта `eval@kepwise.local` добавить `incidents: "edit"` **и забытый** `insurance: "edit"` (спек § 8: «там же дописать забытый insurance»). Без прав обход `qa:routes` под `eval@` не увидит ни одного экрана раздела.

- [ ] **Шаг 2: Демо-штрафы.** Блок по образцу блока страховок (`seed-pilot.ts:725-822`): `count`-проверка, чтобы повторный сид не дублировал; шесть строк, разнородные объекты **вставлять раздельно или одинаковым набором ключей** — PostgREST в пакетной вставке подставляет NULL, а не умолчание схемы (AGENTS.md, грабля с `tax_id`). Покрытие состояний (спек § 9.1):
  1. **Нужен водитель, Anhörungsbogen через 2 дня** — `hearing_due_on = today + 2`, `driver_id = null`, `driver_source = null`. Даёт жёлтую строку в ленте и наполняет чип «нужен водитель».
  2. **Просроченный Anhörungsbogen** — `hearing_due_on = today - 9`, водителя нет. Красная строка, не исчезает.
  3. **Расхождение закрепления и плана** — момент нарушения в день, когда у закреплённого водителя стояла замена БЕЗ своей машины: `driver_id` = замена, `driver_source = "plan"`. Ради этого в сиде уже есть записи `tour_plan_entries` — выбрать день из них. Это единственная строка, которая проверяет находку B1 глазами.
  4. **Водитель не установлен, платит фирма** — `driver_unresolved = true`, `kind = "parking"`, `hearing_due_on = null` (Halterhaftung), `payment_due_on = today + 5`.
  5. **Оплачен с удержанием** — `paid_on`, `charged_to_driver = true`, `charged_amount`, `driver_source = "assignment"`.
  6. **Ошибочный** — `voided_at`, `voided_by` = владелец, `void_reason = "Kennzeichen gehört nicht zu uns"`; в счётчики, статистику и напоминания не входит.
  Плюс одна строка с `driver_source = "current"` (можно совместить с № 5 или добавить седьмую) — чтобы колонка «подставлено нынешним водителем» в статистике не была всегда нулём.

- [ ] **Шаг 3: Файл штрафа.** У строки № 1 — запись в `fine_files` с `file_path = <org>/incidents/fines/<id>/bescheid.pdf`; сам файл класть не обязательно (подписанная ссылка на отсутствующий объект даёт 404, и это видно), но лучше положить заглушку тем же служебным клиентом, что и остальные файлы сида. Эта строка заодно проверяет, что «Удалить» на карточке отключено.

- [ ] **Шаг 4: Голый `IMP01` остаётся голым** — штрафов ему не заводить: богатый сид прячет пустые состояния (AGENTS.md).

- [ ] **Шаг 5:**
```bash
npm run db:reset && docker restart supabase_kong_kepwise && npm run seed
```
**Ожидаемо:** в логе `Inserted 6 fines`; под `eval@` `/incidents/fines` показывает шесть строк, чипы дают 1/1/2/2 (сумма = 6), счётчик «просрочено» = 1, «Anhörungsbogen ≤ 3 дн.» = 1; `/reminders` под владельцем показывает две строки категории «Штрафы».

Коммит: `feat(incidents): демо-штрафы в сиде и права eval@`.

---

### Task 12: i18n, справочник, карта, «Что нового», журнал

**Files:**
- Modify: `src/lib/i18n/messages.ts` (через `i18n:add`), `src/lib/assistant/app-guide.ts`, `qa/map.json`, `CHANGELOG.md`, `src/lib/whats-new.ts`

- [ ] **Шаг 1: Добить i18n.** Пройти по коду задач 6–9 и добавить недостающие ключи одной пачкой. Минимальный список (значения — по глоссарию, немецкий якорь):
`fineNew`, `fineNone`, `fineNoneForFilter`, `fineKindSpeed`, `fineKindParking`, `fineKindPhone`, `fineKindDistance`, `fineKindRedLight`, `fineKindOther`, `fineStatusVoided`, `fineStatusPaid`, `fineStatusAppealed`, `fineStatusForwarded`, `fineStatusDriverKnown`, `fineStatusDriverUnresolved`, `fineStatusReceived`, `fineChipNeedsDriver`, `fineChipAwaiting`, `fineChipToPay`, `fineChipClosed`, `fineOverdue`, `fineHearingSoon`, `fineAuthority`, `fineCaseNumber`, `fineReceivedOn`, `fineAmount`, `fineOccurredAt`, `fineIsHearing`, `fineForwarded`, `finePaid`, `fineAppealed`, `fineCharged`, `fineChargedAmount`, `fineVoid`, `fineVoidReason`, `fineVoided`, `fineDelete`, `fineFiles`, `fineAddFile`, `fineDriverUnresolved`, `fineByDriver`, `fineByDriverPeriodYear`, `fineByDriverPeriod12`, `fineByDriverPeriodCustom`, `fineDriverArchived`, `fineOpenCount`, `fineEmployee12m`, `incSrcPlan`, `incSrcAssignment`, `incSrcCurrent`, `incSrcManual`, `incSrcPlanExplain`, `incSrcAssignmentExplain`, `incSrcCurrentExplain`, `incSrcStammDisplaced`, `incSrcNone`, `incCandidatesOnTours`, `incHistorySince`, `actCreateFine`, `actUpdateFine`, `actSetFineDriver`, `actSetFineStatusDate`, `actSetFineCharge`, `actVoidFine`, `actDeleteFine`, `actAddFineFile`, `actDeleteFineFile`.
Немецкие якоря: «Bußgeld», «Anhörungsbogen», «Bußgeldbescheid», «Halterhaftung», «Verwarnungsgeld» — не переводить ни в одну сторону (докинуть в `docs/i18n-glossary.md` раздел «Bußgeld»).

- [ ] **Шаг 2: Справочник ассистента.** Свести разрозненные абзацы задач 2, 6, 7, 8 в один блок `src/lib/assistant/app-guide.ts` рядом со страховками (строки 199–201) и дописать правила, которые машина проверить не может:
  - кто видит раздел (право «ДТП и штрафы»; без него строки нет и в карточке машины, и в карточке сотрудника — это не ноль, это отсутствие права);
  - как подставляется водитель (замена важнее закрепления, но только если у неё нет своей машины; «нынешний водитель» — отдельный исход, когда истории на тот момент нет);
  - что срок Anhörungsbogen берётся из письма, а «получение + 7» — только подсказка, и что у парковочного штрафа этого срока не бывает;
  - что статус не хранится и меняется датами, а «оплачен» без даты оплаты невозможен;
  - что штраф не удаляется, если у него есть файлы или хоть одна дата исхода, — его помечают ошибочным с причиной;
  - что удаление машины со штрафами запрещено.

- [ ] **Шаг 3: Витрина ассистента — НЕ делаем.** Спек § 4.3 прямо относит `ai.fines` к фазе 3. Поэтому `src/lib/assistant/datasets.ts` в этой фазе **не меняется**, `SECTION_LABEL` остаётся без `incidents`, и счётчики в `src/lib/assistant/datasets.test.ts` (`toHaveLength(19)` на строках 66–67, `closedModulesFor({}, false)).toHaveLength(9)` на строке 122, `datasetsFor(access, false)).toHaveLength(19)` на строке 142) **остаются как есть**. Строка «9 → 10» из спека § 8 — общий чек-лист регистрации ключа, и он сработает в фазе 3, когда появится витрина: `MODULE_ORDER` (`datasets.ts:264`) выводится из самих `DATASETS`, поэтому без витрины `incidents` в списке закрытых разделов не появляется и счётчик не сдвигается. Проверить это командой ниже, а не на веру.

- [ ] **Шаг 4: Карта и обход.**
```bash
npm run qa:map && npm run qa:routes
```
**Ожидаемо:** в `qa/map.json` пять новых маршрутов (`/incidents`, `/incidents/fines`, `/incidents/fines/new`, `/incidents/fines/[id]`, `/incidents/fines/by-driver`), в «не проверено» из них не попадает ни один: `realIds().fine` и `guess.fines` из задачи 2 подставляют реальный идентификатор из сида.

- [ ] **Шаг 5: «Что нового» и журнал** (скилл `whats-new`). Запись в `CHANGELOG.md` под новой версией, `WHATS_NEW_VERSION` в `src/lib/whats-new.ts:20` под неё же, `whatsNew1…N` во всех 6 локалях. Текст — только про то, что человек увидит в работе, например: «Пришло письмо о штрафе — заведи его в разделе „ДТП и штрафы“: по номеру машины и моменту нарушения программа сама предложит водителя и скажет, на чём основана. Сроки ответа органу и оплаты приходят напоминанием, а „кто копит штрафы“ показывает отдельная таблица». Сторож `src/lib/whats-new.test.ts` сверит версию с верхней записью журнала.

- [ ] **Шаг 6: Полный прогон.**
```bash
npm run lint && npm run test:run && npm run build
npm run qa:grants && npm run qa:rls && npm run qa:map && npm run qa:routes
```
**Ожидаемо:** всё зелёное; `app-guide.test`, `datasets.test`, `whats-new.test`, `messages.test`, `keys-exist.test`, `glossary.test`, `unbounded-select.test`, `utc-dates.test`, `delete-result.test`, `action-error.test`, `event-labels.test` — без падений.

- [ ] **Шаг 7:** Агент `slice-check` (все семь слоёв на месте), затем `integration-seams` (план из 12 задач — читать стыки, не задачи), затем `/qa`. Коммит: `feat(incidents): справочник, карта, заметка о релизе`.

---

## Стыки, за которыми смотреть в `integration-seams`

1. **Задача 2 ↔ 5/6:** `fines` попадает в `GROWING` раньше первой выборки — любая выборка без `readAll`/`range` уронит сторож. Проверить все запросы `.from("fines")` в задачах 6, 8, 9, 10.
2. **Задача 4 ↔ 5:** `suggestDriverAt` возвращает `source`, который форма кладёт в скрытое поле, а `driverSourceOf` превращает всё неизвестное в `"manual"`. Если форма забудет поле, все штрафы станут «manual» — и находка B2 (`current` отличим в статистике) перестанет работать молча.
3. **Задача 4 ↔ 1:** `driverOfVehicleOnDay(spans, at, at, null)` — `fallback` намеренно `null`. Если кто-то подставит туда текущего водителя, исход `current` исчезнет, а `assignment` станет враньём.
4. **Задача 1 ↔ 5:** политика бакета `documents` теперь исключает префикс `incidents` из ОБЩЕЙ вставки. Любой другой путь, случайно начинающийся с `<org>/incidents/`, перестанет загружаться у человека без `incidents: edit`.
5. **Задача 10 ↔ 163:** маршрут напоминания работает только если значение enum применено в облаке. Пуш кода блока раньше применения 163 даст молчащую ленту, а не ошибку.
6. **Задача 9 ↔ 6:** список принимает `?vehicle=` и `?driver=` — параметры добавляются в задаче 6, а ссылаются на них в задаче 9. Без них счётчик ведёт на неотфильтрованный список.
7. **Задача 1 ↔ фаза 2:** `move_vehicle_to_location` придётся переписать ЕЩЁ РАЗ в миграции фазы 2, когда появятся `accidents` и `accident_signatures`. Записать это в спек фазы 2 первым пунктом.

---

## Файлы, критичные для исполнения

- `docs/superpowers/specs/2026-09-20-incidents-design.md`
- `supabase/migrations/20260912180000_116_rls_set_returning_helpers.sql`
- `supabase/migrations/20260916100000_150_assignment_history.sql`
- `src/lib/personnel/release-server.ts`
- `src/lib/tourenplanung/board.ts`
- `src/lib/reminders/query.ts`
