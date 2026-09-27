-- 189. Топливные карты: порядок дат в журнале передач и имена авторов журнала.
--
-- Ночной аудит 26–27.09, раздел «Топливные карты». Две правки на уровне базы:
--
--   1. `replace_fuel_card` (181) принимала дату замены раньше последней записи журнала
--      любой из двух карт. Журнал передач append-only и читается по `occurred_on`
--      (резолвер заправок `holderAt`, лента «История»): возврат 18.09 после выдачи 20.09
--      встаёт в ленту ПЕРЕД выдачей, и заправки с 20.09 навсегда приписываются тому,
--      кому карту выдали, хотя на карте держателя уже нет. Исправить задним числом
--      нельзя — журнал не правится. Решение: отказ `handover_before_last`, если дата
--      раньше последней записи по старой или новой карте. Тот же день разрешён: внутри
--      дня порядок держит время записи (решения 14, 17). Первый слой — server action
--      (`recordHandover`, `replaceFuelCardInner` в cards.ts); функция — второй, потому
--      что пишет обе строки одной транзакцией и зовётся через PostgREST напрямую.
--      Тело — из 181 дословно плюс одна проверка.
--
--   2. `fuel_card_journal_authors(p_org, p_card)` — имена авторов журнала карты.
--      Имена читались из `profiles` клиентом пользователя, а RLS пускает только имена
--      АКТИВНЫХ коллег: строка «PIN просмотрен» теряла имя, если PIN смотрела
--      поддержка KEPwise (платформенный админ не член фирмы), и строка передачи — если
--      членство оформившего потом деактивировали. Журнал хранится 10 лет, «неизвестно
--      кто» в нём недопустимо. Решение: security definer, который отдаёт имя ТОЛЬКО тех,
--      кто стоит автором в журнале этой карты этой организации (передачи и просмотры
--      PIN) — так функция не превращается в справочник имён любых аккаунтов. Признак
--      `is_support` — платформенный админ, не состоящий в этой организации: экран пишет
--      «Поддержка KEPwise», а не личное имя сотрудника провайдера. Право — чтение модуля
--      «Топливо» в этой организации (`current_user_has_module`), иначе 42501.
--
-- Модуль: 'fuel'. Новых таблиц нет.
begin;
set local lock_timeout = '5s';

-- ── 1. replace_fuel_card: дата не раньше последней записи журнала обеих карт ─────────
create or replace function public.replace_fuel_card(
  p_org uuid,
  p_old_card uuid,
  p_new_card uuid,
  p_employee uuid,
  p_occurred_on date,
  p_signature_path text,
  p_note text,
  p_company_signature_path text default null,
  p_company_signer_name text default null
) returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_op uuid := gen_random_uuid();
  v_old record;
  v_new record;
begin
  -- Право на запись по модулю «Топливо» — явно, а не «0 строк = не найдено».
  if not (p_org in (select public.edit_org_ids('fuel')) or p_org in (select public.admin_org_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Сотрудник — из той же организации: иначе в append-only журнале на десять
  -- лет останется чужая ссылка, которую нельзя удалить.
  if p_employee is null or not exists (
    select 1 from public.employees e where e.id = p_employee and e.organization_id = p_org
  ) then
    raise exception 'employee_not_found' using errcode = 'P0002';
  end if;
  select id, status, current_holder_id into v_old
    from public.fuel_cards where id = p_old_card and organization_id = p_org for update;
  select id, status, current_holder_id into v_new
    from public.fuel_cards where id = p_new_card and organization_id = p_org for update;
  if v_old.id is null or v_new.id is null then
    raise exception 'card_not_found' using errcode = 'P0002';
  end if;
  if v_old.current_holder_id is distinct from p_employee then
    raise exception 'card_not_held_by_employee' using errcode = 'P0001';
  end if;
  if v_new.status <> 'active' or v_new.current_holder_id is not null then
    raise exception 'card_not_available' using errcode = 'P0001';
  end if;
  -- 189: дата не раньше последней записи журнала ни одной из двух карт (см. шапку).
  -- Карты уже заблокированы `for update` выше — параллельная передача не проскочит.
  if p_occurred_on is null or exists (
    select 1 from public.fuel_card_handovers h
     where h.organization_id = p_org
       and h.card_id in (p_old_card, p_new_card)
       and h.occurred_on > p_occurred_on
  ) then
    raise exception 'handover_before_last' using errcode = 'P0001';
  end if;

  insert into public.fuel_card_handovers
    (organization_id, card_id, action, employee_id, occurred_on, signature_path, note, recorded_by, operation_id,
     company_signature_path, company_signer_name)
  values
    (p_org, p_old_card, 'returned', p_employee, p_occurred_on, p_signature_path, coalesce(p_note, ''), auth.uid(), v_op,
     p_company_signature_path, p_company_signer_name),
    (p_org, p_new_card, 'issued', p_employee, p_occurred_on, p_signature_path, coalesce(p_note, ''), auth.uid(), v_op,
     p_company_signature_path, p_company_signer_name);

  update public.fuel_cards set current_holder_id = null where id = p_old_card and organization_id = p_org;
  update public.fuel_cards set current_holder_id = p_employee where id = p_new_card and organization_id = p_org;
  return v_op;
end;
$$;

revoke all on function public.replace_fuel_card(uuid, uuid, uuid, uuid, date, text, text, text, text) from public, anon;
grant execute on function public.replace_fuel_card(uuid, uuid, uuid, uuid, date, text, text, text, text) to authenticated;

-- ── 2. Имена авторов журнала карты (передачи + просмотры PIN) ────────────────────────
create or replace function public.fuel_card_journal_authors(p_org uuid, p_card uuid)
returns table (user_id uuid, full_name text, is_support boolean)
language plpgsql
stable
security definer
set search_path = public
as $fn$
begin
  if p_org is null or not public.current_user_has_module(p_org, 'fuel') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
  with authors as (
    select h.recorded_by as uid from public.fuel_card_handovers h
     where h.organization_id = p_org and h.card_id = p_card and h.recorded_by is not null
    union
    select a.user_id from public.fuel_card_pin_access a
     where a.organization_id = p_org and a.card_id = p_card
  )
  select au.uid,
         coalesce(p.full_name, ''),
         (exists (select 1 from public.platform_admins pa where pa.user_id = au.uid)
           and not exists (
             select 1 from public.organization_members m
              where m.organization_id = p_org and m.user_id = au.uid
           ))
    from authors au
    left join public.profiles p on p.id = au.uid;
end;
$fn$;

revoke all on function public.fuel_card_journal_authors(uuid, uuid) from public, anon;
grant execute on function public.fuel_card_journal_authors(uuid, uuid) to authenticated;

commit;
