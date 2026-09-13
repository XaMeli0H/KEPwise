-- 135. Tourenplanung: записи недельного плана туров по дням (13.09).
--
-- Зачем: компания раз в неделю руками составляет лист «тур → Stammfahrer →
-- кто заменяет → с какого дня». Stammfahrer, машина, отпуска, больничные,
-- FLEX и стажёры уже есть в карточках; хранить надо только то, что ставит
-- диспетчер: замену на тур-день, человека на flex-тур, стажёра «едет с».
-- Решение: одна append-only таблица по дням (диапазон Чт–Сб = три строки),
-- отмена — removed_at, delete нет; Stammfahrer и отсутствия НЕ копируются —
-- доска всегда честная относительно карточек (спек 2026-09-13-tourenplanung).
-- Несколько человек на тур-день — можно (тур делят между соседями); один и
-- тот же человек дважды — нет. Модуль доступа: 'scheduling'.
begin;
set local lock_timeout = '5s';

create table public.tour_plan_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  plan_date date not null,
  -- null только у стажёра: он держится за человека, а не за тур.
  tour_id uuid references public.tours (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  kind text not null check (kind in ('replacement', 'flex', 'intern')),
  with_employee_id uuid references public.employees (id) on delete set null,
  -- Автор — из сессии, не из запроса: строка — история «кто поставил».
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  removed_by uuid references auth.users (id) on delete set null,
  removed_at timestamptz,
  constraint tour_plan_entries_tour_or_intern check (
    (kind = 'intern' and tour_id is null) or (kind <> 'intern' and tour_id is not null)
  )
);

comment on table public.tour_plan_entries is
  'Tourenplanung: кого поставили на тур в день (замена/flex) или с кем едет стажёр. Append-only, отмена через removed_at.';

create index tour_plan_entries_org_date_idx
  on public.tour_plan_entries (organization_id, plan_date);
create index tour_plan_entries_tour_idx
  on public.tour_plan_entries (tour_id) where removed_at is null;

-- Живые строки: человек на тур-день один раз; стажёр в день с одним человеком.
create unique index tour_plan_entries_live_tour_uidx
  on public.tour_plan_entries (organization_id, plan_date, tour_id, employee_id, kind)
  where removed_at is null and kind <> 'intern';
create unique index tour_plan_entries_live_intern_uidx
  on public.tour_plan_entries (organization_id, plan_date, employee_id)
  where removed_at is null and kind = 'intern';

-- Update — только отмена: removed_at ставится, removed_by — из сессии, и
-- только один раз. Переезд между локациями меняет organization_id под
-- флагом транзакции kepwise.move (ставит только move_employee_to_location;
-- из PostgREST set_config недостижим — та же гарантия, что у kepwise.renumber
-- в 132). Проверка «нет JWT» не годится: PostgREST держит request.jwt.claims
-- на всю транзакцию, и definer-функция их не снимает.
-- FK with_employee_id / created_by / removed_by стоят on delete set null:
-- удаление аккаунта (GoTrue deleteUser → delete auth.users) или сотрудника
-- обнуляет колонку изнутри FK-действия. Это не правка человеком — иначе
-- аккаунт вообще нельзя удалить («only removal is allowed», прогон 13.09).
-- Узнаём каскад по pg_trigger_depth() > 1 (FK-действие — сам триггер, наш
-- срабатывает внутри него) и пропускаем ровно одну колонку not null → null
-- при неизменных остальных; прямой update той же колонки идёт с глубины 1
-- и по-прежнему падает.
create or replace function public.tour_plan_entries_only_remove()
returns trigger
language plpgsql
as $$
begin
  if pg_trigger_depth() > 1
     and new.organization_id = old.organization_id
     and new.plan_date = old.plan_date and new.tour_id is not distinct from old.tour_id
     and new.employee_id = old.employee_id and new.kind = old.kind
     and new.created_at = old.created_at and new.removed_at is not distinct from old.removed_at
     and (
       (new.with_employee_id is null and old.with_employee_id is not null
        and new.created_by is not distinct from old.created_by
        and new.removed_by is not distinct from old.removed_by)
       or (new.created_by is null and old.created_by is not null
        and new.with_employee_id is not distinct from old.with_employee_id
        and new.removed_by is not distinct from old.removed_by)
       or (new.removed_by is null and old.removed_by is not null
        and new.with_employee_id is not distinct from old.with_employee_id
        and new.created_by is not distinct from old.created_by)
     ) then
    return new;
  end if;
  if new.organization_id <> old.organization_id then
    if current_setting('kepwise.move', true) is distinct from 'on' then
      raise exception 'tour_plan_entries: organization_id is changed by move only' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.plan_date <> old.plan_date or new.tour_id is distinct from old.tour_id
     or new.employee_id <> old.employee_id or new.kind <> old.kind
     or new.with_employee_id is distinct from old.with_employee_id
     or new.created_by is distinct from old.created_by or new.created_at <> old.created_at then
    raise exception 'tour_plan_entries: only removal is allowed' using errcode = '42501';
  end if;
  if old.removed_at is not null then
    raise exception 'tour_plan_entries: already removed' using errcode = '42501';
  end if;
  if new.removed_at is null then
    raise exception 'tour_plan_entries: only removal is allowed' using errcode = '42501';
  end if;
  -- Кто отменил — из сессии; сервисный ключ (сид, кроны) без сессии оставляет как передано.
  if auth.uid() is not null then
    new.removed_by := auth.uid();
  end if;
  return new;
end;
$$;
revoke all on function public.tour_plan_entries_only_remove() from public, anon, authenticated;

create trigger tour_plan_entries_only_remove
  before update on public.tour_plan_entries
  for each row execute function public.tour_plan_entries_only_remove();

-- Insert: автор — из сессии (default не спасает, если колонку передали), а
-- тур, человек и «с кем едет» — из той же локации, что запись: FK проверяет
-- существование, не организацию, а action можно обойти прямым запросом.
create or replace function public.tour_plan_entries_before_insert()
returns trigger
language plpgsql
as $$
begin
  if auth.uid() is not null then
    new.created_by := auth.uid();
  end if;
  if new.tour_id is not null and not exists (
    select 1 from public.tours t where t.id = new.tour_id and t.organization_id = new.organization_id
  ) then
    raise exception 'tour_plan_entries: tour of another organization' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.employees e where e.id = new.employee_id and e.organization_id = new.organization_id
  ) then
    raise exception 'tour_plan_entries: employee of another organization' using errcode = '42501';
  end if;
  if new.with_employee_id is not null and not exists (
    select 1 from public.employees e where e.id = new.with_employee_id and e.organization_id = new.organization_id
  ) then
    raise exception 'tour_plan_entries: with_employee of another organization' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.tour_plan_entries_before_insert() from public, anon, authenticated;

create trigger tour_plan_entries_before_insert
  before insert on public.tour_plan_entries
  for each row execute function public.tour_plan_entries_before_insert();

alter table public.tour_plan_entries enable row level security;

create policy "scheduling can read tour_plan_entries"
  on public.tour_plan_entries for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, 'scheduling'))
  );

create policy "scheduling can insert tour_plan_entries"
  on public.tour_plan_entries for insert to authenticated
  with check (public.current_user_can_edit_module(organization_id, 'scheduling'));

create policy "scheduling can remove tour_plan_entries"
  on public.tour_plan_entries for update to authenticated
  using (public.current_user_can_edit_module(organization_id, 'scheduling'))
  with check (public.current_user_can_edit_module(organization_id, 'scheduling'));

-- delete-политики нет намеренно: история. Право тоже отзываем (образец
-- 106/107): иначе будущая политика for all откроет физическое удаление.
revoke delete on public.tour_plan_entries from authenticated, anon;

-- Доске нужны номера машин, а vehicles select (116) знает только fleet /
-- fuel / maintenance / compliance: у человека с одним правом «Отпуска»
-- колонка «Auto» была бы молча пустой (ноль строк, статус 200). Чтение — да,
-- запись машин по-прежнему только fleet.
drop policy if exists "vehicles select for scheduling" on public.vehicles;
create policy "vehicles select for scheduling" on public.vehicles
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('scheduling'))));

-- Переезд сотрудника (132): вместе с его турами переезжают записи плана этих
-- туров, а записи «стажёр едет с» — вместе с самим стажёром. Иначе замены
-- молча пропадали бы с обеих досок (прогулка по спеку 13.09). Там, где он сам
-- стоит заменой или flex на турах ДРУГИХ людей, запись остаётся в старой
-- локации и рисуется «—»: такие отменяем (removed_at), как сделал бы
-- диспетчер, — человека в этой локации больше нет. Жалобы на водителя
-- (complaints.driver_id) едут с ним: это его история, не локации.
create or replace function public.move_employee_to_location(p_employee uuid, p_target uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_source uuid;
  v_company uuid;
  v_target_company uuid;
  v_code text;
  v_code_cleared boolean := false;
  v_vehicles integer := 0;
  v_cards integer := 0;
  v_plan_removed integer := 0;
  v_complaints integer := 0;
begin
  select organization_id, employee_code into v_source, v_code
    from public.employees where id = p_employee for update;
  if v_source is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_source = p_target then raise exception 'same_location' using errcode = '22023'; end if;
  select coalesce(parent_id, id) into v_company from public.organizations where id = v_source;
  select coalesce(parent_id, id) into v_target_company from public.organizations where id = p_target;
  if v_target_company is null or v_target_company <> v_company then
    raise exception 'other_company' using errcode = '42501';
  end if;
  perform public.company_admin_or_raise(v_company);

  if v_code is not null and exists (
    select 1 from public.employees where organization_id = p_target and employee_code = v_code
  ) then
    v_code_cleared := true;
  end if;

  with u as (
    update public.vehicles set assigned_employee_id = null
     where assigned_employee_id = p_employee and organization_id <> p_target
    returning 1
  ) select count(*) into v_vehicles from u;
  with c as (
    update public.fuel_cards set current_holder_id = null
     where current_holder_id = p_employee and organization_id <> p_target
    returning 1
  ) select count(*) into v_cards from c;

  update public.employees
     set organization_id = p_target,
         employee_code = case when v_code_cleared then null else employee_code end
   where id = p_employee;
  update public.employee_documents set organization_id = p_target where employee_id = p_employee;
  update public.employment_periods set organization_id = p_target where employee_id = p_employee;
  update public.leaves set organization_id = p_target where employee_id = p_employee;
  update public.sick_leaves set organization_id = p_target where employee_id = p_employee;
  update public.employee_ausweis_notices set organization_id = p_target where employee_id = p_employee;
  with cm as (
    update public.complaints set organization_id = p_target
     where driver_id = p_employee and organization_id <> p_target
    returning 1
  ) select count(*) into v_complaints from cm;
  -- Туры человека и план по ним (135); переезд записей — только под флагом.
  perform set_config('kepwise.move', 'on', true);
  update public.tour_plan_entries set organization_id = p_target
   where tour_id in (select id from public.tours where assigned_employee_id = p_employee);
  update public.tours set organization_id = p_target where assigned_employee_id = p_employee;
  update public.tour_plan_entries set organization_id = p_target
   where kind = 'intern' and employee_id = p_employee;
  -- Что осталось живым в старой локации с ним в роли замены/flex — на чужих
  -- турах: отменяем. removed_by триггер сам берёт из сессии, если она есть.
  with r as (
    update public.tour_plan_entries
       set removed_at = now(), removed_by = auth.uid()
     where employee_id = p_employee and removed_at is null and kind <> 'intern'
       and organization_id <> p_target
    returning 1
  ) select count(*) into v_plan_removed from r;
  perform set_config('kepwise.move', 'off', true);

  return jsonb_build_object(
    'from', v_source, 'to', p_target,
    'code_cleared', v_code_cleared,
    'vehicles_unassigned', v_vehicles,
    'cards_released', v_cards,
    'plan_entries_removed', v_plan_removed,
    'complaints_moved', v_complaints
  );
end;
$$;

commit;
