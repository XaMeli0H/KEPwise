-- 125. Онбординг: простой конфигуратор чек-листов и шаблон по листу компании.
--
-- Решение 12.09: «нужен просто конфигуратор чек-листов, без усложнений».
-- Должности, ответственный, срок и выключение пункта из настройки уходят;
-- колонки в таблице остаются (историю схем не переписываем), но приводятся к
-- пустоте, чтобы старые значения не влияли на карточки и напоминания.
--
-- Шаблон — бумажная «Einarbeitungs-Checkliste» компании: десять операционных
-- пунктов плюс три оперативных (KEP-Ausweis, сканер, тур). Ключи прежней
-- восьмёрки (contract, id, clothing, scanner, training, vehicle, card, tour)
-- сохраняются — отметки в employees.onboarding у уже заведённых людей остаются,
-- меняются подпись и колонка. Прогулка 12.09: существующим организациям
-- докладываем только ПЯТЬ новых ключей; то, что компания удалила из старых,
-- не возвращаем — для этого есть кнопка «Вернуть исходный набор».

begin;
set local lock_timeout = '5s';

create or replace function public.seed_default_onboarding_items(p_org uuid)
returns void
language sql
security definer
set search_path to 'public'
as $$
  insert into public.onboarding_items (organization_id, key, sort_order, is_default, item_group)
  select p_org, k.key, k.ord, true, k.grp
  from (values
    ('id', 1, 'field'), ('scanner', 2, 'field'), ('tour', 3, 'field'),
    ('docs', 4, 'office'), ('internship_contract', 5, 'office'),
    ('training', 6, 'office'), ('contract', 7, 'office'),
    ('sublease', 8, 'office'), ('vehicle', 9, 'office'), ('card', 10, 'office'),
    ('equipment_instructions', 11, 'office'), ('clothing', 12, 'office'),
    ('timesheet', 13, 'office')
  ) as k(key, ord, grp)
  on conflict (organization_id, key) do nothing;
$$;
comment on function public.seed_default_onboarding_items(uuid) is
  'Эталонный набор из 13 пунктов (лист компании, 125). СЛУЖЕБНАЯ: вызывается триггером создания организации и обёрткой restore_default_onboarding_items(). Наружу не открывать — параметр-организация делает её межарендной.';

-- Существующие организации: старые пункты шаблона — в свои колонки и по порядку.
update public.onboarding_items i
   set item_group = k.grp, sort_order = k.ord
  from (values
    ('id', 1, 'field'), ('scanner', 2, 'field'), ('tour', 3, 'field'),
    ('training', 6, 'office'), ('contract', 7, 'office'), ('vehicle', 9, 'office'),
    ('card', 10, 'office'), ('clothing', 12, 'office')
  ) as k(key, ord, grp)
 where i.is_default and i.key = k.key;

-- Свои пункты компании — после наших, в прежнем порядке между собой. Условие
-- по номеру — чтобы повторный прогон не сдвигал их ещё раз.
update public.onboarding_items set sort_order = sort_order + 100
 where not is_default and sort_order < 100;

-- Выключенных пунктов в конфигураторе больше нет: выключенный = удалённый
-- (отметки в jsonb остаются, как и при удалении).
delete from public.onboarding_items where not is_active;

-- Должности, ответственные и сроки больше не настраиваются: каждый пункт положен всем.
update public.onboarding_items
   set roles = '{}', responsible_member_id = null, due_days = null
 where roles <> '{}' or responsible_member_id is not null or due_days is not null;

-- Пять новых пунктов листа — всем организациям. Только новые ключи: удалённые
-- компанией старые не возвращаем.
insert into public.onboarding_items (organization_id, key, sort_order, is_default, item_group)
select o.id, k.key, k.ord, true, 'office'
  from public.organizations o
 cross join (values
    ('docs', 4), ('internship_contract', 5), ('sublease', 8),
    ('equipment_instructions', 11), ('timesheet', 13)
  ) as k(key, ord)
    on conflict (organization_id, key) do nothing;

commit;
