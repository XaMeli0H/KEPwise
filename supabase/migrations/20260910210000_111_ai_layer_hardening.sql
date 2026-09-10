-- 111. Затыкание дыр в слое ассистента и по мелочи в 106–108.
--
-- Разбор миграций 103–108 нашёл две дыры, которые эксплуатируются прямо сейчас,
-- и семь помельче. Правим новой миграцией, задним числом ничего не трогаем.
--
-- ГЛАВНОЕ: витрины `ai` наследовали читающий байпас платформенного админа.
-- Представление принадлежит postgres и без `security_invoker` RLS нижних таблиц
-- не применяет вовсе, а единственным гейтом был `ai.require_org`, который звал
-- `current_user_has_module` — а та с миграции 034 начинается с
-- `is_platform_admin() or …`. В `sick_leaves` этот байпас был вручную заклеен
-- (`not is_platform_admin()` в политике: данные о здоровье провайдеру не
-- показывают, ст. 9 GDPR), а в витрине заклейки не было. Сотрудник провайдера
-- одним вопросом ассистенту получал поимённый список больничных всех клиентов.

begin;

/*
 * Доступ для слоя ассистента считается по НАСТОЯЩЕМУ членству, без байпасов.
 *
 * Платформенный админ ходит к данным клиента через кабинет поддержки, где это
 * видно и записано. Ассистент — не тот вход: его вопросы оседают в
 * `ai_query_log` как обычные, и сессии поддержки при этом не заводится.
 */
create or replace function ai.member_has_module(p_org uuid, p_module text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = p_org
      and m.user_id = auth.uid()
      and m.is_active
      and (
        m.is_owner
        or (m.module_access ->> 'admin') = 'edit'
        or (m.module_access ->> p_module) in ('view', 'edit')
      )
  );
$$;

create or replace function ai.member_of(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = p_org and m.user_id = auth.uid() and m.is_active
  );
$$;

create or replace function ai.require_org(p_module text)
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
begin
  v_org := nullif(current_setting('kepwise.ai_org', true), '')::uuid;
  if v_org is null then
    raise exception 'ai_org_not_set' using errcode = '42501';
  end if;
  if not ai.member_of(v_org) then
    raise exception 'not_a_member' using errcode = '42501';
  end if;
  if not ai.member_has_module(v_org, p_module) then
    raise exception 'module_forbidden:%', p_module using errcode = '42501';
  end if;
  return v_org;
end;
$$;

/*
 * Та же проверка, но молча. Нужна там, где витрина ПРИСОЕДИНЯЕТ таблицу чужого
 * модуля: до сих пор `ai.complaints` гейтилась только по `claims`, а тянула имя
 * водителя из `employees`, куда `claims` доступа не даёт. Сотрудник разбора
 * рекламаций выгружал поимённый список водителей со сцепкой «человек — брак —
 * ущерб» — то, к чему его не допускали.
 *
 * Отказывать целиком здесь неправильно: рекламации он смотреть вправе. Поэтому
 * закрытая колонка становится пустой, а не закрывает всю витрину.
 */
create or replace function ai.can(p_module text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select ai.member_has_module(
    nullif(current_setting('kepwise.ai_org', true), '')::uuid,
    p_module
  );
$$;

grant execute on function ai.member_has_module(uuid, text) to ai_reader, authenticated;
grant execute on function ai.member_of(uuid) to ai_reader, authenticated;
grant execute on function ai.can(text) to ai_reader, authenticated;

-- Мёртвая функция из уязвимой редакции: организацию брали отдельно от проверки
-- прав, и ровно этим читались чужие данные. Ни одна витрина её не зовёт —
-- убираем, чтобы двадцатую не написали по старому образцу.
drop function if exists ai.org();

/*
 * Витрины, которые тянут таблицы чужих модулей. Пересобираем с маской.
 * `drop` перед `create` обязателен: у представления меняется состав колонок, а
 * `create or replace view` этого не умеет.
 */
drop view if exists ai.complaints;
create view ai.complaints as
select
  c.parcel_number,
  case when ai.can('hr') or ai.can('fleet') then e.full_name end as driver,
  c.occurred_on,
  c.type,
  c.gls_status,
  c.internal_status,
  c.value,
  case when ai.can('fleet') then v.plate_number end as plate_number
from public.complaints c
left join public.employees e on e.id = c.driver_id
left join public.vehicles v on v.assigned_employee_id = c.driver_id and not v.is_archived
where c.organization_id = ai.require_org('claims');

drop view if exists ai.fuel_cards;
create view ai.fuel_cards as
select
  c.provider,
  -- Полный номер карты в наборе, который модель свободно пересказывает в ответе
  -- и который оседает в журнале запросов, — лишний. Для «какая это карта»
  -- хватает хвоста.
  case when length(c.card_number) > 4
       then '•••• ' || right(c.card_number, 4)
       else c.card_number end as card_number,
  c.status,
  c.valid_until,
  (c.valid_until - current_date) as days_left,
  c.monthly_limit_liters,
  c.consumption_norm as norm_l_per_100km,
  case when ai.can('hr') or ai.can('fleet') then e.full_name end as holder,
  case when ai.can('fleet') then v.plate_number end as holder_vehicle
from public.fuel_cards c
left join public.employees e on e.id = c.current_holder_id
left join public.vehicles v on v.assigned_employee_id = c.current_holder_id and not v.is_archived
where c.organization_id = ai.require_org('fuel');

/*
 * Остальные витрины с чужими таблицами. Госномер закрывается модулем `fleet`,
 * ФИО — `hr` или `fleet` (в автопарке имя водителя видно и так, скрывать его
 * от того, кто открывает карточку машины, бессмысленно).
 */
drop view if exists ai.fuel;
create view ai.fuel as
with base as (
  select
    f.vehicle_id,
    f.period_month,
    f.liters,
    f.odometer,
    lag(f.odometer) over (partition by f.vehicle_id order by f.period_month) as prev_odometer
  from public.fuel_entries f
  where f.organization_id = ai.require_org('fuel')
)
select
  case when ai.can('fleet') then v.plate_number end as plate_number,
  v.make,
  v.model,
  b.period_month as month,
  b.liters,
  b.odometer,
  case when b.odometer > b.prev_odometer then b.odometer - b.prev_odometer end as km,
  case
    when b.odometer > b.prev_odometer
    then round(b.liters * 100.0 / (b.odometer - b.prev_odometer), 1)
  end as l_per_100km,
  v.avg_fuel_consumption as norm_l_per_100km
from base b
join public.vehicles v on v.id = b.vehicle_id;

drop view if exists ai.damages;
create view ai.damages as
select
  case when ai.can('fleet') then v.plate_number end as plate_number,
  m.view as side,
  m.label as element,
  m.damage_type,
  m.severity,
  m.comment,
  d.status,
  d.submitted_at::date as recorded_on,
  case when ai.can('hr') or ai.can('fleet') then c.full_name end as culprit,
  d.repair_cost_estimate
from public.vehicle_damage_marks m
join public.vehicle_damage_inspections d on d.id = m.inspection_id
join public.vehicles v on v.id = d.vehicle_id
left join public.employees c on c.id = d.culprit_employee_id
where m.organization_id = ai.require_org('inspection');

drop view if exists ai.repairs;
create view ai.repairs as
select
  case when ai.can('fleet') then v.plate_number end as plate_number,
  r.occurred_on,
  r.severity,
  r.description,
  r.is_external,
  r.is_service,
  r.service_name,
  r.under_warranty,
  r.status,
  r.odometer,
  coalesce(r.labor_cost, 0) as labor_cost,
  coalesce(p.parts_cost, 0) as parts_cost,
  coalesce(r.labor_cost, 0) + coalesce(p.parts_cost, 0) as total_cost,
  r.work_warranty_until
from public.repairs r
join public.vehicles v on v.id = r.vehicle_id
left join lateral (
  select sum(rp.cost) as parts_cost
  from public.repair_parts rp
  where rp.repair_id = r.id
) p on true
where r.organization_id = ai.require_org('maintenance');

drop view if exists ai.tours;
create view ai.tours as
select
  t.tour_number,
  t.zone,
  t.is_active,
  case when ai.can('hr') or ai.can('fleet') then e.full_name end as driver,
  case when ai.can('fleet') then v.plate_number end as vehicle
from public.tours t
left join public.employees e on e.id = t.assigned_employee_id
left join public.vehicles v on v.assigned_employee_id = t.assigned_employee_id and not v.is_archived
where t.organization_id = ai.require_org('scheduling');

drop view if exists ai.policies;
create view ai.policies as
select
  p.scope,
  p.kind,
  p.insurer,
  p.policy_number,
  p.broker,
  case when ai.can('fleet') then v.plate_number end as plate_number,
  p.starts_on,
  p.expires_on,
  (p.expires_on - current_date) as days_left,
  p.main_due_on,
  p.notice_months,
  case
    when p.main_due_on is not null and p.notice_months is not null
    then (p.main_due_on - (p.notice_months || ' months')::interval)::date
  end as notice_deadline,
  p.coverage_amount,
  p.required_coverage,
  p.deductible,
  p.status
from public.insurance_policies p
left join public.vehicles v on v.id = p.vehicle_id
where p.organization_id = ai.require_org('insurance');

/*
 * Больничные. У самой таблицы политика начинается с `not is_platform_admin()`:
 * данные о здоровье провайдеру не показывают (ст. 9 GDPR), и это единственное
 * место в проекте, где запрет адресован именно нам. Витрина RLS не применяет —
 * значит правило надо повторить здесь дословно, иначе сотрудник провайдера
 * получает поимённый список больничных всех клиентов одним вопросом, и в
 * журнале это выглядит как обычный вопрос, а не как доступ поддержки.
 */
drop view if exists ai.absences;
create view ai.absences as
select
  e.full_name as employee,
  e.job_role,
  a.kind,
  a.starts_on,
  a.ends_on,
  a.days,
  a.status,
  a.year
from public.employees e
left join lateral (
  select 'vacation'::text as kind, l.starts_on, l.ends_on,
         (l.ends_on - l.starts_on + 1) as days, l.status::text,
         extract(year from l.starts_on)::int as year
  from public.leaves l
  where l.employee_id = e.id and l.leave_type = 'vacation'
  union all
  select 'unpaid'::text, l.starts_on, l.ends_on,
         (l.ends_on - l.starts_on + 1), l.status::text,
         extract(year from l.starts_on)::int
  from public.leaves l
  where l.employee_id = e.id and l.leave_type = 'unpaid'
  union all
  select 'other'::text, l.starts_on, l.ends_on,
         (l.ends_on - l.starts_on + 1), l.status::text,
         extract(year from l.starts_on)::int
  from public.leaves l
  where l.employee_id = e.id and l.leave_type not in ('vacation', 'unpaid')
  union all
  select 'sick'::text, s.starts_on, s.ends_on,
         (coalesce(s.ends_on, current_date) - s.starts_on + 1), 'approved'::text,
         extract(year from s.starts_on)::int
  from public.sick_leaves s
  where s.employee_id = e.id
    and not public.is_platform_admin()
) a on true
where e.organization_id = ai.require_org('scheduling')
  and e.archived_at is null;

-- Витрина зовёт её правами ai_reader — значит право на вызов нужно и ему.
grant execute on function public.is_platform_admin() to ai_reader;
grant select on all tables in schema ai to ai_reader;

/*
 * Белый список схем в `run_query` считал алиасом схему: `select v.plate_number
 * from ai.vehicles v` отвергался как `unknown_relation`. Соединить две витрины
 * без алиасов почти нельзя, а соединения — весь смысл перехода от сорока
 * инструментов к одному, и человек получал «раздел закрыт» на совершенно
 * правильный вопрос.
 *
 * Чиним точечно: ругаемся, только если префикс — реально существующая схема и
 * это не `ai`. Алиас именем схемы не является, а `public.employees`, `net.` и
 * `pg_catalog.` по-прежнему отвергаются.
 */
create or replace function ai.qualified_names_ok(p_sql text)
returns boolean
language sql
stable
as $$
  select not exists (
    select 1
    from regexp_matches(lower(p_sql), '([a-z_][a-z0-9_]*)\s*\.\s*[a-z_]', 'g') as m(parts)
    where m.parts[1] <> 'ai'
      and exists (select 1 from pg_namespace n where n.nspname = m.parts[1])
  );
$$;

grant execute on function ai.qualified_names_ok(text) to ai_reader, authenticated;

/*
 * pg_net. В 104 стоял `revoke usage on schema net from public`, но схемой
 * владеет supabase_admin, а миграция идёт от postgres: REVOKE снимает только
 * свои гранты, поэтому оператор отработал вхолостую и ошибки не поднял —
 * тихий отказ ровно того сорта, что перечислен в AGENTS.md. Второй слой,
 * заявленный в комментарии, не существовал.
 *
 * Что действительно держит: у `ai_reader` нет EXECUTE на функции net. Делаем
 * это явным и переносим в оператор, который у нас точно получится.
 */
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'net') then
    begin
      execute 'revoke all on all functions in schema net from ai_reader';
      execute 'revoke usage on schema net from ai_reader';
    exception when insufficient_privilege then
      -- В облаке схемой владеет не наша роль. Не повод откатывать миграцию:
      -- прав на функции у ai_reader всё равно нет, а текстовый фильтр в
      -- run_query режет `net.` и `http_`.
      raise notice 'net schema is owned elsewhere, relying on function-level privileges';
    end;
  end if;
end $$;

/*
 * Журнал ассистента. Было две дыры сразу: `user_id` не привязан к вызывающему
 * (значит строку можно записать от чужого имени, и журнал не годится для
 * разбора «откуда он взял эту цифру»), а чтение открыто любому активному члену
 * без модульного гейта — водитель читал, что владелец спрашивал про остаток
 * отпуска конкретного человека и про взносы по полисам.
 */
drop policy if exists "ai_query_log insert" on public.ai_query_log;
create policy "ai_query_log insert" on public.ai_query_log
  for insert to authenticated
  with check (public.current_user_is_active_member(organization_id) and user_id = auth.uid());

drop policy if exists "ai_query_log read" on public.ai_query_log;
create policy "ai_query_log read" on public.ai_query_log
  for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (user_id = auth.uid() or public.current_user_is_org_admin(organization_id))
  );

/*
 * TRUNCATE в схеме storage. Миграция 108 закрыла public и остановилась за шаг
 * до самого чувствительного: `storage.objects` — единственный реестр файлов
 * (подписанные акты передачи с десятилетним сроком по HGB, фото повреждений,
 * исходники импорта, объявленные уликой). RLS на TRUNCATE не действует, команда
 * бьёт по всем организациям разом, и восстановить связь «файл ↔ строка» будет
 * нечем.
 *
 * ЧЕСТНО: закрыть это отсюда мы не можем. Таблицами schema storage владеет
 * supabase_storage_admin, наша роль в неё не входит, и REVOKE снимает только
 * свои гранты — то есть отработает вхолостую и без ошибки. Поэтому оператор
 * оставлен (на случай, если права появятся), а результат проверяется вслух:
 * пока в логе висит notice, остаточный риск существует и держится на том, что
 * у PostgREST нет глагола TRUNCATE, а `ai.run_query` режет само слово.
 */
do $$
begin
  begin
    execute 'revoke truncate on storage.objects from authenticated, anon';
    execute 'revoke truncate on storage.buckets from authenticated, anon';
    -- REVOKE на чужих объектах ошибки не бросает: он снимает только СВОИ
    -- гранты и молча ничего не делает. Поэтому смотрим на результат, а не на
    -- отсутствие исключения.
    if has_table_privilege('anon', 'storage.objects', 'TRUNCATE') then
      raise notice 'ОСТАТОЧНЫЙ РИСК: TRUNCATE на storage.objects у anon/authenticated остался — таблицей владеет supabase_storage_admin, отзыв возможен только его правами';
    end if;
  exception when others then
    -- Нет схемы storage, нет роли anon, чужой владелец — не повод ронять всю
    -- миграцию: она про слой ассистента, а это прицеп.
    raise notice 'storage: отозвать TRUNCATE не удалось, нужны права владельца схемы';
  end;
end $$;

-- `revoke ... from public` не закрывает функцию: Supabase раздаёт EXECUTE
-- поимённо anon и authenticated (та же ловушка, что разбирала миграция 085).
revoke all on function public.ai_run_query(text, uuid, int) from anon;
revoke all on function public.can_use_import_sheet(uuid, text) from anon;
revoke all on function public.onboarding_items_for_new_org() from public, anon, authenticated;

-- Индексы по organization_id: обе таблицы фильтруются по нему в политиках, а
-- поддержать предикат нечем. Правило проекта — индекс на каждой прикладной.
create index if not exists employment_periods_org_idx
  on public.employment_periods (organization_id);
create index if not exists import_row_snapshots_org_idx
  on public.import_row_snapshots (organization_id, created_at desc);

/*
 * Снимок обязан лежать в той же организации, что и загрузка. Раньше политика
 * смотрела только на `run_id`, и колонка `organization_id` у снимка была
 * декоративной: член организации A мог записать снимок со своим `run_id`, но с
 * организацией B. Утечки чтения это не давало, но любая выборка «по
 * организации» — выгрузка по запросу GDPR, чистка по сроку — считала бы не то.
 */
drop policy if exists "import_row_snapshots insert" on public.import_row_snapshots;
create policy "import_row_snapshots insert" on public.import_row_snapshots
  for insert to authenticated
  with check (exists (
    select 1 from public.import_runs r
    where r.id = run_id
      and r.organization_id = import_row_snapshots.organization_id
      and public.current_user_is_active_member(r.organization_id)
      and public.can_use_import_sheet(r.organization_id, r.sheet)
  ));

/*
 * Исполнитель пересобирается с исправленной проверкой схем (см.
 * ai.qualified_names_ok выше). Остальное тело — как в 104.
 */
create or replace function ai.run_query(p_sql text, p_org uuid, p_limit int default 200)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ai, public, pg_temp
as $$
declare
  v_sql text;
  v_out jsonb;
begin
  if not public.current_user_is_active_member(p_org) then
    raise exception 'not_a_member' using errcode = '42501';
  end if;

  -- Хвостовая точка с запятой у модели допустима, но ломает обёртку подзапросом.
  v_sql := regexp_replace(coalesce(p_sql, ''), '\s*;\s*$', '');

  if v_sql !~* '^\s*(select|with)\s' then
    raise exception 'not_select' using errcode = '42501';
  end if;
  if v_sql ~ ';' then
    raise exception 'multiple_statements' using errcode = '42501';
  end if;
  if length(v_sql) > 4000 then
    raise exception 'too_long' using errcode = '42501';
  end if;

  /*
   * Запретный список. Раньше здесь было только три проверки выше, а остальное
   * жило в TypeScript — и проверяющий показал, чем это кончается: обёртка
   * выдана authenticated и доступна через REST напрямую, мимо приложения.
   * Значит база обязана проверять то же самое, а не полагаться на шлюз.
   *
   * Ключевые пункты, каждый закрывает воспроизведённую атаку:
   *   set_config / set — подмена организации внутри запроса;
   *   net. / http_     — постановка исходящего запроса через pg_net, то есть
   *                      выгрузка данных на чужой адрес прямо из SELECT;
   *   pg_ / information_schema — чтение служебных каталогов;
   *   into / copy / table — формы, которыми пишут или обходят разбор отношений.
   */
  if v_sql ~* '(set_config|\mset\M|\minto\M|\mcopy\M|\mcall\M|\mdo\M|\mtable\M|\mmerge\M|\mtruncate\M|\mgrant\M|\mrevoke\M|\minsert\M|\mupdate\M|\mdelete\M|\mdrop\M|\malter\M|\mcreate\M|pg_|information_schema|dblink|net\.|http_|\\)' then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;

  -- Белый список схем. Проверяем только префиксы, которые ДЕЙСТВИТЕЛЬНО
  -- являются схемами: раньше сюда попадал алиас (`ai.vehicles v` → `v.plate`),
  -- и любое соединение двух витрин отвергалось как `unknown_relation`. Человек
  -- получал «раздел закрыт» на правильный вопрос, а соединения — это и есть
  -- смысл перехода от сорока инструментов к одному.
  if not ai.qualified_names_ok(v_sql) then
    raise exception 'unknown_relation' using errcode = '42501';
  end if;

  perform set_config('kepwise.ai_org', p_org::text, true);
  -- Тяжёлый разрез не должен занимать общую базу дольше, чем человек готов ждать.
  perform set_config('statement_timeout', '4s', true);

  execute format(
    'select coalesce(jsonb_agg(t), ''[]''::jsonb) from (select * from (%s) q limit %s) t',
    v_sql,
    greatest(1, least(coalesce(p_limit, 200), 1000))
  ) into v_out;

  return v_out;
end;
$$;

-- Владелец — роль-исполнитель: именно её правами читаются витрины, и именно
-- поэтому у неё нет ничего в public. `create or replace` владельца не меняет,
-- но повторяем явно, чтобы порядок не зависел от того, что было до.
alter function ai.run_query(text, uuid, int) owner to ai_reader;
revoke all on function ai.run_query(text, uuid, int) from public, anon, authenticated;
grant execute on function ai.run_query(text, uuid, int) to authenticated;


comment on function ai.can(text) is
  'Молчаливая проверка модуля для присоединённых таблиц: закрытая колонка становится пустой, а не закрывает витрину целиком.';
comment on function ai.require_org(text) is
  'Организация и модуль для витрин — по настоящему членству, без байпаса платформенного админа. Провайдер ходит к данным клиента через кабинет поддержки, где это видно и записано.';

commit;
