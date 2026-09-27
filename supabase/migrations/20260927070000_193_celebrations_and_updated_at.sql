-- 193 — именинники дня одним запросом и триггеры updated_at (ночной аудит 27.09,
-- INFRA L7 и L12).
--
-- 1. celebrations_today. Оболочка приложения на КАЖДОМ переходе читала всех
--    действующих сотрудников организации ради плашки «день рождения/годовщина»:
--    лишний трафик на каждой странице, а после 1000 человек PostgREST молча
--    обрезал выборку — и именинник из хвоста оставался без поздравления.
--    Функция отдаёт только тех, у кого сегодня день рождения или годовщина
--    приёма (плюс рождённых 29 февраля 28-го числа: окончательно решает
--    isBirthdayOn в приложении — нужен ли 28-й, зависит от високосного года).
--
--    security invoker: читает таблицу правами вызывающего, поэтому RLS
--    employees работает как у прежнего прямого запроса — ни одной строки сверх
--    того, что человек и так видел. Своего гарда организации не нужно: чужая
--    организация отсекается политиками employees.
--
-- 2. set_updated_at на четырёх таблицах, где колонка updated_at есть, а триггера
--    не было: fuel_card_pins, organization_secrets, platform_secrets,
--    platform_ai_models. Без триггера колонка показывала время вставки, а не
--    последней правки (правило AGENTS.md: updated_at — только триггером).

begin;
set local lock_timeout = '5s';

create or replace function public.celebrations_today(p_org uuid, p_today date)
returns table (id uuid, full_name text, birth_date date, employed_since date)
language sql
stable
security invoker
set search_path = public
as $$
  select e.id, e.full_name, e.birth_date, e.employed_since
    from public.employees e
   where e.organization_id = p_org
     and e.archived_at is null
     and (
       (extract(month from e.birth_date) = extract(month from p_today)
         and extract(day from e.birth_date) = extract(day from p_today))
       or (extract(month from e.employed_since) = extract(month from p_today)
         and extract(day from e.employed_since) = extract(day from p_today))
       -- 29 февраля празднуем 28-го в невисокосный год; год решает приложение.
       or (extract(month from p_today) = 2 and extract(day from p_today) = 28
         and ((extract(month from e.birth_date) = 2 and extract(day from e.birth_date) = 29)
           or (extract(month from e.employed_since) = 2 and extract(day from e.employed_since) = 29)))
     )
   order by e.full_name;
$$;

comment on function public.celebrations_today(uuid, date) is
  'Кто сегодня празднует день рождения или годовщину приёма (193). Правами вызывающего (RLS employees).';

revoke all on function public.celebrations_today(uuid, date) from public, anon;
grant execute on function public.celebrations_today(uuid, date) to authenticated;

drop trigger if exists fuel_card_pins_set_updated_at on public.fuel_card_pins;
create trigger fuel_card_pins_set_updated_at before update on public.fuel_card_pins
  for each row execute function public.set_updated_at();

drop trigger if exists organization_secrets_set_updated_at on public.organization_secrets;
create trigger organization_secrets_set_updated_at before update on public.organization_secrets
  for each row execute function public.set_updated_at();

drop trigger if exists platform_secrets_set_updated_at on public.platform_secrets;
create trigger platform_secrets_set_updated_at before update on public.platform_secrets
  for each row execute function public.set_updated_at();

drop trigger if exists platform_ai_models_set_updated_at on public.platform_ai_models;
create trigger platform_ai_models_set_updated_at before update on public.platform_ai_models
  for each row execute function public.set_updated_at();

commit;
