-- 168. Счёт Hoyer (PDF) как первичный источник заправок.
--
-- Зачем: выписка xlsx нарезана по календарю, счёт — по своему периоду, и
-- заправка последнего дня уезжает в соседний счёт; сведение в ноль не сходится.
-- У счёта, в отличие от выписки, есть четыре уровня контрольных сумм.
-- Решение: счёт НИЧЕГО не перевешивает. Строка помнит свой `statement_id`, а
-- счёт дописывает ей денежные колонки `doc_*` — ОДИН РАЗ (write-once), и
-- обнуляет их только откат счёта. Иначе откат счёта уносил бы строки выписки,
-- вернуть которые нечем. Спек: docs/superpowers/specs/2026-09-21-hoyer-invoice-import-design.md
-- Модуль доступа: 'fuel'. Политики — как в 151, через хелперы 116.
--
-- Разрешение на обнуление `doc_*` — локальный флаг транзакции
-- `kepwise.invoice_rollback`, и ставит его только `delete_fuel_invoice` ниже.
-- Почему флаг, а не «ветка service_role» стража: `security definer` меняет права,
-- но НЕ меняет `request.jwt.claims` — под сессией человека там по-прежнему
-- `authenticated`, и страж отказал бы самой откатывающей функции. Из PostgREST
-- `set_config` недостижим — та же гарантия, что у `kepwise.renumber` (132),
-- `kepwise.move` (135/150) и `kepwise.org_delete` (164).

begin;
set local lock_timeout = '5s';

-- ── Выписка/счёт ─────────────────────────────────────────────────────────────
alter table public.fuel_statements
  add column if not exists source_kind text not null default 'umsatzliste_xlsx'
    check (source_kind in ('umsatzliste_xlsx', 'invoice_pdf')),
  add column if not exists invoice_no text not null default '',
  add column if not exists invoice_date date,
  add column if not exists doc_period_from date,
  add column if not exists doc_period_to date;

comment on column public.fuel_statements.doc_period_from is
  'Дата первой строки ДОКУМЕНТА (справочно). Ось модуля — календарные половины месяца, см. invoicePeriodFor.';

-- Номер счёта уникален в организации, но только там, где он есть: у старых
-- выписок его нет вовсе, и полный уникальный индекс запретил бы вторую.
create unique index if not exists fuel_statements_invoice_no_uq
  on public.fuel_statements (organization_id, invoice_no)
  where invoice_no <> '';

-- Путь архива: расширение по виду источника. Прежнее ограничение зашивало .xlsx.
alter table public.fuel_statements
  drop constraint if exists fuel_statements_archive_path_own;
alter table public.fuel_statements
  add constraint fuel_statements_archive_path_own check (
    archive_path is null
    or archive_path = organization_id::text || '/fuel-statements/' || id::text
       || case when source_kind = 'invoice_pdf' then '.pdf' else '.xlsx' end);

-- Страж update сверяет ЯВНЫЙ список колонок — новые пять обязаны в него войти,
-- иначе сессия человека переписала бы invoice_no и обошла проверку «уже загружен».
create or replace function public.fuel_statements_guard_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  if row(new.id, new.organization_id, new.provider, new.file_name, new.file_sha256, new.period_from, new.period_to,
         new.rows_total, new.rows_new, new.rows_known, new.uploaded_by, new.uploaded_at,
         new.source_kind, new.invoice_no, new.invoice_date, new.doc_period_from, new.doc_period_to)
     is distinct from
     row(old.id, old.organization_id, old.provider, old.file_name, old.file_sha256, old.period_from, old.period_to,
         old.rows_total, old.rows_new, old.rows_known, old.uploaded_by, old.uploaded_at,
         old.source_kind, old.invoice_no, old.invoice_date, old.doc_period_from, old.doc_period_to) then
    raise exception 'fuel_statements: only archive_path is mutable' using errcode = '42501';
  end if;
  if new.archive_path is distinct from old.archive_path
     and (old.archive_path is not null
       or new.archive_path is distinct from new.organization_id::text || '/fuel-statements/' || new.id::text
          || case when new.source_kind = 'invoice_pdf' then '.pdf' else '.xlsx' end) then
    raise exception 'fuel_statements: archive_path is set once to its own path' using errcode = '42501';
  end if;
  return new;
end $$;

-- Политика загрузки файла тоже зашивала .xlsx: без правки PDF молча отказывает RLS.
drop policy if exists "fuel statements upload files" on storage.objects;
create policy "fuel statements upload files" on storage.objects for insert to authenticated
  with check (bucket_id = 'imports'
    and (storage.foldername(name))[2] = 'fuel-statements'
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and (public.try_cast_uuid((storage.foldername(name))[1]) in (select public.admin_org_ids())
      or public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('fuel')))
    and exists (
      select 1 from public.fuel_statements s
       where s.organization_id = public.try_cast_uuid((storage.foldername(name))[1])
         and s.archive_path is null
         and name = s.organization_id::text || '/fuel-statements/' || s.id::text
                 || case when s.source_kind = 'invoice_pdf' then '.pdf' else '.xlsx' end));

-- ── Заправки: денежные колонки документа ─────────────────────────────────────
-- Цены на колонке (Säulenpreis) в счёте нет вовсе: колонка становится nullable,
-- и все её читатели обязаны отличать «нет значения» от нуля.
alter table public.fuel_transactions alter column pump_amount_gross drop not null;

alter table public.fuel_transactions
  add column if not exists doc_statement_id uuid references public.fuel_statements (id) on delete set null,
  add column if not exists doc_net_price numeric(8, 4),
  add column if not exists doc_net_amount numeric(10, 2),
  add column if not exists doc_gross_amount numeric(10, 2),
  add column if not exists doc_vat_rate numeric(5, 2);

create index if not exists fuel_transactions_doc_statement_idx
  on public.fuel_transactions (organization_id, doc_statement_id);

comment on column public.fuel_transactions.doc_statement_id is
  'Счёт, подтвердивший строку. Строка при этом ОСТАЁТСЯ на своём statement_id: счёт не перевешивает (168).';

-- Страж: `doc_*` пишутся один раз. NULL → значение можно, значение → другое нет.
-- Обнуляет только delete_fuel_invoice — под флагом kepwise.invoice_rollback.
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
  -- Два исключения, оба — локальные флаги транзакции, недостижимые из PostgREST:
  --   kepwise.invoice_rollback — откат счёта (delete_fuel_invoice ниже) снимает
  --     подтверждение со строк выписки; без него страж отказал бы самому откату,
  --     потому что security definer роль сессии не меняет (claims.role остаётся
  --     'authenticated');
  --   kepwise.org_delete (164) — удаление фирмы целиком: doc_statement_id живёт
  --     на `on delete set null`, и каскад от organizations идёт тем же UPDATE.
  --     Страж защищает ЗАПИСЬ от человека, а не организацию от её удаления.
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
end $$;

-- ── Итоги счёта ──────────────────────────────────────────────────────────────
alter table public.fuel_invoices
  add column if not exists statement_id uuid references public.fuel_statements (id) on delete set null,
  add column if not exists source text not null default 'manual' check (source in ('manual', 'invoice_pdf')),
  add column if not exists fee_total numeric(10, 2) not null default 0,
  add column if not exists liters_by_product jsonb not null default '{}'::jsonb;

-- ── Откат счёта ──────────────────────────────────────────────────────────────
-- Удаляет ТОЛЬКО свои строки и снимает подтверждение с чужих: строки выписки,
-- которые счёт лишь дополнил, остаются на месте. Окно — до конца следующего
-- квартала (решение владельца 21.09): бухгалтер проверяет счета при закрытии
-- квартала, и тридцати дней ему не хватает.
create or replace function public.delete_fuel_invoice(p_statement uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_org uuid;
  v_uploaded timestamptz;
  v_kind text;
  v_deadline date;
  v_deleted integer;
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
  if not public.current_user_can_edit_module(v_org, 'fuel') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Конец следующего квартала от загрузки.
  v_deadline := (date_trunc('quarter', v_uploaded)::date + interval '6 months' - interval '1 day')::date;
  if current_date > v_deadline then
    raise exception 'statement_too_old' using errcode = '22023';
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

  delete from public.fuel_invoices where statement_id = p_statement;
  delete from public.fuel_statements where id = p_statement;

  perform set_config('kepwise.invoice_rollback', 'off', true);
  return v_deleted;
end $$;
revoke all on function public.delete_fuel_invoice(uuid) from public, anon;
grant execute on function public.delete_fuel_invoice(uuid) to authenticated;

comment on function public.delete_fuel_invoice(uuid) is
  'Откат счёта (168): удаляет строки САМОГО счёта, снимает doc_* с дополненных строк выписки, снимает итог. Окно — до конца следующего квартала.';

commit;
