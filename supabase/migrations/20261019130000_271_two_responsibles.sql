-- 271: два равноправных ответственных на раздел.
--
-- Решение: раздел (org_responsibilities.category) может иметь до двух
-- ответственных; оба равны, второй необязателен. Слот 1/2 различает строки и
-- задаёт порядок; один и тот же человек не может стоять в разделе дважды.
-- Прежний unique (organization_id, category) снимается. Существующие строки
-- получают slot = 1 — у фирм с одним ответственным ничего не меняется.
-- vehicle_tasks.co_assigned_to — второй исполнитель задачи (удаление участника
-- обнуляет поле, задача остаётся).
-- Только вперёд: откат кода — см. CHANGELOG v0.89.0 (поднять одинокий слот 2,
-- удалить слот 2, вернуть unique (organization_id, category)).
-- RLS и права не трогаем; триггеры member_guard (149) и zzz_org_change_guard (194)
-- на новую колонку не смотрят.

begin;

do $$
declare
  c text;
begin
  for c in
    select con.conname
    from pg_constraint con
    where con.conrelid = 'public.org_responsibilities'::regclass
      and con.contype = 'u'
      and (
        select array_agg(a.attname::text order by a.attname)
        from unnest(con.conkey) k
        join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k
      ) = array['category', 'organization_id']
  loop
    execute format('alter table public.org_responsibilities drop constraint %I', c);
  end loop;
end $$;

alter table public.org_responsibilities
  add column slot smallint not null default 1 check (slot in (1, 2));

alter table public.org_responsibilities
  add constraint org_responsibilities_org_category_slot_key
    unique (organization_id, category, slot),
  add constraint org_responsibilities_org_category_member_key
    unique (organization_id, category, member_id);

alter table public.vehicle_tasks
  add column co_assigned_to uuid references public.organization_members (id) on delete set null;

-- Исполнитель задачи — участник той же организации (по образцу 149 для
-- org_responsibilities). Без этого fleet-редактор через PostgREST мог записать
-- в assigned_to / co_assigned_to участника чужой фирмы. На UPDATE проверяется
-- только СМЕНИВШЕЕСЯ поле, а NULL не проверяется вовсе: move_vehicle_to_location
-- (249) переносит и выполненные задачи с исполнителями старой локации, и потом
-- каскад on delete set null при удалении одного участника перепроверял бы второго
-- против новой локации — удаление участника падало бы.
create or replace function public.vehicle_tasks_assignee_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.assigned_to is not null
     and (tg_op = 'INSERT' or new.assigned_to is distinct from old.assigned_to)
     and not exists (
       select 1 from public.organization_members m
        where m.id = new.assigned_to and m.organization_id = new.organization_id
     ) then
    raise exception 'task_assignee_other_org' using errcode = '42501';
  end if;
  if new.co_assigned_to is not null
     and (tg_op = 'INSERT' or new.co_assigned_to is distinct from old.co_assigned_to)
     and not exists (
       select 1 from public.organization_members m
        where m.id = new.co_assigned_to and m.organization_id = new.organization_id
     ) then
    raise exception 'task_assignee_other_org' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.vehicle_tasks_assignee_guard() from public, anon, authenticated;

drop trigger if exists vehicle_tasks_assignee_guard on public.vehicle_tasks;
create trigger vehicle_tasks_assignee_guard
before insert or update of assigned_to, co_assigned_to on public.vehicle_tasks
for each row execute function public.vehicle_tasks_assignee_guard();

commit;

-- Проверка для владельца (должно быть пусто сразу после миграции):
--   select category, count(*) from org_responsibilities
--   group by organization_id, category having count(*) > 1;
