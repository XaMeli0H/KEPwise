-- 230. Топливо — одно на фирму: данные топлива живут в головной организации компании.
--
-- Зачем (заказ владельца 06.10, спек docs/superpowers/specs/2026-10-06-fuel-company-wide-design.md).
-- Счёт и выписку Hoyer получает ФИРМА, разбивки по депо в них нет. До 230 восемь таблиц
-- данных топлива жили на той локации, куда загрузили файл: человек депо видел пустой
-- раздел, переход из топлива в машину соседнего депо упирался в отказ, договорные цены и
-- настройки аудита расходились по локациям. 201 латала это узкими функциями «посмотреть
-- в другой локации»; 230 убирает саму причину.
--
-- Решения (спек, часть A и «Решения по прогулке»):
--   1. Восемь таблиц данных топлива (`fuel_statements`, `fuel_transactions`,
--      `fuel_invoices`, `fuel_invoice_parts`, `fuel_prices`, `fuel_stations`,
--      `fuel_audit_findings`, `fuel_audit_settings`) хранятся с organization_id ГОЛОВНОЙ
--      организации. Карты, передачи, PIN и помесячные `fuel_entries` остаются в депо —
--      их 230 не трогает.
--   2. Права — уровня компании, по образцу Marktzugang (207): `fuel_read_company_ids()` —
--      компании, где у человека `fuel` view/edit (или владелец/админ) хотя бы в ОДНОЙ
--      локации; `fuel_edit_company_ids()` — то же с edit (прогулка, п. 3: «у кого топливо —
--      тот меняет общее»). Провайдер — только в сеансе поддержки (S8, 197). «Кто я» —
--      `verified_uid()` (197). Гард server action остаётся прежним
--      (`canEditModule(session,'fuel')` по текущей локации) — он подмножество этого.
--   3. Политики всех восьми таблиц и файлов `imports/<org>/fuel-statements/…` переходят на
--      эти хелперы. Новые файлы ложатся под голову; старые файлы депо (только демо) читаются
--      и удаляются, потому что папка любой локации своей компании проходит проверку.
--   4. Функции записи (`apply_fuel_invoice_totals`, `delete_fuel_invoice`,
--      `delete_fuel_statement`, `recalc_fuel_invoice`) спрашивают
--      `v_org in fuel_edit_company_ids()` вместо `current_user_can_edit_module(v_org,'fuel')`.
--      Тела — из 187 дословно, кроме этой строки.
--   5. Функции 201: p_org — локация вызова, по ней находится компания; право — на компанию;
--      данные топлива — из головы. `fuel_company_statement_check` больше нечего искать
--      (дубль ловит уникальность в голове) — она отвечает «нигде», подпись прежняя, код
--      перестаёт её звать. `fuel_company_vehicles` получает `p_on`: машины, ушедшие в архив
--      В ДЕНЬ заправки или позже, тоже в списке (прогулка, п. 4: сентябрь сверяют в октябре).
--   6. Правило «данные топлива только в голове» держит база (прогулка, п. 2): триггер
--      `fuel_data_head_only` на восьми таблицах отклоняет вставку или перенос строки с id
--      депо. Забытый `fuelOrgId` в коде — громкий отказ, а не невидимая строка в депо.
--   7. CHECK `fuel_statements_archive_path_own` (168) зашивал путь «своя организация». После
--      переноса выписка депо лежит в голове, а её файл — в папке депо (Storage не
--      переименовываем). CHECK не может спросить другую таблицу, поэтому он заменён
--      триггером с той же целью: путь — ровно `<локация этой компании>/fuel-statements/
--      <id выписки><расширение>`. Ослабить до «оканчивается на /<id>» отвергнуто: служебная
--      чистка 90 дней стирает файл по этому пути ключом сервиса, и первый сегмент чужой
--      фирмы снова дал бы стереть чужой файл. Страж пользователя (168) по-прежнему требует
--      для новой записи путь ровно своей (головной) организации.
--   8. Удалить ДЕПО, по картам или машинам которого есть заправки фирмы, нельзя
--      (`depot_has_fuel`, прогулка п. 5): иначе гаснут привязки и теряется след HGB.
--      Удаление компании целиком — как было.
--   9. Перенос данных депо → голова (A.3 и прогулка п. 1), один раз и общий для всех фирм.
--      На проде 06.10 депо-топливо есть только у демо «KEPwise Demo» (Potsdam); у настоящих
--      фирм перенос пустой. Правила:
--        • станция депо с тем же (провайдер, название), что у головы, сливается в станцию
--          головы (заправки и цены переезжают); иначе станция переезжает как есть. Дубли
--          с РАЗНЫМ написанием сливает 231;
--        • выписки и заправки — как есть. Совпадение файла, номера счёта или ключа заправки
--          в компании (после 201 быть не должно) — миграция останавливается с понятной
--          ошибкой, а не выбирает молча;
--        • итог счёта за тот же период в голове и депо — слагаемые депо переходят в строку
--          головы, итог пересчитывается тем же расчётом, что `recalc_fuel_invoice`; итог
--          депо без слагаемых (ручной) уходит в журнал снимком;
--        • цена, чей период пересекает цену головы той же станции/продукта, — остаётся цена
--          головы, цена депо уходит в audit_log снимком (`price_dropped_company_merge`),
--          заправки, что на неё ссылались, получают покрывающую цену головы;
--        • находки — переезжают; при совпадении `dedupe_key` остаётся разобранная (не open),
--          при равенстве — более поздняя по status_at; проигравшая — в журнал и удаляется;
--        • настройки аудита — строка головы; нет её — самая свежая по updated_at из депо;
--          строки депо — в журнал и удаляются (страж 158 запрещает менять организацию
--          настроек, поэтому вставка + удаление).
--      Повторный прогон ничего не делает: строк в депо уже нет.
--
-- Модуль доступа: 'fuel'. Новых таблиц нет. Журнал (audit_log) пишет миграция, actor_id null.
begin;
set local lock_timeout = '5s';

-- ── 1. Хелперы уровня компании ───────────────────────────────────────────────
create or replace function public.fuel_read_company_ids()
returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(o.parent_id, o.id)
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
   where m.user_id = public.verified_uid() and m.is_active
     and (m.is_owner or (m.module_access ->> 'admin') = 'edit'
          or (m.module_access ->> 'fuel') in ('view', 'edit'))
  union
  select coalesce(o.parent_id, o.id)
    from public.platform_support_sessions s
    join public.organizations o on o.id = s.organization_id
   where public.is_platform_admin()
     and s.admin_user_id = public.verified_uid() and s.ended_at is null and s.expires_at > now();
$$;

create or replace function public.fuel_edit_company_ids()
returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(o.parent_id, o.id)
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
   where m.user_id = public.verified_uid() and m.is_active
     and (m.is_owner or (m.module_access ->> 'admin') = 'edit'
          or (m.module_access ->> 'fuel') = 'edit')
  union
  select coalesce(o.parent_id, o.id)
    from public.platform_support_sessions s
    join public.organizations o on o.id = s.organization_id
   where public.is_platform_admin()
     and s.admin_user_id = public.verified_uid() and s.ended_at is null and s.expires_at > now();
$$;

revoke all on function public.fuel_read_company_ids() from public, anon;
revoke all on function public.fuel_edit_company_ids() from public, anon;
grant execute on function public.fuel_read_company_ids() to authenticated;
grant execute on function public.fuel_edit_company_ids() to authenticated;

-- ── 2. Политики восьми таблиц ─────────────────────────────────────────────────
-- Имена политик прежние; меняется только условие. Отзывы прав (delete у выписок, заправок,
-- станций; запись слагаемых счёта — 187; delete находок — 158) политиками не задаются и
-- остаются как были. У слагаемых счёта — только чтение, у находок — без insert (пишет
-- пересчёт служебным ключом).

-- fuel_statements
drop policy if exists "fuel_statements select" on public.fuel_statements;
create policy "fuel_statements select" on public.fuel_statements for select to authenticated
  using (organization_id in (select public.fuel_read_company_ids()));
drop policy if exists "fuel_statements insert" on public.fuel_statements;
create policy "fuel_statements insert" on public.fuel_statements for insert to authenticated
  with check (organization_id in (select public.fuel_edit_company_ids()));
drop policy if exists "fuel_statements update" on public.fuel_statements;
create policy "fuel_statements update" on public.fuel_statements for update to authenticated
  using (organization_id in (select public.fuel_edit_company_ids()))
  with check (organization_id in (select public.fuel_edit_company_ids()));

-- fuel_transactions
drop policy if exists "fuel_transactions select" on public.fuel_transactions;
create policy "fuel_transactions select" on public.fuel_transactions for select to authenticated
  using (organization_id in (select public.fuel_read_company_ids()));
drop policy if exists "fuel_transactions insert" on public.fuel_transactions;
create policy "fuel_transactions insert" on public.fuel_transactions for insert to authenticated
  with check (organization_id in (select public.fuel_edit_company_ids()));
drop policy if exists "fuel_transactions update" on public.fuel_transactions;
create policy "fuel_transactions update" on public.fuel_transactions for update to authenticated
  using (organization_id in (select public.fuel_edit_company_ids()))
  with check (organization_id in (select public.fuel_edit_company_ids()));

-- fuel_invoices
drop policy if exists "fuel_invoices select" on public.fuel_invoices;
create policy "fuel_invoices select" on public.fuel_invoices for select to authenticated
  using (organization_id in (select public.fuel_read_company_ids()));
drop policy if exists "fuel_invoices write" on public.fuel_invoices;
create policy "fuel_invoices write" on public.fuel_invoices for all to authenticated
  using (organization_id in (select public.fuel_edit_company_ids()))
  with check (organization_id in (select public.fuel_edit_company_ids()));

-- fuel_invoice_parts: только чтение (запись — apply_fuel_invoice_totals, 187). В 176
-- политика была без `to authenticated` (роль public); anon хелпер всё равно отдавал ноль
-- строк, теперь это сказано явно.
drop policy if exists "fuel_invoice_parts select" on public.fuel_invoice_parts;
create policy "fuel_invoice_parts select" on public.fuel_invoice_parts for select to authenticated
  using (organization_id in (select public.fuel_read_company_ids()));

-- fuel_prices
drop policy if exists "fuel_prices select" on public.fuel_prices;
create policy "fuel_prices select" on public.fuel_prices for select to authenticated
  using (organization_id in (select public.fuel_read_company_ids()));
drop policy if exists "fuel_prices write" on public.fuel_prices;
create policy "fuel_prices write" on public.fuel_prices for all to authenticated
  using (organization_id in (select public.fuel_edit_company_ids()))
  with check (organization_id in (select public.fuel_edit_company_ids()));

-- fuel_stations
drop policy if exists "fuel_stations select" on public.fuel_stations;
create policy "fuel_stations select" on public.fuel_stations for select to authenticated
  using (organization_id in (select public.fuel_read_company_ids()));
drop policy if exists "fuel_stations insert" on public.fuel_stations;
create policy "fuel_stations insert" on public.fuel_stations for insert to authenticated
  with check (organization_id in (select public.fuel_edit_company_ids()));
drop policy if exists "fuel_stations update" on public.fuel_stations;
create policy "fuel_stations update" on public.fuel_stations for update to authenticated
  using (organization_id in (select public.fuel_edit_company_ids()))
  with check (organization_id in (select public.fuel_edit_company_ids()));

-- fuel_audit_findings (insert-политики нет намеренно — 158)
drop policy if exists "fuel_audit_findings select" on public.fuel_audit_findings;
create policy "fuel_audit_findings select" on public.fuel_audit_findings for select to authenticated
  using (organization_id in (select public.fuel_read_company_ids()));
drop policy if exists "fuel_audit_findings update" on public.fuel_audit_findings;
create policy "fuel_audit_findings update" on public.fuel_audit_findings for update to authenticated
  using (organization_id in (select public.fuel_edit_company_ids()))
  with check (organization_id in (select public.fuel_edit_company_ids()));

-- fuel_audit_settings
drop policy if exists "fuel_audit_settings select" on public.fuel_audit_settings;
create policy "fuel_audit_settings select" on public.fuel_audit_settings for select to authenticated
  using (organization_id in (select public.fuel_read_company_ids()));
drop policy if exists "fuel_audit_settings insert" on public.fuel_audit_settings;
create policy "fuel_audit_settings insert" on public.fuel_audit_settings for insert to authenticated
  with check (organization_id in (select public.fuel_edit_company_ids()));
drop policy if exists "fuel_audit_settings update" on public.fuel_audit_settings;
create policy "fuel_audit_settings update" on public.fuel_audit_settings for update to authenticated
  using (organization_id in (select public.fuel_edit_company_ids()))
  with check (organization_id in (select public.fuel_edit_company_ids()));

-- ── 3. Файлы выписок в бакете imports ─────────────────────────────────────────
-- Папка — организация, первый сегмент пути. Пускаем по КОМПАНИИ этой организации:
-- `ma_company_of` (207) — security definer, обычный `coalesce(parent_id, id)`; RLS
-- organizations человеку депо головную строку может не отдать, поэтому не подзапрос.
-- Загрузка — по-прежнему ровно в путь выписки без архива, и выписка лежит в той же
-- организации, что и папка (с 230 это голова).
drop policy if exists "fuel statements read files" on storage.objects;
create policy "fuel statements read files" on storage.objects for select to authenticated
  using (bucket_id = 'imports'
    and (storage.foldername(name))[2] = 'fuel-statements'
    and public.ma_company_of(public.try_cast_uuid((storage.foldername(name))[1]))
        in (select public.fuel_read_company_ids()));

drop policy if exists "fuel statements upload files" on storage.objects;
create policy "fuel statements upload files" on storage.objects for insert to authenticated
  with check (bucket_id = 'imports'
    and (storage.foldername(name))[2] = 'fuel-statements'
    and public.ma_company_of(public.try_cast_uuid((storage.foldername(name))[1]))
        in (select public.fuel_edit_company_ids())
    and exists (
      select 1 from public.fuel_statements s
       where s.organization_id = public.try_cast_uuid((storage.foldername(name))[1])
         and s.archive_path is null
         and name = s.organization_id::text || '/fuel-statements/' || s.id::text
                 || case when s.source_kind = 'invoice_pdf' then '.pdf' else '.xlsx' end));

drop policy if exists "fuel statements delete files" on storage.objects;
create policy "fuel statements delete files" on storage.objects for delete to authenticated
  using (bucket_id = 'imports'
    and (storage.foldername(name))[2] = 'fuel-statements'
    and public.ma_company_of(public.try_cast_uuid((storage.foldername(name))[1]))
        in (select public.fuel_edit_company_ids())
    and not exists (select 1 from public.fuel_statements s where s.archive_path = storage.objects.name));

-- ── 4. Путь архива: любая локация своей компании (вместо CHECK 168) ───────────
-- Снимаем CHECK ДО переноса: выписка депо с файлом в папке депо иначе не переехала бы.
alter table public.fuel_statements drop constraint if exists fuel_statements_archive_path_own;

create or replace function public.fuel_statements_archive_path_check()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  v_folder uuid;
begin
  if new.archive_path is null then
    return new;
  end if;
  v_folder := public.try_cast_uuid(split_part(new.archive_path, '/', 1));
  -- Тот же смысл, что у CHECK 168: путь ровно этой выписки, только папка — любая локация
  -- компании, в которой выписка лежит (старые файлы депо после переноса в голову).
  if v_folder is null
     or new.archive_path is distinct from (v_folder::text || '/fuel-statements/' || new.id::text
          || (case when new.source_kind = 'invoice_pdf' then '.pdf' else '.xlsx' end))
     or not exists (
          select 1 from public.organizations f, public.organizations s
           where f.id = v_folder and s.id = new.organization_id
             and coalesce(f.parent_id, f.id) = coalesce(s.parent_id, s.id)) then
    raise exception 'fuel_statements_archive_path_own' using errcode = '23514';
  end if;
  return new;
end;
$fn$;
revoke all on function public.fuel_statements_archive_path_check() from public, anon, authenticated;
drop trigger if exists fuel_statements_archive_path_check on public.fuel_statements;
create trigger fuel_statements_archive_path_check
  before insert or update of archive_path, organization_id, source_kind on public.fuel_statements
  for each row execute function public.fuel_statements_archive_path_check();

-- ── 5. Функции записи: право на компанию ─────────────────────────────────────
-- Тела — из 187 дословно; изменена только проверка права (помечено «230»).

create or replace function public.recalc_fuel_invoice(p_invoice uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_org uuid;
  v_source text;
  v_count integer;
begin
  -- 187: чей это итог — читаем сами, а не верим аргументу.
  select organization_id, source into v_org, v_source
    from public.fuel_invoices where id = p_invoice;
  if v_org is null then
    return;
  end if;
  -- 230: право на общее топливо компании.
  if not (v_org in (select public.fuel_edit_company_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select count(*) into v_count from public.fuel_invoice_parts where invoice_id = p_invoice;
  if v_count = 0 then
    -- Слагаемых не осталось: итог из счёта больше ничем не подтверждён.
    -- 187: ручной итог слагаемых не имеет по устройству — его не трогаем.
    if v_source = 'invoice_pdf' then
      delete from public.fuel_invoices where id = p_invoice;
    end if;
    return;
  end if;
  update public.fuel_invoices i
     set net_total = s.net,
         gross_total = s.gross,
         fee_total = s.fee,
         liters_by_product = s.liters,
         invoice_no = s.numbers,
         statement_id = s.last_statement
    from (
      select
        coalesce(sum(p.net_total), 0) as net,
        coalesce(sum(p.gross_total), 0) as gross,
        coalesce(sum(p.fee_total), 0) as fee,
        coalesce(
          (select jsonb_object_agg(k, v)
             from (
               select key as k, sum((value)::numeric) as v
                 from public.fuel_invoice_parts pp,
                      lateral jsonb_each_text(pp.liters_by_product)
                where pp.invoice_id = p_invoice
                group by key
             ) as t),
          '{}'::jsonb
        ) as liters,
        -- Номера всех счетов периода через запятую, по порядку загрузки.
        string_agg(nullif(p.invoice_no, ''), ', ' order by p.created_at) as numbers,
        (select p2.statement_id from public.fuel_invoice_parts p2
          where p2.invoice_id = p_invoice order by p2.created_at desc limit 1) as last_statement
        from public.fuel_invoice_parts p
       where p.invoice_id = p_invoice
    ) s
   where i.id = p_invoice;
end;
$fn$;
revoke all on function public.recalc_fuel_invoice(uuid) from public, anon;
grant execute on function public.recalc_fuel_invoice(uuid) to authenticated;

create or replace function public.apply_fuel_invoice_totals(
  p_statement uuid,
  p_net numeric,
  p_gross numeric,
  p_fee numeric,
  p_liters jsonb
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_org uuid;
  v_provider text;
  v_from date;
  v_to date;
  v_no text;
  v_kind text;
  v_invoice uuid;
begin
  select organization_id, provider, period_from, period_to, coalesce(invoice_no, ''), source_kind
    into v_org, v_provider, v_from, v_to, v_no, v_kind
    from public.fuel_statements where id = p_statement;
  if v_org is null then
    raise exception 'statement_not_found' using errcode = '22023';
  end if;
  if v_kind <> 'invoice_pdf' then
    raise exception 'not_an_invoice' using errcode = '22023';
  end if;
  -- 230: право на общее топливо компании.
  if not (v_org in (select public.fuel_edit_company_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_net is null or p_fee is null or p_liters is null or jsonb_typeof(p_liters) <> 'object' then
    raise exception 'invalid_totals' using errcode = '22023';
  end if;
  if exists (select 1 from public.fuel_invoice_parts where statement_id = p_statement) then
    raise exception 'invoice_part_exists' using errcode = '23505';
  end if;

  insert into public.fuel_invoices as i
    (organization_id, provider, period_from, period_to, invoice_no, net_total, gross_total,
     fee_total, liters_by_product, statement_id, source, created_by)
  values
    (v_org, v_provider, v_from, v_to, v_no, p_net, p_gross,
     p_fee, p_liters, p_statement, 'invoice_pdf', auth.uid())
  on conflict (organization_id, provider, period_from, period_to) do update
     set source = 'invoice_pdf',
         statement_id = excluded.statement_id
  returning i.id into v_invoice;

  insert into public.fuel_invoice_parts
    (organization_id, invoice_id, statement_id, invoice_no, net_total, gross_total, fee_total, liters_by_product)
  values
    (v_org, v_invoice, p_statement, v_no, p_net, coalesce(p_gross, 0), p_fee, p_liters);

  perform public.recalc_fuel_invoice(v_invoice);
  return v_invoice;
end;
$fn$;
revoke all on function public.apply_fuel_invoice_totals(uuid, numeric, numeric, numeric, jsonb) from public, anon;
grant execute on function public.apply_fuel_invoice_totals(uuid, numeric, numeric, numeric, jsonb) to authenticated;

create or replace function public.delete_fuel_invoice(p_statement uuid)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $fn$
declare
  v_org uuid;
  v_uploaded timestamptz;
  v_kind text;
  v_deadline date;
  v_deleted integer;
  v_invoice uuid;
  v_reviewed integer;
begin
  select organization_id, uploaded_at, source_kind
    into v_org, v_uploaded, v_kind
    from public.fuel_statements where id = p_statement;
  if v_org is null then
    raise exception 'statement_not_found' using errcode = '22023';
  end if;
  if v_kind <> 'invoice_pdf' then
    raise exception 'not_an_invoice' using errcode = '22023';
  end if;
  -- 230: право на общее топливо компании.
  if not (v_org in (select public.fuel_edit_company_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Конец следующего квартала от загрузки.
  v_deadline := (date_trunc('quarter', v_uploaded)::date + interval '6 months' - interval '1 day')::date;
  if current_date > v_deadline then
    raise exception 'statement_too_old' using errcode = '22023';
  end if;

  -- 187: строки, которые привёз сам счёт, уходят delete'ом — и вместе с ними
  -- улики уже разобранных находок. Отказ тем же кодом, что у выписки (158):
  -- число уходит в текст, экран называет его человеку.
  select count(*) into v_reviewed
    from public.fuel_audit_findings f
   where f.organization_id = v_org
     and f.status in ('checked', 'explained')
     and exists (select 1 from public.fuel_transactions t
                  where t.id = f.transaction_id and t.statement_id = p_statement);
  if v_reviewed > 0 then
    raise exception 'statement_has_reviewed_findings:%', v_reviewed using errcode = '2BP01';
  end if;

  -- Флаг держим и на удалении: строки самого счёта уходят delete'ом, а
  -- doc_statement_id у возможной «забытой» строки обнулит FK (on delete set null)
  -- тем же UPDATE, и страж должен пропустить и его.
  perform set_config('kepwise.invoice_rollback', 'on', true);

  update public.fuel_transactions
     set doc_statement_id = null, doc_net_price = null, doc_net_amount = null,
         doc_gross_amount = null, doc_vat_rate = null
   where organization_id = v_org and doc_statement_id = p_statement and statement_id <> p_statement;

  delete from public.fuel_transactions where statement_id = p_statement;
  get diagnostics v_deleted = row_count;

  -- 176: у периода может быть НЕСКОЛЬКО счетов. Убираем слагаемое этого
  -- документа и пересчитываем итог; ушло последнее — `recalc_fuel_invoice` сам
  -- удалит строку итога.
  select invoice_id into v_invoice from public.fuel_invoice_parts where statement_id = p_statement;
  if v_invoice is not null then
    delete from public.fuel_invoice_parts where statement_id = p_statement;
    perform public.recalc_fuel_invoice(v_invoice);
  else
    -- Слагаемых нет: счёт, загруженный до 176, или импорт упал до записи итога.
    -- 187: итог, у которого есть чужие слагаемые, не трогаем.
    delete from public.fuel_invoices i
     where i.statement_id = p_statement
       and not exists (select 1 from public.fuel_invoice_parts p where p.invoice_id = i.id);
  end if;
  delete from public.fuel_statements where id = p_statement;

  perform set_config('kepwise.invoice_rollback', 'off', true);
  return v_deleted;
end;
$fn$;
revoke all on function public.delete_fuel_invoice(uuid) from public, anon;
grant execute on function public.delete_fuel_invoice(uuid) to authenticated;

create or replace function public.delete_fuel_statement(p_statement uuid)
returns integer language plpgsql security definer set search_path = public as $fn$
declare
  v_org uuid; v_uploaded timestamptz; v_deleted integer; v_reviewed integer;
  v_from date; v_to date; v_kind text;
begin
  select organization_id, uploaded_at, period_from, period_to, source_kind
    into v_org, v_uploaded, v_from, v_to, v_kind
    from public.fuel_statements where id = p_statement;
  if v_org is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  -- 230: право на общее топливо компании.
  if not (v_org in (select public.fuel_edit_company_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- 187: счёт убирают откатом (168/176).
  if v_kind = 'invoice_pdf' then
    raise exception 'statement_is_invoice' using errcode = '22023';
  end if;
  if v_uploaded < now() - interval '30 days' then
    raise exception 'statement_too_old' using errcode = '22023';
  end if;
  -- 187: строки, которые уже подтвердил счёт, несут деньги документа.
  if exists (select 1 from public.fuel_transactions
              where statement_id = p_statement and doc_statement_id is not null) then
    raise exception 'fuel_statement_confirmed_by_invoice' using errcode = '2BP01';
  end if;
  -- Построчные и периодные находки (158).
  select count(*) into v_reviewed
    from public.fuel_audit_findings f
   where f.organization_id = v_org
     and f.status in ('checked', 'explained')
     and (exists (select 1 from public.fuel_transactions t
                   where t.id = f.transaction_id and t.statement_id = p_statement)
       or (f.transaction_id is null and f.period_from is not null and f.period_to is not null
           and f.period_from <= v_to and f.period_to >= v_from));
  if v_reviewed > 0 then
    raise exception 'statement_has_reviewed_findings:%', v_reviewed using errcode = '2BP01';
  end if;
  delete from public.fuel_transactions where statement_id = p_statement;
  get diagnostics v_deleted = row_count;
  delete from public.fuel_statements where id = p_statement;
  return v_deleted;
end;
$fn$;
revoke all on function public.delete_fuel_statement(uuid) from public, anon;
grant execute on function public.delete_fuel_statement(uuid) to authenticated;

-- ── 6. Функции 201: компания локации вызова, данные — из головы ──────────────
-- p_org — локация, из которой человек смотрит; по ней находится компания. Право — на
-- компанию (тот же круг, что видит и пишет общее топливо через RLS выше). Ветки
-- service_role оставлены там, где были.

-- 6.1 Контекст резолвера: карты, передачи и закрепления всей компании (данные депо).
create or replace function public.fuel_resolve_context(p_org uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_company uuid;
  v_out jsonb;
begin
  if p_org is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = p_org;
  if coalesce(auth.role(), '') <> 'service_role'
     and (v_company is null or not (v_company in (select public.fuel_edit_company_ids()))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_company is null then raise exception 'not_found' using errcode = 'P0002'; end if;

  with orgs as (
    select o.id from public.organizations o where o.id = v_company or o.parent_id = v_company
  ),
  cards as (
    select c.id, c.organization_id, c.provider, c.card_number, c.status, c.created_at, c.current_holder_id
      from public.fuel_cards c where c.organization_id in (select id from orgs)
  ),
  hs as (
    select h.card_id, h.action, h.employee_id, h.occurred_on, h.created_at
      from public.fuel_card_handovers h
     where h.card_id in (select id from cards) and h.voided_at is null
       -- Только передачи, записанные в самой компании (201).
       and h.organization_id in (select id from orgs)
  ),
  asg as (
    select a.employee_id, a.vehicle_id, a.assigned_at, a.released_at, a.start_known
      from public.vehicle_assignments a
     where a.organization_id in (select id from orgs)
       and a.employee_id in (select employee_id from hs where employee_id is not null)
  )
  select jsonb_build_object(
    'cards', coalesce((select jsonb_agg(to_jsonb(cards)) from cards), '[]'::jsonb),
    'handovers', coalesce((select jsonb_agg(to_jsonb(hs)) from hs), '[]'::jsonb),
    'assignments', coalesce((select jsonb_agg(to_jsonb(asg)) from asg), '[]'::jsonb)
  ) into v_out;
  return v_out;
end;
$fn$;
revoke all on function public.fuel_resolve_context(uuid) from public, anon;
grant execute on function public.fuel_resolve_context(uuid) to authenticated, service_role;

-- 6.2 Заправки карт локации p_org — из головы. `here` теперь всегда true: строка лежит в
-- общем топливе, и карточку заправки откроет любой, кто видит топливо компании. Ключ
-- оставлен, чтобы прежний код не сломался до своего обновления.
create or replace function public.fuel_card_refuels(
  p_org uuid,
  p_card uuid default null,
  p_from text default null,
  p_to text default null,
  p_live_only boolean default false,
  p_limit integer default null,
  p_ascending boolean default false
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_company uuid;
  v_out jsonb;
begin
  if p_org is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = p_org;
  if v_company is null or not (v_company in (select public.fuel_read_company_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_limit is not null and (p_limit < 1 or p_limit > 1000) then
    raise exception 'bad_limit' using errcode = '22023';
  end if;
  -- Без предела строк — только окно не длиннее квартала (201, З5).
  if p_limit is null and (
       p_from is null or p_to is null
       or p_from !~ '^\d{4}-\d{2}-\d{2}' or p_to !~ '^\d{4}-\d{2}-\d{2}'
       or left(p_to, 10)::date - left(p_from, 10)::date > 93
     ) then
    raise exception 'bad_window' using errcode = '22023';
  end if;

  with rows as (
    select t.id, t.card_id, t.occurred_at, t.occurred_local, t.liters, t.product, t.net_amount,
           t.price_id, t.voided_at, t.doc_statement_id, t.doc_net_amount, t.vehicle_id,
           -- 230: строки лежат в общем топливе компании — открыть можно всегда.
           true as here,
           case when s.id is null then null
                else jsonb_build_object('short_name', s.short_name, 'name_raw', s.name_raw) end as station,
           case when v.id is null then null
                else jsonb_build_object('fleet_number', v.fleet_number, 'plate_number', v.plate_number) end as vehicle
      from public.fuel_transactions t
      left join public.fuel_stations s on s.id = t.station_id and s.organization_id = v_company
      -- Машина — только из компании: uuid в строке задаёт пользователь (201).
      left join public.vehicles v on v.id = t.vehicle_id
        and v.organization_id in (select o.id from public.organizations o where o.id = v_company or o.parent_id = v_company)
     where t.card_id in (
             select c.id from public.fuel_cards c
              where c.organization_id = p_org and (p_card is null or c.id = p_card)
           )
       and t.organization_id = v_company
       and (p_from is null or t.occurred_local >= p_from)
       and (p_to is null or t.occurred_local < p_to)
       and (not p_live_only or t.voided_at is null)
     order by
       case when p_ascending then t.occurred_at end asc,
       case when not p_ascending then t.occurred_at end desc,
       t.id
     limit p_limit
  )
  select coalesce(jsonb_agg(to_jsonb(r) order by
           case when p_ascending then r.occurred_at end asc,
           case when not p_ascending then r.occurred_at end desc,
           r.id), '[]'::jsonb)
    into v_out from rows r;
  return v_out;
end;
$fn$;
revoke all on function public.fuel_card_refuels(uuid, uuid, text, text, boolean, integer, boolean) from public, anon;
grant execute on function public.fuel_card_refuels(uuid, uuid, text, text, boolean, integer, boolean) to authenticated;

-- 6.3 Подписи: только uuid, на которые ссылаются заправки или находки ГОЛОВЫ компании.
create or replace function public.fuel_company_labels(
  p_org uuid,
  p_vehicles uuid[] default '{}',
  p_employees uuid[] default '{}',
  p_cards uuid[] default '{}'
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_company uuid;
  v_vehicles uuid[] := coalesce(p_vehicles, '{}');
  v_employees uuid[] := coalesce(p_employees, '{}');
  v_cards uuid[] := coalesce(p_cards, '{}');
  v_out jsonb;
begin
  if p_org is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = p_org;
  if coalesce(auth.role(), '') <> 'service_role'
     and (v_company is null or not (v_company in (select public.fuel_read_company_ids()))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if cardinality(v_vehicles) > 2000 or cardinality(v_employees) > 2000 or cardinality(v_cards) > 2000 then
    raise exception 'bad_request' using errcode = '22023';
  end if;
  if v_company is null then raise exception 'not_found' using errcode = 'P0002'; end if;

  with orgs as (
    select o.id from public.organizations o where o.id = v_company or o.parent_id = v_company
  ),
  veh as (
    select v.id, v.fleet_number, v.plate_number
      from public.vehicles v
     where v.id = any(v_vehicles) and v.organization_id in (select id from orgs)
       and (exists (select 1 from public.fuel_transactions t
                     where t.organization_id = v_company and (t.vehicle_id = v.id or t.vehicle_override_id = v.id))
            or exists (select 1 from public.fuel_audit_findings f
                        where f.organization_id = v_company and f.vehicle_id = v.id))
  ),
  emp as (
    -- Причину архива не отдаём, кроме обезличивания по ст. 17 DSGVO (201, решение 47).
    select e.id, e.full_name,
           case when e.archive_reason = 'DSGVO Art. 17' then e.archive_reason end as archive_reason
      from public.employees e
     where e.id = any(v_employees) and e.organization_id in (select id from orgs)
       and exists (select 1 from public.fuel_transactions t
                    where t.organization_id = v_company and t.employee_id = e.id)
  ),
  crd as (
    select c.id, c.card_number, c.label
      from public.fuel_cards c
     where c.id = any(v_cards) and c.organization_id in (select id from orgs)
       and (exists (select 1 from public.fuel_transactions t
                     where t.organization_id = v_company and t.card_id = c.id)
            or exists (select 1 from public.fuel_audit_findings f
                        where f.organization_id = v_company and f.card_id = c.id))
  )
  select jsonb_build_object(
    'vehicles', coalesce((select jsonb_agg(to_jsonb(veh)) from veh), '[]'::jsonb),
    'employees', coalesce((select jsonb_agg(to_jsonb(emp)) from emp), '[]'::jsonb),
    'cards', coalesce((select jsonb_agg(to_jsonb(crd)) from crd), '[]'::jsonb)
  ) into v_out;
  return v_out;
end;
$fn$;
revoke all on function public.fuel_company_labels(uuid, uuid[], uuid[], uuid[]) from public, anon;
grant execute on function public.fuel_company_labels(uuid, uuid[], uuid[], uuid[]) to authenticated, service_role;

-- 6.4 «В этот день карта передана» — заправка из головы, журнал карты — по компании.
create or replace function public.fuel_card_handover_on_day(p_org uuid, p_tx uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_company uuid;
  v_card uuid;
  v_day date;
begin
  if p_org is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = p_org;
  if v_company is null or not (v_company in (select public.fuel_read_company_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select t.card_id, left(t.occurred_local, 10)::date into v_card, v_day
    from public.fuel_transactions t where t.id = p_tx and t.organization_id = v_company;
  if v_card is null then return false; end if;
  return exists (
    select 1 from public.fuel_card_handovers h
     where h.card_id = v_card and h.occurred_on = v_day and h.voided_at is null
       and h.organization_id in (select o.id from public.organizations o where o.id = v_company or o.parent_id = v_company)
  );
end;
$fn$;
revoke all on function public.fuel_card_handover_on_day(uuid, uuid) from public, anon;
grant execute on function public.fuel_card_handover_on_day(uuid, uuid) to authenticated;

-- 6.5 Машины компании для ручной привязки. Новый параметр `p_on` (день заправки): кроме
-- неархивного парка — машины, ушедшие в архив В ЭТОТ ДЕНЬ или позже (по поясу их локации).
-- В день архивации машина ещё могла заправиться. Старая сигнатура (uuid) удаляется: две
-- перегрузки с умолчанием сделали бы вызов rpc с одним p_org неоднозначным.
drop function if exists public.fuel_company_vehicles(uuid);
create or replace function public.fuel_company_vehicles(p_org uuid, p_on date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_company uuid;
begin
  if p_org is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = p_org;
  if v_company is null or not (v_company in (select public.fuel_edit_company_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', v.id, 'fleet_number', v.fleet_number, 'plate_number', v.plate_number,
             'organization_id', v.organization_id, 'location', o.name,
             'is_archived', v.is_archived)
           order by v.is_archived, v.fleet_number, v.id)
      from public.vehicles v
      join public.organizations o on o.id = v.organization_id
     where (o.id = v_company or o.parent_id = v_company)
       and (not v.is_archived
            or (p_on is not null and v.archived_at is not null
                and (v.archived_at at time zone o.timezone)::date >= p_on))
  ), '[]'::jsonb);
end;
$fn$;
revoke all on function public.fuel_company_vehicles(uuid, date) from public, anon;
grant execute on function public.fuel_company_vehicles(uuid, date) to authenticated;

-- 6.6 Сверка «уже в другой локации» больше не нужна: всё топливо в голове, и повторную
-- загрузку ловит уникальность файла, номера счёта и ключа заправки там же. Подпись и
-- форма ответа сохранены (старый код до обновления получает «нигде»); право — прежнее.
create or replace function public.fuel_company_statement_check(
  p_org uuid,
  p_sha text,
  p_invoice_no text default '',
  p_keys text[] default '{}'
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_company uuid;
begin
  if p_org is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = p_org;
  if v_company is null or not (v_company in (select public.fuel_edit_company_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if cardinality(coalesce(p_keys, '{}')) > 20000 then
    raise exception 'bad_request' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'file_location', null,
    'invoice_location', null,
    'rows_elsewhere', 0,
    'rows_location', null
  );
end;
$fn$;
revoke all on function public.fuel_company_statement_check(uuid, text, text, text[]) from public, anon;
grant execute on function public.fuel_company_statement_check(uuid, text, text, text[]) to authenticated;

-- 6.7 Где лежат выписки и когда обнуляли топливо. С 230 выписки бывают только в голове,
-- так что «загружено в локации …» больше не встречается; форма ответа прежняя.
create or replace function public.fuel_company_overview(p_org uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_company uuid;
  v_out jsonb;
begin
  if p_org is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = p_org;
  if v_company is null or not (v_company in (select public.fuel_read_company_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  with orgs as (
    select o.id, o.name from public.organizations o where o.id = v_company or o.parent_id = v_company
  ),
  st as (
    select o.name as location, (o.id = p_org) as self, max(s.uploaded_at) as last_at
      from public.fuel_statements s join orgs o on o.id = s.organization_id
     group by o.id, o.name
  ),
  rs as (
    select a.created_at as at, o.name as location, (o.id = p_org) as self
      from public.audit_log a join orgs o on o.id = a.organization_id
     where a.entity_type = 'fuel' and a.action = 'fuel_reset'
     order by a.created_at desc limit 1
  )
  select jsonb_build_object(
    'statements', coalesce((select jsonb_agg(to_jsonb(st) order by st.last_at desc) from st), '[]'::jsonb),
    'reset', (select to_jsonb(rs) from rs)
  ) into v_out;
  return v_out;
end;
$fn$;
revoke all on function public.fuel_company_overview(uuid) from public, anon;
grant execute on function public.fuel_company_overview(uuid) to authenticated;

-- 6.8 Заправки машин локации p_org — из головы. Если p_org — сама голова, функция отдаёт
-- те же строки, что вызывающий читает и так (своё = голова): складывать с собственной
-- выборкой в этом случае нельзя — двойной счёт. Код решает это по `fuelOrgId`.
create or replace function public.fuel_vehicle_refuels_elsewhere(p_org uuid, p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare
  v_company uuid;
begin
  if p_org is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = p_org;
  if coalesce(auth.role(), '') <> 'service_role'
     and (v_company is null or not (v_company in (select public.fuel_read_company_ids()))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > interval '550 days' then
    raise exception 'bad_window' using errcode = '22023';
  end if;
  if v_company is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'vehicle_id', t.vehicle_id, 'liters', t.liters, 'product', t.product, 'occurred_at', t.occurred_at)
           order by t.occurred_at, t.id)
      from public.fuel_transactions t
     where t.vehicle_id in (select v.id from public.vehicles v where v.organization_id = p_org)
       and t.organization_id = v_company
       and t.voided_at is null
       and t.occurred_at >= p_from and t.occurred_at < p_to
  ), '[]'::jsonb);
end;
$fn$;
revoke all on function public.fuel_vehicle_refuels_elsewhere(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.fuel_vehicle_refuels_elsewhere(uuid, timestamptz, timestamptz) to authenticated, service_role;

-- ── 7. Удаление депо с заправками фирмы — отказ ──────────────────────────────
-- Тело 164 плюс одна проверка (помечена «230»). Права на функцию create or replace
-- сохраняет (164: только service_role).
create or replace function public.delete_organization_cascade(p_org uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_parent uuid;
begin
  -- Второй рубеж к отозванным правам: служебный ключ (роль service_role, JWT
  -- без субъекта) или вошедший платформенный админ.
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role')
       <> 'service_role'
     and not public.is_platform_admin() then
    raise exception 'not_platform_admin' using errcode = '42501';
  end if;

  -- 230: заправки фирмы лежат в голове и ссылаются на карты и машины депо. Удалить депо —
  -- погасить эти привязки (on delete set null) и потерять след для HGB. Сначала переносят
  -- машины и карты в другую локацию; удаление компании целиком этой проверки не касается.
  select parent_id into v_parent from public.organizations where id = p_org;
  if v_parent is not null and exists (
       select 1 from public.fuel_transactions t
        where t.organization_id in (select o.id from public.organizations o where o.id = v_parent or o.parent_id = v_parent)
          and (t.card_id in (select c.id from public.fuel_cards c where c.organization_id = p_org)
            or t.vehicle_id in (select v.id from public.vehicles v where v.organization_id = p_org)
            or t.vehicle_override_id in (select v.id from public.vehicles v where v.organization_id = p_org)
            -- Сотрудники депо уходят вместе с ним, а «кто заправлял» — тот же след HGB.
            or t.employee_id in (select e.id from public.employees e where e.organization_id = p_org))) then
    raise exception 'depot_has_fuel' using errcode = '2BP01';
  end if;

  perform set_config('kepwise.org_delete', 'on', true);
  delete from public.organizations where id = p_org;
  perform set_config('kepwise.org_delete', 'off', true);
end;
$fn$;
revoke all on function public.delete_organization_cascade(uuid) from public, anon, authenticated;
grant execute on function public.delete_organization_cascade(uuid) to service_role;

-- ── 8. Перенос данных депо → голова ───────────────────────────────────────────
-- Идёт ролью владельца миграции без JWT: стражи 151/168/170 пропускают её веткой
-- service_role (claims пусты), страж смены организации 194 — по current_user. Исключение —
-- страж настроек аудита 158 (запрещает смену организации всем): там вставка + удаление.
do $mv$
declare
  r record;
  h record;
  v_msg text;
  v_target uuid;
  v_keep uuid;
  v_depot_wins boolean;
  v_rows integer;
  n_st_merged integer := 0; n_st_moved integer := 0;
  n_stmt integer := 0; n_tx integer := 0;
  n_inv_moved integer := 0; n_inv_merged integer := 0; n_inv_dropped integer := 0;
  n_pr_moved integer := 0; n_pr_dropped integer := 0;
  n_f_moved integer := 0; n_f_dropped integer := 0;
  n_set_taken integer := 0; n_set_dropped integer := 0;
begin
  -- 8.0 Совпадения, которых после 201 быть не должно. Выбирать молча — значит потерять
  -- документ; останавливаемся и называем, что совпало.
  select string_agg(format('компания %s, файл %s', company, file_sha256), '; ') into v_msg
    from (select coalesce(o.parent_id, o.id) as company, s.file_sha256
            from public.fuel_statements s join public.organizations o on o.id = s.organization_id
           group by 1, 2 having count(*) > 1) x;
  if v_msg is not null then
    raise exception 'Миграция 230: одна и та же выписка загружена в две локации компании (%). Откатите лишнюю загрузку и примените миграцию снова.', v_msg;
  end if;
  select string_agg(format('компания %s, счёт %s', company, invoice_no), '; ') into v_msg
    from (select coalesce(o.parent_id, o.id) as company, s.invoice_no
            from public.fuel_statements s join public.organizations o on o.id = s.organization_id
           where s.invoice_no <> ''
           group by 1, 2 having count(*) > 1) x;
  if v_msg is not null then
    raise exception 'Миграция 230: один номер счёта загружен в две локации компании (%). Откатите лишний счёт и примените миграцию снова.', v_msg;
  end if;
  select string_agg(format('компания %s, заправка %s', company, tx_key), '; ') into v_msg
    from (select coalesce(o.parent_id, o.id) as company, t.tx_key
            from public.fuel_transactions t join public.organizations o on o.id = t.organization_id
           group by 1, 2 having count(*) > 1 limit 20) x;
  if v_msg is not null then
    raise exception 'Миграция 230: одна заправка лежит в двух локациях компании (%). Откатите лишнюю выписку и примените миграцию снова.', v_msg;
  end if;

  -- 8.1 Станции. То же (провайдер, название) в голове — сливаем в станцию головы.
  for r in
    select s.id, s.provider, s.name_raw, o.parent_id as head
      from public.fuel_stations s join public.organizations o on o.id = s.organization_id
     where o.parent_id is not null
     order by s.created_at, s.id
  loop
    select s.id into v_target from public.fuel_stations s
     where s.organization_id = r.head and s.provider = r.provider and s.name_raw = r.name_raw;
    if v_target is not null then
      -- Снимок станции депо (короткое имя, адрес, «партнёр» вписаны людьми) и список того,
      -- что переезжает, — до удаления: так слияние при переносе можно разобрать по журналу.
      insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
      select r.head, 'fuel_station', r.id, 'station_merged_company_move', null,
             jsonb_build_object('station', to_jsonb(s), 'merged_into', v_target,
               'transaction_ids', coalesce((select jsonb_agg(t.id) from public.fuel_transactions t where t.station_id = r.id), '[]'::jsonb),
               'price_ids', coalesce((select jsonb_agg(q.id) from public.fuel_prices q where q.station_id = r.id), '[]'::jsonb))
        from public.fuel_stations s where s.id = r.id;
      update public.fuel_transactions set station_id = v_target where station_id = r.id;
      update public.fuel_prices set station_id = v_target where station_id = r.id;
      delete from public.fuel_stations where id = r.id;
      n_st_merged := n_st_merged + 1;
    else
      update public.fuel_stations set organization_id = r.head where id = r.id;
      n_st_moved := n_st_moved + 1;
    end if;
  end loop;

  -- 8.2 Выписки и заправки — как есть (совпадения проверены в 8.0).
  update public.fuel_statements s set organization_id = o.parent_id
    from public.organizations o
   where o.id = s.organization_id and o.parent_id is not null;
  get diagnostics n_stmt = row_count;
  update public.fuel_transactions t set organization_id = o.parent_id
    from public.organizations o
   where o.id = t.organization_id and o.parent_id is not null;
  get diagnostics n_tx = row_count;

  -- 8.3 Итоги счетов. Тот же период в голове — слагаемые депо в строку головы и пересчёт.
  for r in
    select i.*, o.parent_id as m_head
      from public.fuel_invoices i join public.organizations o on o.id = i.organization_id
     where o.parent_id is not null
     order by i.created_at, i.id
  loop
    select i.id, i.source into h from public.fuel_invoices i
     where i.organization_id = r.m_head and i.provider = r.provider
       and i.period_from = r.period_from and i.period_to = r.period_to;
    if h.id is null then
      update public.fuel_invoices set organization_id = r.m_head where id = r.id;
      update public.fuel_invoice_parts set organization_id = r.m_head where invoice_id = r.id;
      n_inv_moved := n_inv_moved + 1;
    elsif exists (select 1 from public.fuel_invoice_parts p where p.invoice_id = r.id) then
      if h.source = 'manual' then
        -- Ручной итог головы уступает документам (как on conflict в apply_fuel_invoice_totals).
        insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
        select r.m_head, 'fuel_invoice', i.id, 'invoice_manual_replaced_company_merge', null,
               jsonb_build_object('invoice', to_jsonb(i), 'migration', '230')
          from public.fuel_invoices i where i.id = h.id;
      end if;
      update public.fuel_invoice_parts
         set organization_id = r.m_head, invoice_id = h.id
       where invoice_id = r.id;
      delete from public.fuel_invoices where id = r.id;
      -- Пересчёт итога — тот же расчёт, что recalc_fuel_invoice (её право здесь не пройдёт:
      -- у миграции нет пользователя).
      update public.fuel_invoices i
         set net_total = s.net,
             gross_total = s.gross,
             fee_total = s.fee,
             liters_by_product = s.liters,
             invoice_no = s.numbers,
             statement_id = s.last_statement,
             source = 'invoice_pdf'
        from (
          select
            coalesce(sum(p.net_total), 0) as net,
            coalesce(sum(p.gross_total), 0) as gross,
            coalesce(sum(p.fee_total), 0) as fee,
            coalesce(
              (select jsonb_object_agg(k, v)
                 from (
                   select key as k, sum((value)::numeric) as v
                     from public.fuel_invoice_parts pp,
                          lateral jsonb_each_text(pp.liters_by_product)
                    where pp.invoice_id = h.id
                    group by key
                 ) as t),
              '{}'::jsonb
            ) as liters,
            string_agg(nullif(p.invoice_no, ''), ', ' order by p.created_at) as numbers,
            (select p2.statement_id from public.fuel_invoice_parts p2
              where p2.invoice_id = h.id order by p2.created_at desc limit 1) as last_statement
            from public.fuel_invoice_parts p
           where p.invoice_id = h.id
        ) s
       where i.id = h.id;
      n_inv_merged := n_inv_merged + 1;
    else
      -- Итог депо без слагаемых (ручной или до 176) складывать не из чего: остаётся итог
      -- головы, итог депо — снимком в журнал.
      insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
      values (r.m_head, 'fuel_invoice', r.id, 'invoice_dropped_company_merge', null,
              jsonb_build_object('invoice', to_jsonb(r) - 'm_head', 'kept_invoice_id', h.id,
                                 'from_organization_id', r.organization_id, 'migration', '230'));
      delete from public.fuel_invoices where id = r.id;
      n_inv_dropped := n_inv_dropped + 1;
    end if;
  end loop;

  -- 8.4 Цены. Пересечение с ценой головы той же станции/продукта — остаётся цена головы.
  -- По одной строке: две цены разных депо на один период тоже не должны уронить
  -- проверку пересечений (151) — вторая просто найдёт первую уже в голове.
  for r in
    select p.*, o.parent_id as m_head
      from public.fuel_prices p join public.organizations o on o.id = p.organization_id
     where o.parent_id is not null
     order by p.created_at, p.id
  loop
    select q.id into v_keep from public.fuel_prices q
     where q.organization_id = r.m_head and q.provider = r.provider and q.product = r.product
       and q.station_id is not distinct from r.station_id
       and q.valid_from <= r.valid_to and r.valid_from <= q.valid_to
     order by q.valid_from, q.id limit 1;
    if v_keep is null then
      update public.fuel_prices set organization_id = r.m_head where id = r.id;
      n_pr_moved := n_pr_moved + 1;
    else
      insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
      values (r.m_head, 'fuel_price', r.id, 'price_dropped_company_merge', null,
              jsonb_build_object('price', to_jsonb(r) - 'm_head', 'kept_price_id', v_keep,
                                 'from_organization_id', r.organization_id, 'migration', '230'));
      -- Заправки, считавшиеся по цене депо, получают цену головы на свой день. Нетто строки
      -- не трогаем: оно производное и пересчитывается («Пересчитать», импорт, правка цены).
      update public.fuel_transactions t
         set price_id = (
               select q.id from public.fuel_prices q
                where q.organization_id = r.m_head and q.provider = r.provider and q.product = r.product
                  and q.station_id is not distinct from r.station_id
                  and left(t.occurred_local, 10)::date between q.valid_from and q.valid_to
                order by q.valid_from, q.id limit 1)
       where t.price_id = r.id;
      delete from public.fuel_prices where id = r.id;
      n_pr_dropped := n_pr_dropped + 1;
    end if;
  end loop;

  -- 8.5 Находки. Совпадение dedupe_key — остаётся разобранная, при равенстве — более
  -- поздняя по status_at (ничья — голова). Проигравшая — снимком в журнал.
  for r in
    select f.*, o.parent_id as m_head
      from public.fuel_audit_findings f join public.organizations o on o.id = f.organization_id
     where o.parent_id is not null
     order by f.first_seen_at, f.id
  loop
    select f.id, f.status, f.status_at into h from public.fuel_audit_findings f
     where f.organization_id = r.m_head and f.dedupe_key = r.dedupe_key;
    if h.id is null then
      update public.fuel_audit_findings set organization_id = r.m_head where id = r.id;
      n_f_moved := n_f_moved + 1;
    else
      v_depot_wins := (r.status <> 'open' and h.status = 'open')
        or ((r.status <> 'open') = (h.status <> 'open')
            and coalesce(r.status_at, '-infinity'::timestamptz) > coalesce(h.status_at, '-infinity'::timestamptz));
      if v_depot_wins then
        insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
        select r.m_head, 'fuel_audit_finding', f.id, 'finding_dropped_company_merge', null,
               jsonb_build_object('finding', to_jsonb(f), 'kept_finding_id', r.id, 'migration', '230')
          from public.fuel_audit_findings f where f.id = h.id;
        delete from public.fuel_audit_findings where id = h.id;
        update public.fuel_audit_findings set organization_id = r.m_head where id = r.id;
        n_f_moved := n_f_moved + 1;
      else
        insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
        values (r.m_head, 'fuel_audit_finding', r.id, 'finding_dropped_company_merge', null,
                jsonb_build_object('finding', to_jsonb(r) - 'm_head', 'kept_finding_id', h.id,
                                   'from_organization_id', r.organization_id, 'migration', '230'));
        delete from public.fuel_audit_findings where id = r.id;
      end if;
      n_f_dropped := n_f_dropped + 1;
    end if;
  end loop;

  -- 8.6 Настройки аудита. Строка головы остаётся; нет её — самая свежая из депо.
  for r in
    select distinct o.parent_id as m_head
      from public.fuel_audit_settings s join public.organizations o on o.id = s.organization_id
     where o.parent_id is not null
  loop
    if not exists (select 1 from public.fuel_audit_settings where organization_id = r.m_head) then
      insert into public.fuel_audit_settings
      select (jsonb_populate_record(null::public.fuel_audit_settings,
                to_jsonb(s) || jsonb_build_object('id', gen_random_uuid(), 'organization_id', r.m_head))).*
        from public.fuel_audit_settings s join public.organizations o on o.id = s.organization_id
       where o.parent_id = r.m_head
       order by s.updated_at desc, s.id
       limit 1;
      n_set_taken := n_set_taken + 1;
    end if;
    insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
    select r.m_head, 'fuel_audit_settings', s.id, 'settings_dropped_company_merge', null,
           jsonb_build_object('settings', to_jsonb(s), 'from_organization_id', s.organization_id,
                              'migration', '230')
      from public.fuel_audit_settings s join public.organizations o on o.id = s.organization_id
     where o.parent_id = r.m_head;
    delete from public.fuel_audit_settings s using public.organizations o
     where o.id = s.organization_id and o.parent_id = r.m_head;
    get diagnostics v_rows = row_count;
    n_set_dropped := n_set_dropped + v_rows;
  end loop;

  raise notice 'Миграция 230: станции слиты %, перенесены %; выписок %; заправок %; итогов перенесено %, сложено %, снято %; цен перенесено %, снято %; находок перенесено %, снято при совпадении %; настроек взято из депо %, строк депо в журнале %',
    n_st_merged, n_st_moved, n_stmt, n_tx, n_inv_moved, n_inv_merged, n_inv_dropped,
    n_pr_moved, n_pr_dropped, n_f_moved, n_f_dropped, n_set_taken, n_set_dropped;
end
$mv$;

-- ── 9. Данные топлива — только в голове (после переноса) ──────────────────────
create or replace function public.fuel_data_head_only()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  if exists (select 1 from public.organizations o where o.id = new.organization_id and o.parent_id is not null) then
    raise exception 'fuel_data_head_only'
      using errcode = '23514',
            detail = format('%s.organization_id: данные топлива хранятся в головной организации компании (fuelOrgId)', tg_table_name);
  end if;
  return new;
end;
$fn$;
revoke all on function public.fuel_data_head_only() from public, anon, authenticated;

drop trigger if exists fuel_data_head_only on public.fuel_statements;
create trigger fuel_data_head_only before insert or update of organization_id on public.fuel_statements
  for each row execute function public.fuel_data_head_only();
drop trigger if exists fuel_data_head_only on public.fuel_transactions;
create trigger fuel_data_head_only before insert or update of organization_id on public.fuel_transactions
  for each row execute function public.fuel_data_head_only();
drop trigger if exists fuel_data_head_only on public.fuel_invoices;
create trigger fuel_data_head_only before insert or update of organization_id on public.fuel_invoices
  for each row execute function public.fuel_data_head_only();
drop trigger if exists fuel_data_head_only on public.fuel_invoice_parts;
create trigger fuel_data_head_only before insert or update of organization_id on public.fuel_invoice_parts
  for each row execute function public.fuel_data_head_only();
drop trigger if exists fuel_data_head_only on public.fuel_prices;
create trigger fuel_data_head_only before insert or update of organization_id on public.fuel_prices
  for each row execute function public.fuel_data_head_only();
drop trigger if exists fuel_data_head_only on public.fuel_stations;
create trigger fuel_data_head_only before insert or update of organization_id on public.fuel_stations
  for each row execute function public.fuel_data_head_only();
drop trigger if exists fuel_data_head_only on public.fuel_audit_findings;
create trigger fuel_data_head_only before insert or update of organization_id on public.fuel_audit_findings
  for each row execute function public.fuel_data_head_only();
drop trigger if exists fuel_data_head_only on public.fuel_audit_settings;
create trigger fuel_data_head_only before insert or update of organization_id on public.fuel_audit_settings
  for each row execute function public.fuel_data_head_only();

commit;

-- Проверка (после применения):
-- select
--   (select count(*) from pg_proc where proname in ('fuel_read_company_ids','fuel_edit_company_ids',
--      'fuel_data_head_only','fuel_statements_archive_path_check')) as helpers,          -- 4
--   (select count(*) from pg_trigger where tgname = 'fuel_data_head_only') as head_only,  -- 8
--   (select count(*) from pg_policies where tablename like 'fuel_%'
--      and (qual ~ 'fuel_(read|edit)_company_ids' or with_check ~ 'fuel_(read|edit)_company_ids')) as policies, -- 19
--   (select count(*) from pg_policies where schemaname = 'storage' and policyname like 'fuel statements%'
--      and coalesce(qual, with_check) ~ 'fuel_(read|edit)_company_ids') as storage_policies,               -- 3
--   (select count(*) from pg_constraint where conname = 'fuel_statements_archive_path_own') as old_check,  -- 0
--   (select pg_get_function_identity_arguments('public.fuel_company_vehicles'::regproc)) as vehicles_args, -- p_org uuid, p_on date
--   (select count(*) from public.fuel_transactions t join public.organizations o on o.id = t.organization_id
--     where o.parent_id is not null)
--   + (select count(*) from public.fuel_statements t join public.organizations o on o.id = t.organization_id
--     where o.parent_id is not null)
--   + (select count(*) from public.fuel_prices t join public.organizations o on o.id = t.organization_id
--     where o.parent_id is not null)
--   + (select count(*) from public.fuel_stations t join public.organizations o on o.id = t.organization_id
--     where o.parent_id is not null)
--   + (select count(*) from public.fuel_invoices t join public.organizations o on o.id = t.organization_id
--     where o.parent_id is not null) as depot_fuel_rows;                                   -- 0
