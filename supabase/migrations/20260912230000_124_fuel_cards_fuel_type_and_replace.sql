-- 124. Топливные карты: тип топлива, замена карты одной транзакцией.
--
-- Решение 12.09: у карты есть тип топлива (дизель, бензин, электро, AdBlue) —
-- пометка как у машин; электро считается в кВт·ч (колонка
-- monthly_limit_liters не переименовывается, единица — по типу). Передача карт
-- делается с реестра меню «выдать / забрать / заменить», как передача авто.
--
-- Замена — это две строки журнала и два обновления держателя. Прогулка 12.09:
-- четыре записи без транзакции дают «половинную замену» (старая карта уже на
-- базе, водитель без карты, новая физически у него). Поэтому функция
-- replace_fuel_card: всё в одной транзакции, обе строки связаны operation_id.
-- security invoker — RLS таблиц работает как для обычного действия.

begin;
set local lock_timeout = '5s';

alter table public.fuel_cards
  add column if not exists fuel_type text not null default 'diesel'
  check (fuel_type in ('diesel', 'petrol', 'electric', 'adblue'));
comment on column public.fuel_cards.fuel_type is
  'diesel | petrol | electric | adblue. Для electric лимит и норма — в кВт·ч (колонка та же).';

alter table public.fuel_card_handovers add column if not exists operation_id uuid;
comment on column public.fuel_card_handovers.operation_id is
  'Одна операция замены = две строки (returned + issued) с общим operation_id.';
create index if not exists fuel_card_handovers_operation_idx
  on public.fuel_card_handovers (organization_id, operation_id);

create or replace function public.replace_fuel_card(
  p_org uuid,
  p_old_card uuid,
  p_new_card uuid,
  p_employee uuid,
  p_occurred_on date,
  p_signature_path text,
  p_note text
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

  insert into public.fuel_card_handovers
    (organization_id, card_id, action, employee_id, occurred_on, signature_path, note, recorded_by, operation_id)
  values
    (p_org, p_old_card, 'returned', p_employee, p_occurred_on, p_signature_path, coalesce(p_note, ''), auth.uid(), v_op),
    (p_org, p_new_card, 'issued', p_employee, p_occurred_on, p_signature_path, coalesce(p_note, ''), auth.uid(), v_op);

  update public.fuel_cards set current_holder_id = null where id = p_old_card and organization_id = p_org;
  update public.fuel_cards set current_holder_id = p_employee where id = p_new_card and organization_id = p_org;
  return v_op;
end;
$$;
revoke all on function public.replace_fuel_card(uuid, uuid, uuid, uuid, date, text, text) from public, anon;
grant execute on function public.replace_fuel_card(uuid, uuid, uuid, uuid, date, text, text) to authenticated;

-- Витрина ассистента: текст из 112 (маски: последние 4 цифры карты, держатель
-- и госномер только при праве на сотрудников/машины), новые колонки в конце.
create or replace view ai.fuel_cards as
select
  c.provider,
  case when length(c.card_number) > 4
       then '•••• ' || right(c.card_number, 4)
       else c.card_number end as card_number,
  c.status,
  c.valid_until,
  (c.valid_until - current_date) as days_left,
  c.monthly_limit_liters,
  c.consumption_norm as norm_l_per_100km,
  case when ai.can_see_employee() then e.full_name end as holder,
  case when ai.can_see_vehicle() then v.plate_number end as holder_vehicle,
  c.fuel_type,
  case when c.fuel_type = 'electric' then 'kWh' else 'l' end as unit
from public.fuel_cards c
left join public.employees e on e.id = c.current_holder_id
left join public.vehicles v on v.assigned_employee_id = c.current_holder_id and not v.is_archived
where c.organization_id = ai.require_org('fuel');

commit;
