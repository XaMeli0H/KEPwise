-- 129. Финальный прогон 13.09: два места, где нужна база.
--
-- 1. Поправка остатка отпуска — с годом. Колонка vacation_days_adjustment (088)
--    без года переезжала в следующий год: вписали 13.09.2026 остаток 10 при
--    расчётных 30 → поправка −20 → 1 января 2027 человек видит 10 вместо 30.
--    Теперь поправка помечается годом и применяется только в нём; старые
--    ненулевые поправки считаем сделанными в 2026.
-- 2. Имя депо уникально внутри компании: два «Depot QA» в переключателе
--    неразличимы. Регистр не учитываем.

begin;
set local lock_timeout = '5s';

alter table public.employees
  add column if not exists vacation_adjustment_year integer;
comment on column public.employees.vacation_adjustment_year is
  'Год, к которому относится vacation_days_adjustment; в другом году поправка не применяется. null — поправки нет.';
update public.employees
   set vacation_adjustment_year = 2026
 where vacation_adjustment_year is null and coalesce(vacation_days_adjustment, 0) <> 0;

create unique index if not exists organizations_depot_name_per_company_idx
  on public.organizations (parent_id, lower(name))
  where parent_id is not null;

create or replace function public.create_depot(p_company uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_id uuid;
begin
  perform public.company_admin_or_raise(p_company);
  if v_name = '' then
    raise exception 'name_required' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.organizations
     where (id = p_company or parent_id = p_company) and lower(name) = lower(v_name)
  ) then
    raise exception 'depot_name_taken' using errcode = '23505';
  end if;
  insert into public.organizations
    (name, parent_id, timezone, carrier, inspection_interval_months,
     vehicle_limit, ai_monthly_limit, ai_token_limit, support_access_enabled, damage_report_email)
  select v_name, o.id, o.timezone, o.carrier, o.inspection_interval_months,
         o.vehicle_limit, o.ai_monthly_limit, o.ai_token_limit, o.support_access_enabled, o.damage_report_email
    from public.organizations o where o.id = p_company
  returning id into v_id;
  insert into public.organization_members (organization_id, user_id, module_access, is_active, is_owner, ai_model)
  select v_id, m.user_id, m.module_access, m.is_active, m.is_owner, m.ai_model
    from public.organization_members m
   where m.organization_id = p_company
     and (m.is_owner or (m.module_access ->> 'admin') = 'edit');
  return v_id;
end;
$$;

commit;
