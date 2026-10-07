-- 235. «Инвентарь»: QR-наклейки на ленту Brother P-touch — код вещи, профили
-- принтеров фирмы, разрешение кода и сброс отметки «наклеены».
--
-- Зачем: в QR лежит `https://kepwise.de/i/<uuid>` — 57 знаков, QR версии 4. На
-- ленте 9 мм при 180 dpi это 1 точка на модуль, и камера код не читает. Короткая
-- ссылка `HTTPS://KEPWISE.DE/I/7KM2QX9A` (заглавными — алфавитно-цифровой режим)
-- даёт версию 2 и 2 точки на модуль. Ещё фирме нужен профиль принтера (модель,
-- лента), чтобы все печатали одинаково. Спек:
-- docs/superpowers/specs/2026-10-07-ptouch-labels-design.md, § 4, 5, 11, 15.
-- Номера 232–234 заняты «Рабочим временем» (параллельная работа 07.10).
--
-- Решения (владелец 07.10, прогулка 07.10):
--   • `inventory_items.qr_code` — 8 знаков из 23456789ABCDEFGHJKLMNPQRSTUVWXYZ
--     (без 0/O и 1/I), уникален на всю базу: из QR фирма не видна. Код ставит
--     триггер при вставке и ВСЕГДА перезаписывает присланное значение — иначе код
--     можно выбрать самому, а ошибка уникальности выдала бы, что такой код есть у
--     чужой фирмы. Касается всех путей: форма, импорт, добавление при обходе, сиды.
--     Неизменен (страж `item_qr_code_immutable`): наклейка живёт годами. В
--     столбцовое право UPDATE клиента колонка не входит;
--   • ВОССТАНОВЛЕНИЕ ИЗ БЭКАПА (COPY / pg_restore --data-only) идёт вставкой, и
--     триггер вставки переписал бы коды всех вещей — наклеенные ленты перестали бы
--     открываться. Поэтому сеанс восстановления обязан выполнить
--     `set kepwise.inventory_restore = 'on'` до загрузки данных: под этим флагом
--     триггер оставляет пришедший код, если он правильной формы (8 знаков
--     алфавита); иначе выдаёт новый, как обычно. Клиент флаг поставить не может:
--     PostgREST не даёт выполнять SET, а set_config из pg_catalog через /rpc не
--     вызвать (то же допущение держит `kepwise.inventory_rpc` с 223);
--   • существующие вещи заполняются БЕЗ UPDATE: колонка добавляется с волатильным
--     умолчанием, PostgreSQL переписывает таблицу и считает умолчание на каждую
--     строку, не вызывая UPDATE-триггеров. UPDATE отказал бы на списанных вещах
--     (страж 223 `item_disposed`), а `set_updated_at` сдвинул бы «изменено» у всех.
--     Затем умолчание снимается: дальше код ставит только триггер;
--   • смена НОМЕРА у вещи с отметкой «наклеены» сбрасывает отметку (§ 15 п. 1,
--     уточнение контроллера 07.10): номер на ленте печатается всегда, и он устарел —
--     вещь сама уходит «к печати». Смена названия отметку НЕ сбрасывает: название
--     на ленте — галочка профиля (по умолчанию выключена), и база не знает, каким
--     профилем печатали; сбрасывать его у всех значило бы гонять в «к печати» вещи
--     с верной наклейкой. Если человек в той же правке ставит отметку сам — его
--     значение остаётся. Журнал 223 запишет сброс в `edited` вместе с правкой;
--   • `inventory_label_profiles` — профиль принтера на ФИРМУ (головная
--     организация, как топливо в 230). Права уровня компании:
--     `inventory_read_company_ids()` / `inventory_edit_company_ids()` — компании,
--     где у человека «Инвентарь» view/edit (или владелец/админ) хотя бы в одной
--     локации; провайдер — только в сеансе поддержки; «кто я» — verified_uid()
--     (197). Удаление разрешено: истории у профиля нет, что напечатано — пишет
--     журнал выгрузки снимком. Права выписаны явно (без DELETE удаление молча
--     вернуло бы ноль строк); вставка и правка — только смысловых колонок, id,
--     автор и даты ставит база. Модель и годность ленты для модели проверяет код:
--     каталог растёт, база держит только длину и список лент;
--   • `inventory_resolve_code(text)` — то же, что `inventory_resolve_item` (224),
--     плюс `item_id` только при `can_open`; `no_right` и «нет такой» — без id,
--     «нет» и «чужая фирма» по-прежнему не различаются. Старые uuid-наклейки
--     работают через `inventory_resolve_item`, как раньше.
--
-- Модуль доступа: 'inventory'.
--
-- Проверка после применения (облако):
--   select
--    exists (select 1 from information_schema.columns where table_schema = 'public'
--       and table_name = 'inventory_items' and column_name = 'qr_code'
--       and is_nullable = 'NO') as qr_col,                                                       -- true
--    (select count(*) from public.inventory_items where qr_code is null) as qr_nulls,           -- 0
--    (select count(*) - count(distinct qr_code) from public.inventory_items) as qr_dupes,       -- 0
--    exists (select 1 from information_schema.columns where table_schema = 'public'
--       and table_name = 'inventory_items' and column_name = 'qr_code'
--       and column_default is null) as qr_no_default,                                             -- true
--    (select count(*) from pg_trigger where tgrelid = 'public.inventory_items'::regclass
--       and tgname in ('inventory_items_qr_code', 'inventory_items_qr_code_guard',
--                      'inventory_items_label_stale')) as qr_trg,                                 -- 3
--    to_regclass('public.inventory_label_profiles') is not null
--      and exists (select 1 from pg_class where oid = to_regclass('public.inventory_label_profiles')
--       and relrowsecurity) as profiles_table,                                                    -- true
--    (select count(*) from pg_policies where schemaname = 'public'
--       and tablename = 'inventory_label_profiles') as prof_pol,                                  -- 4
--    has_table_privilege('authenticated', 'public.inventory_label_profiles', 'DELETE') as prof_del, -- true
--    has_column_privilege('authenticated', 'public.inventory_items', 'qr_code', 'UPDATE') as qr_upd, -- false
--    has_function_privilege('anon', 'public.inventory_resolve_code(text)', 'EXECUTE') as resolve_code_anon; -- false

begin;
set local lock_timeout = '5s';

-- ═══ 1. Код вещи ═════════════════════════════════════════════════════════════
-- 1.1 Генератор: 8 знаков из 32 (256 делится на 32 — выбор равномерный).
-- pgcrypto в Supabase живёт в схеме extensions.
create or replace function public.inventory_new_qr_code()
returns text
language plpgsql
volatile
set search_path = public, pg_temp
as $$
declare
  c_alphabet constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  v_bytes bytea := extensions.gen_random_bytes(8);
  v_code text := '';
begin
  for i in 0..7 loop
    v_code := v_code || substr(c_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;
  return v_code;
end;
$$;

revoke all on function public.inventory_new_qr_code() from public, anon, authenticated;

-- 1.2 Колонка с волатильным умолчанием: перезапись таблицы заполняет строки без
-- UPDATE-триггеров (стражи 223 и set_updated_at не срабатывают).
alter table public.inventory_items
  add column if not exists qr_code text default public.inventory_new_qr_code();

-- 1.3 Обязательна, уникальна на всю базу; умолчание больше не нужно.
alter table public.inventory_items alter column qr_code set not null;
create unique index if not exists inventory_items_qr_code_key
  on public.inventory_items (qr_code);
alter table public.inventory_items alter column qr_code drop default;

comment on column public.inventory_items.qr_code is
  '235: код вещи в короткой ссылке QR (/I/<код>). Ставит триггер при вставке (присланное значение игнорируется), уникален на всю базу, не меняется.';

-- 1.4 Вставка: код всегда новый. Видит коды всех фирм мимо RLS (definer):
-- иначе проверка на повтор пропускала бы чужие коды. Исключение — восстановление
-- из бэкапа под флагом kepwise.inventory_restore (см. шапку): пришедший код
-- правильной формы остаётся (повтор поймает уникальный индекс).
create or replace function public.inventory_items_qr_code()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text;
begin
  if coalesce(current_setting('kepwise.inventory_restore', true), '') = 'on'
     and new.qr_code ~ '^[2-9A-HJ-NP-Z]{8}$' then
    return new;
  end if;
  for attempt in 1..5 loop
    v_code := public.inventory_new_qr_code();
    if not exists (select 1 from public.inventory_items i where i.qr_code = v_code) then
      new.qr_code := v_code;
      return new;
    end if;
  end loop;
  raise exception 'item_qr_code_exhausted' using errcode = 'P0001';
end;
$$;

revoke all on function public.inventory_items_qr_code() from public, anon, authenticated;

drop trigger if exists inventory_items_qr_code on public.inventory_items;
create trigger inventory_items_qr_code
  before insert on public.inventory_items
  for each row execute function public.inventory_items_qr_code();

-- 1.5 Страж неизменности — для всех, включая служебный ключ.
create or replace function public.inventory_items_qr_code_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.qr_code is distinct from old.qr_code then
    raise exception 'item_qr_code_immutable' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.inventory_items_qr_code_guard() from public, anon, authenticated;

drop trigger if exists inventory_items_qr_code_guard on public.inventory_items;
create trigger inventory_items_qr_code_guard
  before update on public.inventory_items
  for each row when (new.qr_code is distinct from old.qr_code)
  execute function public.inventory_items_qr_code_guard();

-- 1.6 В `grant update (…)` 223 колонка не входит — клиент её не правит.

-- ═══ 2. Сброс отметки «наклеены» при смене номера ═══════════════════════════
-- Только номер: название печатается лишь по галочке профиля (см. шапку).
-- Порядок BEFORE UPDATE (алфавит): inventory_items_guard (обрезает номер) →
-- inventory_items_label_stale → inventory_items_qr_code_guard →
-- inventory_items_set_updated_at → zzz_org_change_guard. Сравниваем уже
-- обрезанный номер, поэтому пробелы по краям отметку не сбрасывают.
create or replace function public.inventory_items_label_stale()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.label_applied_at is not null
     and new.label_applied_at is not distinct from old.label_applied_at
     and new.inventory_number is distinct from old.inventory_number then
    new.label_applied_at := null;
  end if;
  return new;
end;
$$;

revoke all on function public.inventory_items_label_stale() from public, anon, authenticated;

drop trigger if exists inventory_items_label_stale on public.inventory_items;
create trigger inventory_items_label_stale
  before update on public.inventory_items
  for each row execute function public.inventory_items_label_stale();

-- ═══ 3. Хелперы уровня компании (по образцу fuel_*_company_ids, 230) ═════════
create or replace function public.inventory_read_company_ids()
returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(o.parent_id, o.id)
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
   where m.user_id = public.verified_uid() and m.is_active
     and (m.is_owner or (m.module_access ->> 'admin') = 'edit'
          or (m.module_access ->> 'inventory') in ('view', 'edit'))
  union
  select coalesce(o.parent_id, o.id)
    from public.platform_support_sessions s
    join public.organizations o on o.id = s.organization_id
   where public.is_platform_admin()
     and s.admin_user_id = public.verified_uid() and s.ended_at is null and s.expires_at > now();
$$;

create or replace function public.inventory_edit_company_ids()
returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(o.parent_id, o.id)
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
   where m.user_id = public.verified_uid() and m.is_active
     and (m.is_owner or (m.module_access ->> 'admin') = 'edit'
          or (m.module_access ->> 'inventory') = 'edit')
  union
  select coalesce(o.parent_id, o.id)
    from public.platform_support_sessions s
    join public.organizations o on o.id = s.organization_id
   where public.is_platform_admin()
     and s.admin_user_id = public.verified_uid() and s.ended_at is null and s.expires_at > now();
$$;

revoke all on function public.inventory_read_company_ids() from public, anon;
revoke all on function public.inventory_edit_company_ids() from public, anon;
grant execute on function public.inventory_read_company_ids() to authenticated;
grant execute on function public.inventory_edit_company_ids() to authenticated;

-- ═══ 4. Профили принтеров фирмы ══════════════════════════════════════════════
create table if not exists public.inventory_label_profiles (
  id uuid primary key default gen_random_uuid(),
  -- Головная организация (фирма): профиль общий для всех локаций.
  organization_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  -- Ключ каталога src/lib/inventory/ptouch-models.ts; наличие модели проверяет код.
  model text not null check (char_length(btrim(model)) between 1 and 40),
  -- Годность ленты для модели проверяет код (36 мм — только 360 dpi).
  tape_mm numeric(4, 1) not null check (tape_mm in (3.5, 6, 9, 12, 18, 24, 36)),
  show_name boolean not null default false,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.inventory_label_profiles is
  '235: профиль принтера P-touch фирмы (головная организация): модель, лента, печатать ли название. Удаляется без истории — что напечатано, пишет журнал выгрузки снимком.';

-- Два «Büro» в списке неразличимы — и «Büro» с «Büro » тоже. Индекс с
-- organization_id первым служит и выборке фирмы.
create unique index if not exists inventory_label_profiles_name_key
  on public.inventory_label_profiles (organization_id, lower(btrim(name)));

drop trigger if exists inventory_label_profiles_set_updated_at on public.inventory_label_profiles;
create trigger inventory_label_profiles_set_updated_at
  before update on public.inventory_label_profiles
  for each row execute function public.set_updated_at();

drop trigger if exists zzz_org_change_guard on public.inventory_label_profiles;
create trigger zzz_org_change_guard before update on public.inventory_label_profiles
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

alter table public.inventory_label_profiles enable row level security;

-- Чтение — «Инвентарь» в любой локации фирмы; запись и удаление — правка.
-- Хелперы отдают только головные id; явная проверка головы — второй замок.
-- exists, а не скалярный подзапрос: невидимая строка организаций даёт false, а
-- не NULL «is null». Голову видит и участник одной только локации-депо
-- (политика organizations, 128: member_head_org_ids).
drop policy if exists "inventory can read label profiles" on public.inventory_label_profiles;
create policy "inventory can read label profiles"
  on public.inventory_label_profiles for select to authenticated
  using (organization_id in (select public.inventory_read_company_ids()));

drop policy if exists "inventory can insert label profiles" on public.inventory_label_profiles;
create policy "inventory can insert label profiles"
  on public.inventory_label_profiles for insert to authenticated
  with check (organization_id in (select public.inventory_edit_company_ids())
    and exists (select 1 from public.organizations o
                 where o.id = inventory_label_profiles.organization_id and o.parent_id is null));

drop policy if exists "inventory can update label profiles" on public.inventory_label_profiles;
create policy "inventory can update label profiles"
  on public.inventory_label_profiles for update to authenticated
  using (organization_id in (select public.inventory_edit_company_ids()))
  with check (organization_id in (select public.inventory_edit_company_ids())
    and exists (select 1 from public.organizations o
                 where o.id = inventory_label_profiles.organization_id and o.parent_id is null));

drop policy if exists "inventory can delete label profiles" on public.inventory_label_profiles;
create policy "inventory can delete label profiles"
  on public.inventory_label_profiles for delete to authenticated
  using (organization_id in (select public.inventory_edit_company_ids()));

revoke all on public.inventory_label_profiles from anon, authenticated;
-- Вставка — только смысловых колонок: автор (default auth.uid()) и даты не подделать.
grant select, delete on public.inventory_label_profiles to authenticated;
grant insert (organization_id, name, model, tape_mm, show_name)
  on public.inventory_label_profiles to authenticated;
grant update (name, model, tape_mm, show_name) on public.inventory_label_profiles to authenticated;

-- ═══ 5. Разрешение кода с наклейки (/i/<код>) ════════════════════════════════
-- Ответ — как у inventory_resolve_item (224); item_id — только тому, кто вещь
-- откроет. Остальным id не нужен, и по нему нельзя ничего выяснить.
create or replace function public.inventory_resolve_code(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := upper(btrim(p_code));
  v_id uuid;
  v_res jsonb;
begin
  if v_code is null or v_code !~ '^[2-9A-HJ-NP-Z]{8}$' or public.verified_uid() is null then
    return null;
  end if;
  select i.id into v_id from public.inventory_items i where i.qr_code = v_code;
  if v_id is null then
    return null;
  end if;
  v_res := public.inventory_resolve_item(v_id);
  if coalesce((v_res ->> 'can_open')::boolean, false) then
    return v_res || jsonb_build_object('item_id', v_id);
  end if;
  return v_res;
end;
$$;

revoke all on function public.inventory_resolve_code(text) from public, anon;
grant execute on function public.inventory_resolve_code(text) to authenticated;

commit;
