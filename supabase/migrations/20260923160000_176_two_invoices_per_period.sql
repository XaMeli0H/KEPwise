-- 176. За половину месяца может прийти НЕ ОДИН счёт, а два.
--
-- Зачем: у клиента так бывает (сказано 23.09). Сегодня итог периода лежит одной
-- строкой `fuel_invoices` с уникальностью «организация + провайдер + период»,
-- поэтому загрузка второго счёта за 01–15 ПЕРЕЗАПИСЫВАЛА первый: нетто, брутто,
-- сбор, литры и номер становились от второго. Заправки при этом складывались —
-- у каждой свой ключ. Итог: строки от двух счетов против суммы одного, вечное
-- красное расхождение и затёртый номер первого документа.
--
-- Решение владельца: второй счёт ДОБАВЛЯЕТСЯ к первому.
--
-- Почему не «просто плюсовать в ту же строку». Откат счёта (168) снимает строки
-- одного документа и удаляет итог периода. Если сумма лежит одним числом, откат
-- второго счёта унёс бы и первый — вернуть было бы нечего. Значит слагаемые надо
-- хранить: по документу на строку.
--
-- Что делаем:
--   * `fuel_invoice_parts` — по строке на КАЖДЫЙ загруженный счёт периода: его
--     номер, его суммы, его литры и его запись в журнале файлов;
--   * `fuel_invoices` остаётся итогом периода (его читают экраны и сверка) и
--     теперь считается суммой слагаемых — функция `recalc_fuel_invoice`;
--   * откат счёта убирает своё слагаемое и пересчитывает итог; ушло последнее —
--     итог удаляется, как и раньше.
--
-- Ручной итог (source='manual') слагаемых не имеет: человек вписал число руками,
-- складывать нечего. Он и дальше живёт как одна строка.
--
-- Модуль доступа: 'fuel'. RLS и права — как у `fuel_invoices` (чтение по модулю
-- или админу, запись по `edit`).
begin;
set local lock_timeout = '5s';

create table if not exists public.fuel_invoice_parts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  invoice_id uuid not null references public.fuel_invoices (id) on delete cascade,
  -- Документ, из которого пришло слагаемое: по нему его и откатывают.
  statement_id uuid not null references public.fuel_statements (id) on delete cascade,
  invoice_no text not null default '',
  net_total numeric(12, 2) not null default 0,
  gross_total numeric(12, 2) not null default 0,
  fee_total numeric(12, 2) not null default 0,
  liters_by_product jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

comment on table public.fuel_invoice_parts is
  'Слагаемые итога периода: по строке на каждый загруженный счёт (176). Два счёта за 01–15 складываются, а откат одного не уносит другой.';

-- Один документ — одно слагаемое: повторная загрузка того же счёта не двоит сумму.
create unique index if not exists fuel_invoice_parts_statement_key
  on public.fuel_invoice_parts (statement_id);
create index if not exists fuel_invoice_parts_org_invoice_idx
  on public.fuel_invoice_parts (organization_id, invoice_id);

alter table public.fuel_invoice_parts enable row level security;

drop policy if exists "fuel_invoice_parts select" on public.fuel_invoice_parts;
create policy "fuel_invoice_parts select" on public.fuel_invoice_parts for select
  using (
    organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
         or organization_id in (select public.module_org_ids('fuel')))
  );

drop policy if exists "fuel_invoice_parts write" on public.fuel_invoice_parts;
create policy "fuel_invoice_parts write" on public.fuel_invoice_parts for all
  using (
    organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
         or organization_id in (select public.edit_org_ids('fuel')))
  )
  with check (
    organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
         or organization_id in (select public.edit_org_ids('fuel')))
  );

grant select, insert, update, delete on public.fuel_invoice_parts to authenticated;

-- Итог периода = сумма слагаемых. Литры складываем по продуктам: у каждого счёта
-- свой набор ключей, и «дизель есть только во втором» — обычное дело.
create or replace function public.recalc_fuel_invoice(p_invoice uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_count integer;
begin
  select count(*) into v_count from public.fuel_invoice_parts where invoice_id = p_invoice;
  if v_count = 0 then
    -- Слагаемых не осталось: итог периода больше ничем не подтверждён.
    delete from public.fuel_invoices where id = p_invoice;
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

-- Перенос того, что уже загружено: у каждого счёта из PDF появляется слагаемое,
-- равное его же итогу. Без этого откат ранее загруженного счёта повёл бы себя
-- по-новому на старых данных.
insert into public.fuel_invoice_parts
  (organization_id, invoice_id, statement_id, invoice_no, net_total, gross_total, fee_total, liters_by_product, created_at)
select i.organization_id, i.id, i.statement_id, coalesce(i.invoice_no, ''),
       i.net_total, coalesce(i.gross_total, 0), coalesce(i.fee_total, 0),
       coalesce(i.liters_by_product, '{}'::jsonb), i.created_at
  from public.fuel_invoices i
 where i.source = 'invoice_pdf' and i.statement_id is not null
on conflict (statement_id) do nothing;

-- Откат счёта: снимает СВОЁ слагаемое, а не весь итог периода.
CREATE OR REPLACE FUNCTION public.delete_fuel_invoice(p_statement uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_org uuid;
  v_uploaded timestamptz;
  v_kind text;
  v_deadline date;
  v_deleted integer;
  v_invoice uuid;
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

  -- 176: у периода может быть НЕСКОЛЬКО счетов. Убираем слагаемое этого
  -- документа и пересчитываем итог; ушло последнее — `recalc_fuel_invoice` сам
  -- удалит строку итога. Раньше здесь стоял delete всей строки, и откат второго
  -- счёта унёс бы вместе с ним первый.
  select invoice_id into v_invoice from public.fuel_invoice_parts where statement_id = p_statement;
  if v_invoice is not null then
    delete from public.fuel_invoice_parts where statement_id = p_statement;
    perform public.recalc_fuel_invoice(v_invoice);
  else
    -- Слагаемых нет: ручной итог или счёт, загруженный до 176.
    delete from public.fuel_invoices where statement_id = p_statement;
  end if;
  delete from public.fuel_statements where id = p_statement;

  perform set_config('kepwise.invoice_rollback', 'off', true);
  return v_deleted;
end $function$;

commit;
