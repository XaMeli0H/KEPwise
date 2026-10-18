-- 271: два равноправных ответственных на раздел.
--
-- Решение: раздел (org_responsibilities.category) может иметь до двух
-- ответственных; оба равны, второй необязателен. Слот 1/2 различает строки и
-- задаёт порядок; один и тот же человек не может стоять в разделе дважды.
-- Прежний unique (organization_id, category) снимается. Существующие строки
-- получают slot = 1 — у фирм с одним ответственным ничего не меняется.
-- vehicle_tasks.co_assigned_to — второй исполнитель задачи (удаление участника
-- обнуляет поле, задача остаётся).
-- Только вперёд: откат кода — после delete from org_responsibilities where slot = 2.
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

commit;

-- Проверка для владельца (должно быть пусто сразу после миграции):
--   select category, count(*) from org_responsibilities
--   group by organization_id, category having count(*) > 1;
