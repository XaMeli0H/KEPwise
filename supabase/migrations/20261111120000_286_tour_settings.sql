-- supabase/migrations/20261111120000_286_tour_settings.sql
-- 286. Настройки туров локации: примерная норма километров в день для курьера без тура (FLEX).
--
-- Зачем: находка о пробеге (правило K) сравнивает одометр с планом машины, а план есть
-- только в дни, когда за машиной числится тур. У курьеров без тура (KW BL 10 и 48 в
-- октябре 2026) план был в 7–8 днях из 23–26, и любая разница выглядела «планом неполным».
-- Решение владельца 11.11 (docs/OPEN.md, вопрос 31): одна примерная норма на локацию,
-- «условно 200 км», её можно менять; место — экран «Операции → Туры», закреплённая строка.
--
-- Решение:
--   • своя маленькая таблица, одна строка на локацию, ключ — organization_id. Отвергнуто:
--     строка в tours с признаком «системный» (её пришлось бы прятать от доски, подбора,
--     импорта и отчётов — «FLEX — свойство водителя, не тура»), колонка в organizations
--     (её правят только админы фирмы, а нормы туров — «Планирование» или «Кадры»),
--     fuel_audit_settings (она под правом «Топливо»);
--   • потолок 1..2000 — тот же, что у tours.km_norm (159): ловушка на опечатку метрами;
--     ноль запрещён — «не задана» это null;
--   • истории у нормы нет, как и у нормы тура (решение 45): пересчитываются текущий и
--     предыдущий незакрытые месяцы, значение нормы, с которым посчитана находка, лежит
--     в её details (flexNorm);
--   • updated_by ставит триггер из сессии (verified_uid, 197), клиент его не передаёт;
--   • удаления нет: «убрать норму» = flex_km_norm null.
-- Модуль доступа: чтение — как "tours select" (159): fleet, scheduling, fuel, hr; запись —
-- как гард requireSchedulingAccess (src/lib/actions/scheduling.ts): scheduling или hr
-- с правом «изменять». Аудит топлива читает таблицу служебным ключом.
--
-- Проверка после применения (облако):
--   select
--     to_regclass('public.tour_settings') is not null as tbl,                                       -- true
--     (select relrowsecurity from pg_class where oid = 'public.tour_settings'::regclass) as rls_on, -- true
--     (select count(*) from pg_policies
--        where schemaname = 'public' and tablename = 'tour_settings') as policies,                  -- 3
--     has_table_privilege('authenticated', 'public.tour_settings', 'UPDATE') as upd_open,           -- true
--     has_table_privilege('authenticated', 'public.tour_settings', 'DELETE') as del_open,           -- false
--     has_table_privilege('anon', 'public.tour_settings', 'SELECT') as anon_read,                   -- false
--     (select count(*) from pg_trigger where tgrelid = 'public.tour_settings'::regclass
--        and tgname in ('tour_settings_set_updated_at', 'tour_settings_stamp',
--                       'zzz_org_change_guard')) as triggers;                                       -- 3
begin;
set local lock_timeout = '5s';

create table if not exists public.tour_settings (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  flex_km_norm integer
    constraint tour_settings_flex_km_norm_check
    check (flex_km_norm is null or (flex_km_norm > 0 and flex_km_norm <= 2000)),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);

comment on table public.tour_settings is
  '286: настройки туров локации. flex_km_norm — примерная норма км в день для курьера без тура (план правила K аудита топлива). Строки нет — норма не задана.';

drop trigger if exists tour_settings_set_updated_at on public.tour_settings;
create trigger tour_settings_set_updated_at
  before update on public.tour_settings
  for each row execute function public.set_updated_at();

-- Кто правил — из сессии, не из запроса. Сервисный ключ (сид) сессии не имеет: null.
create or replace function public.tour_settings_stamp()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_by := public.verified_uid();
  return new;
end;
$$;
revoke all on function public.tour_settings_stamp() from public, anon, authenticated;

drop trigger if exists tour_settings_stamp on public.tour_settings;
create trigger tour_settings_stamp
  before insert or update on public.tour_settings
  for each row execute function public.tour_settings_stamp();

drop trigger if exists zzz_org_change_guard on public.tour_settings;
create trigger zzz_org_change_guard before update on public.tour_settings
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

alter table public.tour_settings enable row level security;

drop policy if exists "tour_settings select" on public.tour_settings;
create policy "tour_settings select" on public.tour_settings for select to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.module_org_ids('fleet'))
      or organization_id in (select public.module_org_ids('scheduling'))
      or organization_id in (select public.module_org_ids('fuel'))
      or organization_id in (select public.module_org_ids('hr'))));

drop policy if exists "tour_settings insert" on public.tour_settings;
create policy "tour_settings insert" on public.tour_settings for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.edit_org_ids('scheduling'))
      or organization_id in (select public.edit_org_ids('hr'))));

drop policy if exists "tour_settings update" on public.tour_settings;
create policy "tour_settings update" on public.tour_settings for update to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.edit_org_ids('scheduling'))
      or organization_id in (select public.edit_org_ids('hr'))))
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.edit_org_ids('scheduling'))
      or organization_id in (select public.edit_org_ids('hr'))));

-- Удаления нет (revoke delete): «убрать норму» — это flex_km_norm = null.
revoke all on public.tour_settings from anon, authenticated;
grant select, insert, update on public.tour_settings to authenticated;

commit;
