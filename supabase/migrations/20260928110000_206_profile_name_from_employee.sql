-- supabase/migrations/20260928110000_206_profile_name_from_employee.sql
-- 206. Имя аккаунта берётся из карточки сотрудника, к которой он привязан.
--
-- Зачем (владелец 28.09): в «Команде и правах» аккаунт назывался «Руслан»,
-- а привязанный сотрудник — «Ruslan Babenko». Имя аккаунта (`profiles.full_name`)
-- печатается в актах передачи и осмотра, в чате, журналах и досье; сотрудник —
-- в табеле, инструктажах и отчётах. Один человек выходил под двумя именами.
--
-- Решение: карточка сотрудника — источник имени. Триггер после вставки и после
-- смены `full_name` или `user_id` переносит имя в профиль привязанного аккаунта.
-- Триггер, а не код в `linkEmployeeAccount`: имя меняют и форма сотрудника, и
-- импорт, и откат импорта — любой из путей без триггера оставил бы расхождение.
-- Отвязка имя не трогает: аккаунт остаётся с последним именем карточки.
-- Пустое имя карточки профиль не затирает.
--
-- Отвергнуто: показывать имя сотрудника вместо профиля на каждом экране — это
-- десятки мест (акты берут имя из сессии), и любое новое забыло бы подмену.
--
-- Границы (ревью migration-guard 28.09):
--   * имя переносится, только если аккаунт — действующий член той же компании
--     (головная организация или её депо), а карточка не в архиве. Иначе админ
--     фирмы A, вписав в карточку чужой user_id, переименовал бы человека в
--     фирме B, а архивная карточка ушедшего правила бы его имя на новом месте;
--   * имя админа или владельца компании меняет только админ или держатель
--     «Команды и прав» на запись головной организации — кадровик с hr/fleet: edit карточку правит,
--     но имя аккаунта админа это не трогает. Сервер и определители (verified_uid
--     пуст) правило не ограничивает;
--   * каждая смена имени — строка в audit_log (было → стало, кто): журналы и
--     чат показывают автора по текущему имени профиля, и без следа прошлое имя
--     автора потерялось бы.
-- Уже подписанные акты хранят имя на момент подписи и не меняются.
-- Человек, действующий в двух компаниях, получает одно имя; строка аудита
-- пишется в компанию, чья карточка его поменяла (осознанно: имя одно).

begin;

-- Определитель: у профиля политика записи только «свой» (001), а переносит имя
-- кадровик. RLS на `employees` уже решил, может ли он менять эту карточку.
create or replace function public.employees_sync_profile_name()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_name text := btrim(coalesce(new.full_name, ''));
  v_root uuid;
  v_old text;
  v_actor uuid := public.verified_uid();
begin
  if new.user_id is null or v_name = '' or new.archived_at is not null then
    return null;
  end if;

  select coalesce(o.parent_id, o.id) into v_root
    from public.organizations o where o.id = new.organization_id;

  -- Аккаунт — действующий член этой же компании.
  if not exists (
    select 1
      from public.organization_members m
      join public.organizations mo on mo.id = m.organization_id
     where m.user_id = new.user_id and m.is_active
       and coalesce(mo.parent_id, mo.id) = v_root
  ) then
    return null;
  end if;

  -- Имя админа/владельца — только руками админа или «Команды и прав».
  if v_actor is not null
     and exists (
       select 1
         from public.organization_members m
         join public.organizations mo on mo.id = m.organization_id
        where m.user_id = new.user_id and m.is_active
          and coalesce(mo.parent_id, mo.id) = v_root
          and (m.is_owner or (m.module_access ->> 'admin') = 'edit')
     )
     -- Права пишущего — на головной организации: админ депо не переименует
     -- админа компании, чья карточка лежит в его депо.
     and not (public.current_user_is_org_admin(v_root)
              or public.current_user_can_edit_module(v_root, 'team')) then
    return null;
  end if;

  select p.full_name into v_old from public.profiles p where p.id = new.user_id;
  if v_old is not distinct from v_name then
    return null;
  end if;

  update public.profiles set full_name = v_name where id = new.user_id;

  insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
  values (new.organization_id, 'profile', new.user_id, 'profile_name_from_employee', v_actor,
          jsonb_build_object('employee_id', new.id, 'old', v_old, 'new', v_name));
  return null;
end;
$$;

revoke all on function public.employees_sync_profile_name() from public, anon, authenticated;

drop trigger if exists employees_sync_profile_name on public.employees;
create trigger employees_sync_profile_name
  after insert or update of full_name, user_id, archived_at on public.employees
  for each row execute function public.employees_sync_profile_name();

-- Разовое выравнивание уже привязанных — по тем же границам: действующая
-- карточка, аккаунт — действующий член той же компании; свежая карточка
-- раньше старой. Старые имена — в audit_log, их можно вернуть запросом.
with src as (
  select distinct on (e.user_id) e.user_id, e.id as employee_id, e.organization_id, btrim(e.full_name) as full_name
    from public.employees e
    join public.organizations eo on eo.id = e.organization_id
   where e.user_id is not null
     and e.archived_at is null
     and btrim(coalesce(e.full_name, '')) <> ''
     and exists (
       select 1
         from public.organization_members m
         join public.organizations mo on mo.id = m.organization_id
        where m.user_id = e.user_id and m.is_active
          and coalesce(mo.parent_id, mo.id) = coalesce(eo.parent_id, eo.id)
     )
   order by e.user_id, e.updated_at desc
), changed as (
  select src.*, p.full_name as old_name
    from src join public.profiles p on p.id = src.user_id
   where p.full_name is distinct from src.full_name
), logged as (
  insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
  select organization_id, 'profile', user_id, 'profile_name_from_employee', null,
         jsonb_build_object('employee_id', employee_id, 'old', old_name, 'new', full_name, 'backfill', true)
    from changed
  returning 1
)
update public.profiles p
   set full_name = changed.full_name
  from changed
 where p.id = changed.user_id;

commit;

-- Проверка (после применения):
-- select
--   (select count(*) from pg_trigger where tgname = 'employees_sync_profile_name') as trigger_ok,
--   (select prosecdef from pg_proc where proname = 'employees_sync_profile_name') as definer,
--   (select count(*) from public.audit_log where action = 'profile_name_from_employee') as renamed,
--   (select count(*)
--      from public.employees e
--      join public.profiles p on p.id = e.user_id
--      join public.organizations eo on eo.id = e.organization_id
--     where e.archived_at is null and btrim(e.full_name) <> '' and p.full_name <> btrim(e.full_name)
--       and exists (select 1 from public.organization_members m join public.organizations mo on mo.id = m.organization_id
--                    where m.user_id = e.user_id and m.is_active
--                      and coalesce(mo.parent_id, mo.id) = coalesce(eo.parent_id, eo.id))) as mismatched;
-- Ожидается: 1 | true | N (сколько имён выровнено) | 0.
