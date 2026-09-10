-- 112. Вторая половина двери: то же самое, но через INSERT.
--
-- 110 отозвала UPDATE по `import_runs` и вынесла две законные записи в
-- служебные функции. Политика INSERT из 106 при этом осталась прежней и
-- проверяет только организацию и лист — ни одной из колонок, ради которых всё
-- затевалось. То есть строку журнала по-прежнему можно СОЗДАТЬ сразу какой
-- угодно:
--
--   • `uploaded_by` чужой — и в «Последних загрузках» строка отрисуется с
--     именем коллеги; журнал перестаёт быть доказательством в споре;
--   • `expires_at` в будущее — и кадровый исходник (адреса, Steuer-ID, IBAN)
--     переживёт объявленные в политике конфиденциальности 90 дней: ночная
--     чистка выбирает по этой самой колонке и такую строку не увидит;
--   • `expires_at` в прошлое — обратный ход: чистка удалит файл раньше срока,
--     а он улика при разборе спора;
--   • счётчики и `finished_at` — выдуманный итог разбора.
--
-- Двойного отката так не добиться (отметка на собственной новой строке ничего
-- не откатывает), но цель 110 «отметки об импорте перестают быть
-- пользовательскими данными» без этой миграции не достигнута.

begin;

drop policy if exists "import_runs insert" on public.import_runs;
create policy "import_runs insert" on public.import_runs
  for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and public.can_use_import_sheet(organization_id, sheet)
    -- Загрузку заводит тот, кто её делает. Иначе своя запись вешается на
    -- другого человека.
    and uploaded_by = auth.uid()
    -- Итог и отметку отката проставляют служебные функции, а не автор строки.
    and created_count = 0
    and updated_count = 0
    and skipped_count = 0
    and error_count = 0
    and finished_at is null
    and rolled_back_at is null
    and rolled_back_by is null
    and file_deleted_at is null
    -- Сроки задаём мы, а не форма. Узкое окно вокруг now() оставляет место
    -- часовому поясу клиента и умолчанию колонки, но не позволяет ни
    -- «состарить» загрузку в обход тридцатидневного отката, ни продлить
    -- хранение исходника сверх объявленных девяноста дней.
    and created_at between now() - interval '1 hour' and now() + interval '1 hour'
    and expires_at between now() + interval '89 days' and now() + interval '91 days'
  );

/*
 * Итог разбора: убираем требование «только своя загрузка».
 *
 * Разбирает файл и нажимает «Импортировать» не всегда один человек, а
 * `finish_import_run` при несовпадении возвращала false молча — итог не
 * записывался, строка навсегда оставалась нулевой с пустым `finished_at`, и
 * дальше предупреждение об откате отсчитывало «правки после импорта» от
 * времени ЗАГРУЗКИ вместо времени записи. То есть человек принимал решение по
 * неверному числу, и ни ошибки, ни строки в логе при этом не было.
 *
 * Право по листу и однократность (`finished_at is null`) остаются — этого
 * достаточно, и это ровно то же правило, по которому работает соседняя
 * `claim_import_rollback`.
 */
create or replace function public.finish_import_run(
  p_run uuid,
  p_created integer,
  p_updated integer,
  p_skipped integer,
  p_errors integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_done boolean;
begin
  update public.import_runs r
  set created_count = greatest(coalesce(p_created, 0), 0),
      updated_count = greatest(coalesce(p_updated, 0), 0),
      skipped_count = greatest(coalesce(p_skipped, 0), 0),
      error_count = greatest(coalesce(p_errors, 0), 0),
      finished_at = now()
  where r.id = p_run
    and r.finished_at is null
    and public.current_user_is_active_member(r.organization_id)
    and public.can_use_import_sheet(r.organization_id, r.sheet)
  returning true into v_done;

  return coalesce(v_done, false);
end;
$$;

-- `revoke ... from public` не закрывает функцию: Supabase раздаёт EXECUTE
-- поимённо anon и authenticated. Ловушка миграции 085 сработала снова — в 109
-- она даже названа словами, и следующая же созданная там функция её нарушила.
revoke all on function public.finish_import_run(uuid, integer, integer, integer, integer)
  from public, anon;
revoke all on function public.claim_import_rollback(uuid) from public, anon;
revoke all on function public.restore_default_onboarding_items(uuid) from public, anon;
grant execute on function public.finish_import_run(uuid, integer, integer, integer, integer)
  to authenticated;
grant execute on function public.claim_import_rollback(uuid) to authenticated;
grant execute on function public.restore_default_onboarding_items(uuid) to authenticated;

comment on function public.claim_import_rollback(uuid) is
  'Заявка на откат: ставит отметку ДО восстановления строк. Право — по листу загрузки, а не по её автору: откатывает тот, кто ведёт направление, и это осознанно (в отличие от finish_import_run, где ограничение по автору убрано в 112 как вредное).';

/*
 * Шлюз запросов: кавычки и CTE.
 *
 * Две беды одной проверки. Первая — `select "net".wake()` и
 * `select tax_id from "public".employees` проходили и запретный список, и
 * белый: кавычка разрывает подстроку `net.` и делает префикс непохожим на имя
 * схемы. Спасали только отсутствующие у `ai_reader` привилегии, а комментарий
 * обещал два слоя. Вторая — CTE с именем существующей схемы
 * (`with auth as (...) select auth.x from auth`) отвергался как чужая схема,
 * то есть человек получал «раздел закрыт» на правильный вопрос.
 *
 * Чиним обе: перед разбором снимаем кавычки, а имена, объявленные через
 * `with … as (`, считаем своими.
 */
create or replace function ai.qualified_names_ok(p_sql text)
returns boolean
language sql
stable
as $$
  with cleaned as (
    -- Кавычки убираем ДО разбора: `"net".wake()` должен читаться как `net.wake()`.
    select lower(replace(p_sql, '"', '')) as sql
  ),
  ctes as (
    select m.parts[1] as name
    from cleaned c,
         regexp_matches(c.sql, '(?:with|,)\s+([a-z_][a-z0-9_]*)\s+as\s*\(', 'g') as m(parts)
  )
  select not exists (
    select 1
    from cleaned c,
         regexp_matches(c.sql, '([a-z_][a-z0-9_]*)\s*\.\s*[a-z_]', 'g') as m(parts)
    where m.parts[1] <> 'ai'
      and exists (select 1 from pg_namespace n where n.nspname = m.parts[1])
      and m.parts[1] not in (select name from ctes)
  );
$$;

/*
 * Запретный список в `ai.run_query` тоже смотрел на сырой текст. Пересобираем
 * исполнитель так, чтобы обе проверки шли по тексту БЕЗ кавычек.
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
  v_probe text;
  v_out jsonb;
begin
  if not ai.member_of(p_org) then
    raise exception 'not_a_member' using errcode = '42501';
  end if;

  -- Хвостовая точка с запятой у модели допустима, но ломает обёртку подзапросом.
  v_sql := regexp_replace(coalesce(p_sql, ''), '\s*;\s*$', '');
  -- Текст для проверок: без кавычек, иначе `"net".wake()` проходит мимо всего.
  v_probe := replace(v_sql, '"', '');

  if v_probe !~* '^\s*(select|with)\s' then
    raise exception 'not_select' using errcode = '42501';
  end if;
  if v_probe ~ ';' then
    raise exception 'multiple_statements' using errcode = '42501';
  end if;
  if length(v_sql) > 4000 then
    raise exception 'too_long' using errcode = '42501';
  end if;

  if v_probe ~* '(set_config|\mset\M|\minto\M|\mcopy\M|\mcall\M|\mdo\M|\mtable\M|\mmerge\M|\mtruncate\M|\mgrant\M|\mrevoke\M|\minsert\M|\mupdate\M|\mdelete\M|\mdrop\M|\malter\M|\mcreate\M|pg_|information_schema|dblink|net\.|http_|\\)' then
    raise exception 'forbidden_keyword' using errcode = '42501';
  end if;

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

alter function ai.run_query(text, uuid, int) owner to ai_reader;
revoke all on function ai.run_query(text, uuid, int) from public, anon, authenticated;
grant execute on function ai.run_query(text, uuid, int) to authenticated;

-- Мёртвая `ai.require_module` зовёт `current_user_has_module`, то есть несёт в
-- себе тот самый байпас платформенного админа, ради которого писалась 111. Ни
-- одна витрина её не использует — убираем, чтобы двадцатую не написали по ней.
drop function if exists ai.require_module(text);

/*
 * Маски в витринах приводим к настоящим политикам таблиц, а не к нашей догадке.
 *
 * В 111 имя сотрудника закрывалось парой `hr` или `fleet`, а политика
 * `employees select` пускает ещё `scheduling` и `compliance`. Вышло строже
 * приложения: диспетчер видел имя водителя на экране и получал `null` у
 * ассистента. Строже — тоже плохо: человек перестаёт верить ответу и идёт
 * считать руками, ради чего мы всё это и убирали.
 *
 * Правило простое: маска повторяет политику нижней таблицы, ни шире, ни уже.
 */
create or replace function ai.can_see_employee()
returns boolean
language sql
stable
as $$
  select ai.can('fleet') or ai.can('hr') or ai.can('scheduling') or ai.can('compliance');
$$;

create or replace function ai.can_see_vehicle()
returns boolean
language sql
stable
as $$
  select ai.can('fleet') or ai.can('compliance');
$$;

grant execute on function ai.can_see_employee() to ai_reader, authenticated;
grant execute on function ai.can_see_vehicle() to ai_reader, authenticated;

drop view if exists ai.complaints;
create view ai.complaints as
select
  c.parcel_number,
  case when ai.can_see_employee() then e.full_name end as driver,
  c.occurred_on,
  c.type,
  c.gls_status,
  c.internal_status,
  c.value,
  case when ai.can_see_vehicle() then v.plate_number end as plate_number
from public.complaints c
left join public.employees e on e.id = c.driver_id
left join public.vehicles v on v.assigned_employee_id = c.driver_id and not v.is_archived
where c.organization_id = ai.require_org('claims');

drop view if exists ai.fuel_cards;
create view ai.fuel_cards as
select
  c.provider,
  case when length(c.card_number) > 4
       then '•••• ' || right(c.card_number, 4)
       else c.card_number end as card_number,
  c.status,
  c.valid_until,
  (c.valid_until - current_date) as days_left,
  c.monthly_limit_liters,
  c.consumption_norm as norm_l_per_100km,
  case when ai.can_see_employee() then e.full_name end as holder,
  case when ai.can_see_vehicle() then v.plate_number end as holder_vehicle
from public.fuel_cards c
left join public.employees e on e.id = c.current_holder_id
left join public.vehicles v on v.assigned_employee_id = c.current_holder_id and not v.is_archived
where c.organization_id = ai.require_org('fuel');

drop view if exists ai.damages;
create view ai.damages as
select
  case when ai.can_see_vehicle() then v.plate_number end as plate_number,
  m.view as side,
  m.label as element,
  m.damage_type,
  m.severity,
  m.comment,
  d.status,
  d.submitted_at::date as recorded_on,
  case when ai.can_see_employee() then c.full_name end as culprit,
  d.repair_cost_estimate
from public.vehicle_damage_marks m
join public.vehicle_damage_inspections d on d.id = m.inspection_id
join public.vehicles v on v.id = d.vehicle_id
left join public.employees c on c.id = d.culprit_employee_id
where m.organization_id = ai.require_org('inspection');

drop view if exists ai.tours;
create view ai.tours as
select
  t.tour_number,
  t.zone,
  t.is_active,
  case when ai.can_see_employee() then e.full_name end as driver,
  case when ai.can_see_vehicle() then v.plate_number end as vehicle
from public.tours t
left join public.employees e on e.id = t.assigned_employee_id
left join public.vehicles v on v.assigned_employee_id = t.assigned_employee_id and not v.is_archived
where t.organization_id = ai.require_org('scheduling');

grant select on all tables in schema ai to ai_reader;

commit;
