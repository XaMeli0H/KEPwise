-- 151. Топливо: заправки как события, выписки, станции, договорные цены, итоги счёта (фаза 1 аудита топлива, 15.09).
--
-- Зачем: учёт топлива был помесячным (fuel_entries), заправок как событий не было,
-- и ни одно правило аудита («две заправки за 6 часов», «больше бака») посчитать нельзя.
-- Выписка Hoyer — единственный источник событий; в ней нет ни пробега, ни машины,
-- ни договорной цены (только Betrag gem. Säulenpreis, брутто по колонке). Поэтому:
--   fuel_transactions — копия строки выписки + производная привязка (карта → держатель по
--     журналу передач → машина по истории закреплений) + нетто по таблице цен;
--   fuel_prices — договорная цена по периодам счёта (1–15, 16–конец), базовая или для
--     конкретной станции; fuel_invoices — итог счёта Hoyer за период для сверки.
-- Решения из спека (docs/superpowers/specs/2026-09-15-fuel-audit-design.md § 3):
--   10 — ручная привязка к машине (vehicle_override_id), страж 150 не трогаем;
--   13 — номер карты и метка уникальны среди неархивных карт;
--   14 — заведение карты с держателем пишет issued; здесь бэкфилл для существующих;
--   15 — заправку аннулируют построчно, не правят; удаление — только выписки целиком
--        и только 30 дней (функция ниже);
--   21 — уникальный ключ заправки по локальной дате из файла, не по timestamptz.
begin;
set local lock_timeout = '5s';

-- ── Карты: метка «KURIER N» и уникальность среди неархивных ─────────────────
alter table public.fuel_cards add column if not exists label text not null default '';
create unique index if not exists fuel_cards_number_active_uq
  on public.fuel_cards (organization_id, provider, card_number)
  where status <> 'archived';
create unique index if not exists fuel_cards_label_active_uq
  on public.fuel_cards (organization_id, label)
  where status <> 'archived' and label <> '';

-- Бэкфилл журнала: карта с держателем и пустым журналом получает issued датой заведения.
-- recorded_by not null — берём активного владельца компании, как в 150; если такого нет —
-- карту пропускаем и считаем пропуски в notice (стиль 150), а не роняем миграцию.
create temp table m151_candidates on commit drop as
select c.organization_id, c.id as card_id, c.current_holder_id as employee_id,
       c.created_at::date as occurred_on, o.user_id
  from public.fuel_cards c
  left join lateral (
    select m.user_id from public.organization_members m
     where m.organization_id in (select public.company_org_ids((
             select coalesce(org.parent_id, org.id) from public.organizations org where org.id = c.organization_id)))
       and m.is_active and (m.is_owner or m.module_access ->> 'admin' = 'edit')
     order by m.is_owner desc, m.created_at limit 1
  ) o on true
 where c.current_holder_id is not null
   and not exists (select 1 from public.fuel_card_handovers h where h.card_id = c.id);

do $$
declare
  v_no_author integer;
begin
  select count(*) filter (where user_id is null) into v_no_author from m151_candidates;
  if v_no_author > 0 then
    raise notice 'Миграция 151: пропущено карт без активного владельца/админа компании: %', v_no_author;
  end if;
end $$;

insert into public.fuel_card_handovers (organization_id, card_id, action, employee_id, occurred_on, note, recorded_by)
select organization_id, card_id, 'issued', employee_id, occurred_on,
       'Миграция 151: держатель при заведении, передача не записывалась', user_id
  from m151_candidates
 where user_id is not null;

-- ── Станции ──────────────────────────────────────────────────────────────────
create table public.fuel_stations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null,
  name_raw text not null,          -- как в выписке: «Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau»
  short_name text not null default '',
  address text not null default '',
  postal_code text not null default '',
  city text not null default '',
  is_partner boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, provider, name_raw)
);
create index fuel_stations_org_idx on public.fuel_stations (organization_id, provider);
create trigger set_updated_at before update on public.fuel_stations
  for each row execute function public.set_updated_at();
alter table public.fuel_stations enable row level security;
-- Политики через set-returning хелперы (116): планировщик считает подзапрос один раз на
-- запрос, а не на каждую строку, как это было бы с current_user_has_module(organization_id, …).
create policy "fuel_stations select" on public.fuel_stations for select to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.module_org_ids('fuel'))));
create policy "fuel_stations insert" on public.fuel_stations for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))));
create policy "fuel_stations update" on public.fuel_stations for update to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))))
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))));
revoke delete on public.fuel_stations from authenticated, anon;

-- ── Выписки ──────────────────────────────────────────────────────────────────
create table public.fuel_statements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null,
  file_name text not null,
  file_sha256 text not null,
  archive_path text,               -- бакет imports: <org>/fuel-statements/<id>.xlsx; null после чистки 90 дней
  period_from date not null,
  period_to date not null,
  rows_total integer not null,
  rows_new integer not null,
  rows_known integer not null,
  uploaded_by uuid not null references auth.users (id) on delete restrict,
  uploaded_at timestamptz not null default now(),
  unique (organization_id, file_sha256),
  -- Путь архива — только свой: служебная чистка 90 дней удаляет файл по этому пути ключом
  -- сервиса, и произвольная строка здесь стёрла бы чужие файлы бакета.
  constraint fuel_statements_archive_path_own check (
    archive_path is null or archive_path = organization_id::text || '/fuel-statements/' || id::text || '.xlsx')
);
create index fuel_statements_org_idx on public.fuel_statements (organization_id, uploaded_at desc);
alter table public.fuel_statements enable row level security;
create policy "fuel_statements select" on public.fuel_statements for select to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.module_org_ids('fuel'))));
create policy "fuel_statements insert" on public.fuel_statements for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))));
-- Update — только archive_path (страж ниже); delete — только функцией ниже.
create policy "fuel_statements update" on public.fuel_statements for update to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))))
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))));
revoke delete on public.fuel_statements from authenticated, anon;
create or replace function public.fuel_statements_guard_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  if row(new.id, new.organization_id, new.provider, new.file_name, new.file_sha256, new.period_from, new.period_to,
         new.rows_total, new.rows_new, new.rows_known, new.uploaded_by, new.uploaded_at)
     is distinct from
     row(old.id, old.organization_id, old.provider, old.file_name, old.file_sha256, old.period_from, old.period_to,
         old.rows_total, old.rows_new, old.rows_known, old.uploaded_by, old.uploaded_at) then
    raise exception 'fuel_statements: only archive_path is mutable' using errcode = '42501';
  end if;
  -- archive_path сессия пользователя только ставит, один раз и ровно свой путь. Обнулить нельзя:
  -- иначе политика удаления файла без ссылки дала бы стереть исходник живой выписки. Обнуляет
  -- только служебная чистка 90 дней (service_role выше).
  if new.archive_path is distinct from old.archive_path
     and (old.archive_path is not null
       or new.archive_path is distinct from new.organization_id::text || '/fuel-statements/' || new.id::text || '.xlsx') then
    raise exception 'fuel_statements: archive_path is set once to its own path' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.fuel_statements_guard_update() from public, anon, authenticated;
create trigger fuel_statements_guard_update before update on public.fuel_statements
  for each row execute function public.fuel_statements_guard_update();

-- ── Цены ─────────────────────────────────────────────────────────────────────
create table public.fuel_prices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null,
  product text not null default 'diesel' check (product in ('diesel', 'petrol', 'electric', 'adblue', 'other')),
  valid_from date not null,
  valid_to date not null check (valid_to >= valid_from),
  station_id uuid references public.fuel_stations (id) on delete cascade,  -- null = базовая
  net_price numeric(8, 4) not null check (net_price > 0),
  note text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Пересечение периодов для одной пары (продукт, станция|база) запрещено. Триггером, а не
-- exclude using gist: не тянем расширение btree_gist в облако ради одной проверки.
create or replace function public.fuel_prices_no_overlap()
returns trigger language plpgsql set search_path = public as $$
begin
  if exists (
    select 1 from public.fuel_prices p
     where p.organization_id = new.organization_id and p.provider = new.provider and p.product = new.product
       and p.station_id is not distinct from new.station_id and p.id <> new.id
       and p.valid_from <= new.valid_to and new.valid_from <= p.valid_to
  ) then
    raise exception 'fuel_prices_overlap' using errcode = '23P01';
  end if;
  return new;
end $$;
revoke all on function public.fuel_prices_no_overlap() from public, anon, authenticated;
create trigger fuel_prices_no_overlap before insert or update on public.fuel_prices
  for each row execute function public.fuel_prices_no_overlap();
create index fuel_prices_org_idx on public.fuel_prices (organization_id, provider, valid_from);
create trigger set_updated_at before update on public.fuel_prices
  for each row execute function public.set_updated_at();
alter table public.fuel_prices enable row level security;
create policy "fuel_prices select" on public.fuel_prices for select to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.module_org_ids('fuel'))));
create policy "fuel_prices write" on public.fuel_prices for all to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))))
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))));

-- ── Заправки ─────────────────────────────────────────────────────────────────
create table public.fuel_transactions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  statement_id uuid not null references public.fuel_statements (id) on delete restrict,
  provider text not null,
  card_number_raw text not null,
  card_label_raw text not null default '',
  occurred_local text not null,    -- «2026-08-20T17:16» как в файле, в поясе организации
  occurred_at timestamptz not null,
  liters numeric(8, 2) not null check (liters > 0),
  product text not null check (product in ('diesel', 'petrol', 'electric', 'adblue', 'other')),
  product_raw text not null default '',
  pump_amount_gross numeric(10, 2) not null,
  station_id uuid not null references public.fuel_stations (id) on delete restrict,
  tx_key text generated always as (provider || ':' || card_number_raw || ':' || occurred_local || ':' || liters::text) stored,
  -- Привязка на момент заправки (производная, пересчитывается).
  card_id uuid references public.fuel_cards (id) on delete set null,
  employee_id uuid references public.employees (id) on delete set null,
  vehicle_id uuid references public.vehicles (id) on delete set null,
  resolution text not null default 'no_card'
    check (resolution in ('resolved', 'no_card', 'no_holder', 'no_vehicle', 'override')),
  resolved_at timestamptz,
  -- Ручная привязка (решение 10).
  vehicle_override_id uuid references public.vehicles (id) on delete set null,
  override_note text not null default '',
  override_by uuid references auth.users (id) on delete set null,
  override_at timestamptz,
  -- Цена (производная).
  price_id uuid references public.fuel_prices (id) on delete set null,
  net_price numeric(8, 4),
  net_amount numeric(10, 2),
  -- Аннулирование (решение 15): строка вне сумм и правил, снять нельзя.
  voided_at timestamptz,
  voided_by uuid references auth.users (id) on delete set null,
  void_reason text not null default '',
  created_at timestamptz not null default now(),
  unique (organization_id, tx_key)
);
create index fuel_transactions_org_time_idx on public.fuel_transactions (organization_id, occurred_at desc);
create index fuel_transactions_org_vehicle_idx on public.fuel_transactions (organization_id, vehicle_id, occurred_at);
create index fuel_transactions_org_card_idx on public.fuel_transactions (organization_id, card_id, occurred_at);
create index fuel_transactions_statement_idx on public.fuel_transactions (statement_id);
alter table public.fuel_transactions enable row level security;
create policy "fuel_transactions select" on public.fuel_transactions for select to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.module_org_ids('fuel'))));
create policy "fuel_transactions insert" on public.fuel_transactions for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))));
create policy "fuel_transactions update" on public.fuel_transactions for update to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))))
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))));
revoke delete on public.fuel_transactions from authenticated, anon;

-- Страж update: строка — копия документа провайдера. Сессия пользователя меняет только
-- привязку, цену, ручную привязку и аннулирование; аннулирование не снимается.
create or replace function public.fuel_transactions_guard_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  if new.id is distinct from old.id or new.organization_id is distinct from old.organization_id
     or new.statement_id is distinct from old.statement_id or new.provider is distinct from old.provider
     or new.card_number_raw is distinct from old.card_number_raw or new.card_label_raw is distinct from old.card_label_raw
     or new.occurred_local is distinct from old.occurred_local or new.occurred_at is distinct from old.occurred_at
     or new.liters is distinct from old.liters or new.product is distinct from old.product
     or new.product_raw is distinct from old.product_raw or new.pump_amount_gross is distinct from old.pump_amount_gross
     or new.station_id is distinct from old.station_id or new.created_at is distinct from old.created_at then
    raise exception 'fuel_transactions: statement fields are immutable' using errcode = '42501';
  end if;
  if old.voided_at is not null and (new.voided_at is distinct from old.voided_at
     or new.voided_by is distinct from old.voided_by or new.void_reason is distinct from old.void_reason) then
    raise exception 'fuel_transactions: void cannot be undone' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.fuel_transactions_guard_update() from public, anon, authenticated;
create trigger fuel_transactions_guard_update before update on public.fuel_transactions
  for each row execute function public.fuel_transactions_guard_update();

-- ── Итоги счёта ───────────────────────────────────────────────────────────────
create table public.fuel_invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  provider text not null,
  period_from date not null,
  period_to date not null check (period_to >= period_from),
  invoice_no text not null default '',
  net_total numeric(10, 2) not null,
  gross_total numeric(10, 2),
  note text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, provider, period_from, period_to)
);
create index fuel_invoices_org_idx on public.fuel_invoices (organization_id, period_from desc);
create trigger set_updated_at before update on public.fuel_invoices
  for each row execute function public.set_updated_at();
alter table public.fuel_invoices enable row level security;
create policy "fuel_invoices select" on public.fuel_invoices for select to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.module_org_ids('fuel'))));
create policy "fuel_invoices write" on public.fuel_invoices for all to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))))
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))));

-- ── Удаление выписки: 30 дней, только её новые строки ────────────────────────
-- Проверка «нет находок проверено/объяснено» добавится в фазе 3 через create or replace.
create or replace function public.delete_fuel_statement(p_statement uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_org uuid; v_uploaded timestamptz; v_deleted integer;
begin
  select organization_id, uploaded_at into v_org, v_uploaded from public.fuel_statements where id = p_statement;
  if v_org is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not public.current_user_can_edit_module(v_org, 'fuel') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_uploaded < now() - interval '30 days' then
    raise exception 'statement_too_old' using errcode = '22023';
  end if;
  delete from public.fuel_transactions where statement_id = p_statement;
  get diagnostics v_deleted = row_count;
  delete from public.fuel_statements where id = p_statement;
  return v_deleted;
end $$;
revoke all on function public.delete_fuel_statement(uuid) from public, anon;
grant execute on function public.delete_fuel_statement(uuid) to authenticated;

-- ── Файлы выписок в бакете imports ────────────────────────────────────────────
-- Путь: <org_id>/fuel-statements/<statement_id>.xlsx. Политики 106 пускают только листы
-- импорта (can_use_import_sheet), и «fuel-statements» там не лист — без своих политик
-- загрузка молча отказывала бы. Политики разрешающие, складываются с политиками 106.
-- Чтение — у кого есть модуль fuel; запись — у кого право правки fuel.
-- Удаление — только файла, на который уже не ссылается ни одна выписка: сначала
-- delete_fuel_statement (30 дней), потом файл. Исходник живой выписки человеку не удалить —
-- он улика; по сроку 90 дней файлы убирает ночной крон служебным ключом.
drop policy if exists "fuel statements read files" on storage.objects;
create policy "fuel statements read files" on storage.objects for select to authenticated
  using (bucket_id = 'imports'
    and (storage.foldername(name))[2] = 'fuel-statements'
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and (public.try_cast_uuid((storage.foldername(name))[1]) in (select public.admin_org_ids())
      or public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('fuel'))));
drop policy if exists "fuel statements upload files" on storage.objects;
-- Загрузка — только ровно <org>/fuel-statements/<id>.xlsx существующей выписки этой организации,
-- у которой архива ещё нет: произвольное имя в папке не положить.
create policy "fuel statements upload files" on storage.objects for insert to authenticated
  with check (bucket_id = 'imports'
    and (storage.foldername(name))[2] = 'fuel-statements'
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and (public.try_cast_uuid((storage.foldername(name))[1]) in (select public.admin_org_ids())
      or public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('fuel')))
    and exists (select 1 from public.fuel_statements s
      where s.id = public.try_cast_uuid(split_part(storage.filename(name), '.', 1))
        and s.archive_path is null
        and name = s.organization_id::text || '/fuel-statements/' || s.id::text || '.xlsx'));
drop policy if exists "fuel statements delete files" on storage.objects;
create policy "fuel statements delete files" on storage.objects for delete to authenticated
  using (bucket_id = 'imports'
    and (storage.foldername(name))[2] = 'fuel-statements'
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and (public.try_cast_uuid((storage.foldername(name))[1]) in (select public.admin_org_ids())
      or public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('fuel')))
    and not exists (select 1 from public.fuel_statements s where s.archive_path = storage.objects.name));

commit;
