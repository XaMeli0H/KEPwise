-- supabase/migrations/20261108120100_285_ai_absences_parental.sql
-- 285. Витрина ai.absences: Elternzeit (parental) как свой вид, а не «other».
--
-- Зачем: после 284 запись с leave_type = 'parental' попадала в ветку «other»
-- (not in ('vacation','unpaid')) — ассистент назвал бы декрет «прочим».
-- Решение: отдельная ветка 'parental'; дни — будни, как у остальных отсутствий
-- (216). Остальные колонки и правила (ст. 9 DSGVO для больничных) без изменений.
-- Права не меняются: витрина уже выдана ai_reader в 105.

create or replace view ai.absences with (security_barrier = true) as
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
         public.workdays_between(l.starts_on, l.ends_on) as days, l.status::text,
         extract(year from l.starts_on)::int as year
  from public.leaves l
  where l.employee_id = e.id and l.leave_type = 'vacation'
  union all
  select 'unpaid'::text, l.starts_on, l.ends_on,
         public.workdays_between(l.starts_on, l.ends_on), l.status::text,
         extract(year from l.starts_on)::int
  from public.leaves l
  where l.employee_id = e.id and l.leave_type = 'unpaid'
  union all
  select 'parental'::text, l.starts_on, l.ends_on,
         public.workdays_between(l.starts_on, l.ends_on), l.status::text,
         extract(year from l.starts_on)::int
  from public.leaves l
  where l.employee_id = e.id and l.leave_type = 'parental'
  union all
  select 'other'::text, l.starts_on, l.ends_on,
         public.workdays_between(l.starts_on, l.ends_on), l.status::text,
         extract(year from l.starts_on)::int
  from public.leaves l
  where l.employee_id = e.id and l.leave_type not in ('vacation', 'unpaid', 'parental')
  union all
  select 'sick'::text, s.starts_on, s.ends_on,
         case when s.starts_on > ai.org_today() and s.ends_on is null then null
              else coalesce(s.ends_on, ai.org_today()) - s.starts_on + 1 end, 'approved'::text,
         extract(year from s.starts_on)::int
  from public.sick_leaves s
  where s.employee_id = e.id
    and coalesce(s.ends_on, ai.org_today()) >= ai.org_today()
    and not public.is_platform_admin()
) a on true
where e.organization_id = ai.require_org('scheduling')
  and e.archived_at is null;
