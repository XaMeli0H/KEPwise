-- 231. Топливо: одна АЗС — одна станция (часть C спека 2026-10-06-fuel-company-wide-design.md).
--
-- Зачем (скрины BRO LOGISTIK 06.10). Одна заправка заведена 2–3 раза: выписка Excel и счёт
-- PDF пишут её по-разному — «Hoyer Automatenstation - Am Golfplatz, 14979 Großbeeren» и
-- «Großbeeren»; «Berlin, Barnetstr. 67a (AP)» и «Berlin, Barnetstraße 67a»; «… Damm 445/4»
-- (обрезано) и «… Damm 445/447». Справочник, цены по станции и аналитика по АЗС делились
-- на дубли, станционная цена не находила заправки «второго написания».
--
-- Решения (спек, часть C; решение владельца 5 — объединяет миграция, и то же правило
-- применяется при каждой загрузке):
--   1. Дубль не удаляется: `fuel_stations.merged_into` указывает на станцию, которая
--      осталась. Название дубля становится ПСЕВДОНИМОМ: уникальность (организация,
--      провайдер, name_raw) прежняя, и следующий файл с тем же написанием находит строку
--      дубля, а по `merged_into` — нужную станцию. В списках дубли скрыты (код). Цепочек
--      нет: дубль всегда указывает на станцию без `merged_into`.
--   2. Ключ станции — `fuel_station_key(name_raw)`: город и улица с номером дома после
--      нормализации. Два формата Hoyer: выписка «<сеть> - <улица>, <индекс> <город>» и
--      счёт «<город>, <улица>» (иногда только «<город>»), с хвостом «(AP)» или его
--      обрывком. Регистр, пробелы, ß/умлауты, «Straße» = «Str.» = «str»; номер дома —
--      первое число, за которым нет точки (порядковое «17. Juni» — не номер), с буквой:
--      «445/4» и «445/447» → «445», «67a» = «67 a».
--   3. Правило «одна станция» (`fuel_merge_stations`), в пределах провайдера:
--        а) та же улица с номером и совместимый город (равны или один — начало другого
--           до пробела/дефиса: «Blankenfelde» ~ «Blankenfelde-Mahlow», «Sperenberg» ~
--           «Sperenberg am Mellensee») — одна станция;
--        а2) улица БЕЗ номера сливается с ЕДИНСТВЕННОЙ группой той же улицы и города;
--        б) название из одного города («Großbeeren», «Wildau») сливается с ЕДИНСТВЕННОЙ
--           группой этого города; ноль или несколько кандидатов — не сливаем (точность
--           важнее: в Берлине АЗС много).
--      Остаётся самая заполненная запись: адрес и индекс, затем короткое имя, затем более
--      ранняя. Пустые поля оставшейся (короткое имя, адрес, индекс, город, «партнёр»)
--      дополняются из дублей — то, что человек вписал в дубль, не пропадает.
--   4. Заправки и цены переезжают на оставшуюся. Цена дубля, чей период пересекает цену
--      оставшейся станции того же продукта, снимается снимком в audit_log
--      (`price_dropped_station_merge`) — как при переносе 230; заправки получают
--      покрывающую цену оставшейся станции. Каждое слияние — строка журнала
--      (`station_merged`).
--   5. Страж заправок (151/168) запрещает сессии человека менять `station_id`: заправка —
--      копия документа. Слияние зовут из кода человека (после загрузки), а security definer
--      роль в claims не меняет. Поэтому — узкий флаг транзакции `kepwise.fuel_station_merge`
--      (как `kepwise.invoice_rollback`, 168): из PostgREST `set_config` недостижим, ставит
--      его только `fuel_merge_stations`, и он открывает РОВНО `station_id` — остальные
--      поля стража прежние. Тело стража — из 168 дословно плюс это исключение.
--   6. `merged_into` ставит только слияние (страж `fuel_stations_merged_into_guard`), и
--      только на станцию той же организации и провайдера, которая сама не дубль.
--   7. Страховка от забытого псевдонима в коде: новая заправка или цена, записанная на
--      станцию-дубль, переписывается на оставшуюся триггером (`fuel_station_follow_merge`).
--   8. В конце — слияние по всем компаниям, у которых есть станции.
--
-- Права: `fuel_merge_stations` — у кого `fuel: edit` хотя бы в одной локации компании
-- (230, `fuel_edit_company_ids`), служебный ключ и сама миграция (без JWT). Модуль 'fuel'.
begin;
set local lock_timeout = '5s';

-- ── 1. Колонка псевдонима ─────────────────────────────────────────────────────
alter table public.fuel_stations
  add column if not exists merged_into uuid references public.fuel_stations (id) on delete restrict;
alter table public.fuel_stations drop constraint if exists fuel_stations_merged_into_not_self;
alter table public.fuel_stations
  add constraint fuel_stations_merged_into_not_self check (merged_into is null or merged_into <> id);
create index if not exists fuel_stations_merged_into_idx
  on public.fuel_stations (organization_id, merged_into) where merged_into is not null;
-- Слияние ищет строки по станции и по псевдониму, а удаление станции/цены проверяет внешние
-- ключи по этим колонкам: без индексов каждый слитый дубль — полный перебор всех заправок.
create index if not exists fuel_stations_merged_into_only_idx
  on public.fuel_stations (merged_into) where merged_into is not null;
create index if not exists fuel_transactions_station_idx on public.fuel_transactions (station_id);
create index if not exists fuel_transactions_price_idx on public.fuel_transactions (price_id) where price_id is not null;
create index if not exists fuel_prices_station_idx on public.fuel_prices (station_id) where station_id is not null;
comment on column public.fuel_stations.merged_into is
  'Станция-дубль: заправки и цены перенесены на эту станцию, а name_raw дубля — псевдоним для следующих загрузок (231). Без цепочек.';

-- ── 2. Ключ станции ───────────────────────────────────────────────────────────
create or replace function public.fuel_station_key(
  p_name text,
  out city_norm text,
  out street_norm text,
  out street_name_norm text
)
language plpgsql immutable set search_path = public as $fn$
declare
  s text;
  m text[];
  v_city text := '';
  v_street text := '';
  v_num text[];
begin
  s := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  -- Хвостовая скобка, целая или обрезанная: «(AP)», «(A».
  s := regexp_replace(s, '\s*\([^()]*\)?\s*$', '');
  -- Выписка: «<сеть> - <улица>, <индекс> <город>».
  m := regexp_match(s, '^(.*?)\s+-\s+(.*?),\s*(\d{5})\s+(.+)$');
  if m is not null then
    v_street := m[2];
    v_city := m[4];
  elsif position(',' in s) > 0 then
    -- Счёт: «<город>, <улица>».
    v_city := split_part(s, ',', 1);
    v_street := substr(s, position(',' in s) + 1);
  else
    -- Счёт: только город.
    v_city := s;
  end if;

  v_city := lower(v_city);
  v_city := replace(replace(replace(replace(v_city, 'ß', 'ss'), 'ä', 'ae'), 'ö', 'oe'), 'ü', 'ue');
  v_city := btrim(regexp_replace(regexp_replace(btrim(v_city), '^\d{5}\s+', ''), '\s+', ' ', 'g'));

  v_street := lower(v_street);
  v_street := replace(replace(replace(replace(v_street, 'ß', 'ss'), 'ä', 'ae'), 'ö', 'oe'), 'ü', 'ue');
  v_street := regexp_replace(v_street, 'strasse\M', 'str', 'g');
  v_street := regexp_replace(v_street, 'str\.', 'str', 'g');
  -- Номер дома — первое число, за которым нет ни цифры, ни точки; буква — сразу после.
  v_num := regexp_match(v_street, '^(.*?)(\d+)(?![\d.])');
  if v_num is null then
    street_name_norm := regexp_replace(v_street, '[^a-z]', '', 'g');
    street_norm := street_name_norm;
  else
    street_name_norm := regexp_replace(v_num[1], '[^a-z]', '', 'g');
    street_norm := street_name_norm || v_num[2]
      || coalesce(substring(substr(v_street, length(v_num[1]) + length(v_num[2]) + 1)
                            from '^\s*([a-z])(?![a-z0-9])'), '');
  end if;
  city_norm := v_city;
end;
$fn$;
revoke all on function public.fuel_station_key(text) from public, anon;
grant execute on function public.fuel_station_key(text) to authenticated, service_role;

-- Совместимость городов: равны, или один — начало другого до пробела или дефиса.
create or replace function public.fuel_station_cities_match(a text, b text)
returns boolean language sql immutable set search_path = public as $fn$
  select coalesce(a, '') <> '' and coalesce(b, '') <> ''
     and (a = b
          -- Сравнение началом строки, а не LIKE: «%» и «_» в названии города — буквы, не шаблон.
          or left(b, length(a) + 1) in (a || ' ', a || '-')
          or left(a, length(b) + 1) in (b || ' ', b || '-'));
$fn$;
revoke all on function public.fuel_station_cities_match(text, text) from public, anon;
grant execute on function public.fuel_station_cities_match(text, text) to authenticated, service_role;

-- ── 3. Страж заправок: узкое исключение для station_id ───────────────────────
-- Тело — из 168 дословно; добавлено одно условие, помеченное «231».
create or replace function public.fuel_transactions_guard_update()
returns trigger language plpgsql set search_path = public as $fn$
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
     -- 231: станцию меняет только слияние дублей (fuel_merge_stations) под своим флагом.
     or (new.station_id is distinct from old.station_id
         and current_setting('kepwise.fuel_station_merge', true) is distinct from 'on')
     or new.created_at is distinct from old.created_at then
    raise exception 'fuel_transactions: statement fields are immutable' using errcode = '42501';
  end if;
  -- Два исключения, оба — локальные флаги транзакции, недостижимые из PostgREST:
  --   kepwise.invoice_rollback — откат счёта (delete_fuel_invoice) снимает
  --     подтверждение со строк выписки;
  --   kepwise.org_delete (164) — удаление фирмы целиком.
  if current_setting('kepwise.invoice_rollback', true) is distinct from 'on'
     and current_setting('kepwise.org_delete', true) is distinct from 'on'
     and ((old.doc_statement_id is not null and new.doc_statement_id is distinct from old.doc_statement_id)
       or (old.doc_net_price is not null and new.doc_net_price is distinct from old.doc_net_price)
       or (old.doc_net_amount is not null and new.doc_net_amount is distinct from old.doc_net_amount)
       or (old.doc_gross_amount is not null and new.doc_gross_amount is distinct from old.doc_gross_amount)
       or (old.doc_vat_rate is not null and new.doc_vat_rate is distinct from old.doc_vat_rate)) then
    raise exception 'fuel_transactions: invoice amounts are written once' using errcode = '42501';
  end if;
  if old.voided_at is not null and (new.voided_at is distinct from old.voided_at
     or new.voided_by is distinct from old.voided_by or new.void_reason is distinct from old.void_reason) then
    raise exception 'fuel_transactions: void cannot be undone' using errcode = '42501';
  end if;
  return new;
end;
$fn$;
revoke all on function public.fuel_transactions_guard_update() from public, anon, authenticated;

-- ── 4. merged_into — только слиянием и только на «живую» станцию той же фирмы ─
create or replace function public.fuel_stations_merged_into_guard()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  if (tg_op = 'INSERT' and new.merged_into is not null)
     or (tg_op = 'UPDATE' and new.merged_into is distinct from old.merged_into) then
    if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') <> 'service_role'
       and current_setting('kepwise.fuel_station_merge', true) is distinct from 'on' then
      raise exception 'fuel_station_merged_into_by_merge_only' using errcode = '42501';
    end if;
  end if;
  if new.merged_into is not null and not exists (
       select 1 from public.fuel_stations c
        where c.id = new.merged_into and c.organization_id = new.organization_id
          and c.provider = new.provider and c.merged_into is null) then
    raise exception 'fuel_station_merge_target' using errcode = '23514';
  end if;
  return new;
end;
$fn$;
revoke all on function public.fuel_stations_merged_into_guard() from public, anon, authenticated;
drop trigger if exists fuel_stations_merged_into_guard on public.fuel_stations;
create trigger fuel_stations_merged_into_guard
  before insert or update of merged_into, organization_id, provider on public.fuel_stations
  for each row execute function public.fuel_stations_merged_into_guard();

-- ── 5. Новая строка на станцию-дубль едет на оставшуюся ──────────────────────
create or replace function public.fuel_station_follow_merge()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  v_into uuid;
begin
  if new.station_id is not null then
    select s.merged_into into v_into from public.fuel_stations s where s.id = new.station_id;
    if v_into is not null then
      new.station_id := v_into;
    end if;
  end if;
  return new;
end;
$fn$;
revoke all on function public.fuel_station_follow_merge() from public, anon, authenticated;
-- Имя с «a_»: триггеры BEFORE идут по алфавиту, и проверка пересечения цен (151) должна
-- видеть уже переписанную станцию.
drop trigger if exists a_fuel_station_follow_merge on public.fuel_transactions;
create trigger a_fuel_station_follow_merge
  before insert or update of station_id on public.fuel_transactions
  for each row execute function public.fuel_station_follow_merge();
drop trigger if exists a_fuel_station_follow_merge on public.fuel_prices;
create trigger a_fuel_station_follow_merge
  before insert or update of station_id on public.fuel_prices
  for each row execute function public.fuel_station_follow_merge();

-- ── 6. Слияние дублей компании ───────────────────────────────────────────────
create or replace function public.fuel_merge_stations(p_company uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_trusted boolean := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role';
  a_id uuid[]; a_prov text[]; a_city text[]; a_street text[]; a_sname text[];
  lbl integer[];
  n integer;
  i integer; j integer; k integer;
  v_old integer; v_new integer;
  v_cand integer[];
  v_canon integer;
  v_dup uuid; v_into uuid;
  p record;
  v_keep uuid;
  v_tx_ids jsonb; v_price_ids jsonb;
  v_merged integer := 0;
begin
  if p_company is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if not v_trusted and not (p_company in (select public.fuel_edit_company_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.organizations o where o.id = p_company and o.parent_id is null) then
    raise exception 'not_a_company' using errcode = 'P0002';
  end if;
  -- Две загрузки одной фирмы одновременно не должны сливать одно и то же навстречу.
  perform pg_advisory_xact_lock(hashtext('fuel_merge_stations:' || p_company::text));

  -- Порядок загрузки = порядок предпочтения: внутри провайдера первой идёт самая
  -- заполненная станция, она и становится оставшейся в своей группе.
  select array_agg(x.id order by x.provider, x.full desc, x.named desc, x.created_at, x.id),
         array_agg(x.provider order by x.provider, x.full desc, x.named desc, x.created_at, x.id),
         array_agg(x.city_norm order by x.provider, x.full desc, x.named desc, x.created_at, x.id),
         array_agg(x.street_norm order by x.provider, x.full desc, x.named desc, x.created_at, x.id),
         array_agg(x.street_name_norm order by x.provider, x.full desc, x.named desc, x.created_at, x.id)
    into a_id, a_prov, a_city, a_street, a_sname
    from (
      select s.id, s.provider, s.created_at,
             (s.address <> '' and s.postal_code <> '') as full,
             (s.short_name <> '') as named,
             (public.fuel_station_key(s.name_raw)).*
        from public.fuel_stations s
       where s.organization_id = p_company and s.merged_into is null
    ) x;
  n := coalesce(cardinality(a_id), 0);
  if n < 2 then return 0; end if;
  lbl := array(select generate_series(1, n));

  -- а) та же улица с номером, совместимый город.
  for i in 1 .. n loop
    for j in i + 1 .. n loop
      if lbl[i] <> lbl[j] and a_prov[i] = a_prov[j] and a_street[i] <> '' and a_street[i] = a_street[j]
         and public.fuel_station_cities_match(a_city[i], a_city[j]) then
        v_old := greatest(lbl[i], lbl[j]); v_new := least(lbl[i], lbl[j]);
        for k in 1 .. n loop
          if lbl[k] = v_old then lbl[k] := v_new; end if;
        end loop;
      end if;
    end loop;
  end loop;

  -- а2) улица без номера — к единственной группе той же улицы и города.
  for i in 1 .. n loop
    if a_sname[i] <> '' and a_street[i] = a_sname[i] then
      select array_agg(distinct lbl[g.x]) into v_cand
        from generate_series(1, n) as g(x)
       where lbl[g.x] <> lbl[i] and a_prov[g.x] = a_prov[i] and a_sname[g.x] = a_sname[i]
         and public.fuel_station_cities_match(a_city[i], a_city[g.x]);
      if cardinality(v_cand) = 1 then
        v_old := greatest(lbl[i], v_cand[1]); v_new := least(lbl[i], v_cand[1]);
        for k in 1 .. n loop
          if lbl[k] = v_old then lbl[k] := v_new; end if;
        end loop;
      end if;
    end if;
  end loop;

  -- б) только город — к единственной группе станций с улицей в этом городе.
  for i in 1 .. n loop
    if a_street[i] = '' and a_city[i] <> '' then
      select array_agg(distinct lbl[g.x]) into v_cand
        from generate_series(1, n) as g(x)
       where lbl[g.x] <> lbl[i] and a_prov[g.x] = a_prov[i] and a_street[g.x] <> ''
         and public.fuel_station_cities_match(a_city[i], a_city[g.x]);
      if cardinality(v_cand) = 1 then
        v_old := greatest(lbl[i], v_cand[1]); v_new := least(lbl[i], v_cand[1]);
        for k in 1 .. n loop
          if lbl[k] = v_old then lbl[k] := v_new; end if;
        end loop;
      end if;
    end if;
  end loop;

  perform set_config('kepwise.fuel_station_merge', 'on', true);

  -- Метка группы — наименьший индекс участника, то есть самая заполненная станция.
  for i in 1 .. n loop
    if lbl[i] = i then continue; end if;
    v_canon := lbl[i];
    v_dup := a_id[i];
    v_into := a_id[v_canon];

    -- Пустые поля оставшейся — из дубля; заполненные не трогаем.
    update public.fuel_stations c
       set short_name = case when c.short_name = '' then d.short_name else c.short_name end,
           address = case when c.address = '' then d.address else c.address end,
           postal_code = case when c.postal_code = '' then d.postal_code else c.postal_code end,
           city = case when c.city = '' then d.city else c.city end,
           is_partner = c.is_partner or d.is_partner
      from public.fuel_stations d
     where c.id = v_into and d.id = v_dup
       and (c.short_name = '' and d.short_name <> '' or c.address = '' and d.address <> ''
            or c.postal_code = '' and d.postal_code <> '' or c.city = '' and d.city <> ''
            or (d.is_partner and not c.is_partner));

    -- След слияния ДО переноса: какие заправки и цены стояли на дубле. Станция заправки —
    -- копия документа (страж 151/168), и без этого списка неудачное слияние не отменить
    -- (проверка миграции 06.10): правило «только город» или «начало названия города» может
    -- ошибиться, а исходный файл выписки уборка стирает через 90 дней.
    select coalesce(jsonb_agg(t.id order by t.id), '[]'::jsonb) into v_tx_ids
      from public.fuel_transactions t where t.station_id = v_dup;
    select coalesce(jsonb_agg(q.id order by q.id), '[]'::jsonb) into v_price_ids
      from public.fuel_prices q where q.station_id = v_dup;

    -- Цены дубля: пересечение с ценой оставшейся — остаётся её цена.
    for p in
      select * from public.fuel_prices where station_id = v_dup order by valid_from, id
    loop
      select q.id into v_keep from public.fuel_prices q
       where q.organization_id = p.organization_id and q.provider = p.provider and q.product = p.product
         and q.station_id = v_into
         and q.valid_from <= p.valid_to and p.valid_from <= q.valid_to
       order by q.valid_from, q.id limit 1;
      if v_keep is null then
        update public.fuel_prices set station_id = v_into where id = p.id;
      else
        insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
        values (p_company, 'fuel_price', p.id, 'price_dropped_station_merge', auth.uid(),
                jsonb_build_object('price', to_jsonb(p), 'kept_price_id', v_keep,
                                   'station_id', v_dup, 'merged_into', v_into));
        update public.fuel_transactions t
           set price_id = (
                 select q.id from public.fuel_prices q
                  where q.organization_id = p.organization_id and q.provider = p.provider
                    and q.product = p.product and q.station_id = v_into
                    and left(t.occurred_local, 10)::date between q.valid_from and q.valid_to
                  order by q.valid_from, q.id limit 1)
         where t.price_id = p.id;
        delete from public.fuel_prices where id = p.id;
      end if;
    end loop;

    update public.fuel_transactions set station_id = v_into where station_id = v_dup;
    -- Без цепочек: кто указывал на дубль, указывает на оставшуюся.
    update public.fuel_stations set merged_into = v_into where merged_into = v_dup;
    update public.fuel_stations set merged_into = v_into where id = v_dup;

    insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
    select p_company, 'fuel_station', v_dup, 'station_merged', auth.uid(),
           jsonb_build_object('name_raw', d.name_raw, 'merged_into', v_into, 'into_name_raw', c.name_raw,
                              'transaction_ids', v_tx_ids, 'price_ids', v_price_ids)
      from public.fuel_stations d, public.fuel_stations c
     where d.id = v_dup and c.id = v_into;
    v_merged := v_merged + 1;
  end loop;

  perform set_config('kepwise.fuel_station_merge', 'off', true);
  return v_merged;
end;
$fn$;
revoke all on function public.fuel_merge_stations(uuid) from public, anon;
grant execute on function public.fuel_merge_stations(uuid) to authenticated, service_role;

-- ── 7. Слияние по всем компаниям ─────────────────────────────────────────────
do $mg$
declare
  r record;
  v_n integer;
  v_total integer := 0;
begin
  for r in
    select distinct s.organization_id
      from public.fuel_stations s join public.organizations o on o.id = s.organization_id
     where o.parent_id is null
  loop
    v_n := public.fuel_merge_stations(r.organization_id);
    v_total := v_total + v_n;
  end loop;
  raise notice 'Миграция 231: слито станций-дублей %', v_total;
end
$mg$;

commit;

-- Проверка (после применения):
-- select
--   (select count(*) from information_schema.columns where table_name = 'fuel_stations' and column_name = 'merged_into') as col,  -- 1
--   (select count(*) from pg_proc where proname in ('fuel_station_key','fuel_station_cities_match','fuel_merge_stations',
--      'fuel_stations_merged_into_guard','fuel_station_follow_merge')) as fns,                                                    -- 5
--   (select count(*) from pg_trigger where tgname in ('fuel_stations_merged_into_guard','a_fuel_station_follow_merge')) as trg,  -- 3
--   (select count(*) from public.fuel_stations where merged_into is not null) as merged,
--   (select count(*) from public.fuel_stations d join public.fuel_stations c on c.id = d.merged_into
--     where c.merged_into is not null) as chains,                                                                                 -- 0
--   (select count(*) from public.fuel_transactions t join public.fuel_stations s on s.id = t.station_id
--     where s.merged_into is not null) as tx_on_alias;                                                                            -- 0
