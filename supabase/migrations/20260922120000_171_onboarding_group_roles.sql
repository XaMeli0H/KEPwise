-- 171. Онбординг: колонка чек-листа включается и выключается по должности.
--
-- Зачем: решение владельца 22.09. С 21.09 ограничить должностями можно было ОТДЕЛЬНЫЙ
-- пункт («⋯» → «Должности»), и это оказалось мелко: на приёме человек думает не пунктами,
-- а списками — «бухгалтеру операционный лист не нужен вовсе». Настройка переезжает с
-- пункта на колонку: у каждой из двух колонок («Административные», «Операционные») свой
-- список должностей, которым она положена. Пустой список — колонка положена всем, как
-- было до всякой настройки.
--
-- Почему отдельная таблица, а не колонка у пунктов: список должностей принадлежит
-- КОЛОНКЕ, а не пункту. Хранить его на пунктах значит держать одну и ту же настройку в
-- десяти строках и получать расхождение при первой же правке; а у колонки без пунктов
-- (все удалили) настройке вообще негде жить — она исчезала бы вместе с последним пунктом
-- и возвращалась бы «для всех» при добавлении нового.
--
-- Колонка `onboarding_items.roles` остаётся в схеме нетронутой: там лежат отметки
-- прежней настройки, и приложение их больше не читает (код ограничения по пункту убран
-- тем же релизом). Удалять её нечем — данные ещё могут понадобиться, если владелец
-- захочет вернуть точечное ограничение; пустая колонка никому не мешает. Её описание
-- ниже переписано: живая колонка с описанием «для каких должностей заводится» через
-- полгода читается как работающий фильтр, и на ней построят следующую задачу.
--
-- ПЕРЕНОСА СТАРОЙ НАСТРОЙКИ НЕТ, и это решение, а не забывчивость. Точечное ограничение
-- прожило на проде сутки (21–22.09). Догадываться «пункт ограничен водителем → всю
-- колонку водителю» значит СУЖАТЬ список молча: у бухгалтера исчезли бы и договоры,
-- которые ему положены. Расширение видно сразу (пункт вернулся), сужение — нет.
-- Настроено ли что-то на проде, видно запросом:
--   select organization_id, item_group,
--          count(*) filter (where cardinality(roles) > 0) as with_roles
--     from public.onboarding_items group by 1, 2
--    having count(*) filter (where cardinality(roles) > 0) > 0;
-- Пусто — переносить нечего; не пусто — колонки настраиваются заново, за минуту.
--
-- Модуль доступа: 'onboarding' (как у самих пунктов, миграция 145). Чтение — членам
-- организации: карточка сотрудника обязана знать, какие пункты ему положены, а её
-- открывают и кадры, и автопарк.
begin;
set local lock_timeout = '5s';

create table if not exists public.onboarding_group_roles (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Колонка чек-листа: те же значения, что в `onboarding_items.item_group`.
  item_group text not null check (item_group in ('field', 'office')),
  -- Должности, которым колонка положена. Пусто — положена всем (соглашение пунктов).
  roles text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id, item_group)
);

comment on table public.onboarding_group_roles is
  'Кому положена колонка чек-листа приёма (171). Пустой roles — всем. Настройка колонки, не пункта.';

-- Первичный ключ уже начинается с organization_id — отдельный индекс не нужен.

drop trigger if exists onboarding_group_roles_set_updated_at on public.onboarding_group_roles;
create trigger onboarding_group_roles_set_updated_at before update on public.onboarding_group_roles
  for each row execute function public.set_updated_at();

-- Описание прежней настройки в схеме больше не соответствует коду — переписываем.
comment on column public.onboarding_items.roles is
  'НЕ ЧИТАЕТСЯ с 171: ограничение по должностям переехало на колонку (onboarding_group_roles). Данные оставлены на случай возврата точечного ограничения.';

alter table public.onboarding_group_roles enable row level security;

drop policy if exists "onboarding_group_roles read" on public.onboarding_group_roles;
create policy "onboarding_group_roles read" on public.onboarding_group_roles
  for select to authenticated
  using (organization_id in (select public.member_org_ids()));

drop policy if exists "onboarding_group_roles write" on public.onboarding_group_roles;
create policy "onboarding_group_roles write" on public.onboarding_group_roles
  for all to authenticated
  using (organization_id in (select public.admin_or_edit_org_ids('onboarding')))
  with check (organization_id in (select public.admin_or_edit_org_ids('onboarding')));

commit;
