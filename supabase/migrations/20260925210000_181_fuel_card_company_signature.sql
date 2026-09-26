-- 181: вторая подпись на передаче топливной карты — тот, кто карту выдаёт или принимает.
--
-- Журнал передач (080) хранил одну подпись: водителя. На бумажном протоколе
-- расписываются обе стороны, и без подписи выдающего запись «карта выдана»
-- держится на слове одного человека (запрос пилотной фирмы 25.09: на всех трёх
-- операциях — выдать, забрать, заменить — нужны две подписи).
--
-- Роль названа так же, как у актов передачи машины (090): company — сторона
-- фирмы. При выдаче она карту отдаёт, при возврате принимает, в обоих случаях
-- представляет фирму. Имя пишем текстом: подписать может владелец, которого нет
-- в штате, — своего employee_id у него нет.
--
-- Старые строки остаются без второй подписи (колонки nullable); что обе подписи
-- обязательны, проверяет server action — журнал append-only, задним числом их
-- не дособрать. Подпись водителя на системных записях (161, ночное
-- освобождение по увольнению) как не было, так и нет.

begin;
set local lock_timeout = '5s';

alter table public.fuel_card_handovers
  add column if not exists company_signature_path text,
  add column if not exists company_signer_name text;

comment on column public.fuel_card_handovers.company_signature_path is
  'Подпись стороны фирмы (выдал/принял) в бакете signatures; null у записей до 181 и у системных.';
comment on column public.fuel_card_handovers.company_signer_name is
  'Кто подписал за фирму — текстом: подписать может и человек вне штата.';

-- Замена карты пишет две строки одной транзакцией (124) — вторая подпись едет
-- туда же. Сигнатура функции меняется, старую убираем: две перегрузки
-- PostgREST выбирает неоднозначно. Новые параметры с default null: миграция
-- применяется в облаке ДО выкладки кода, и в этом окне прежний вызов с семью
-- аргументами обязан работать — иначе замена карт стоит до деплоя.
-- Обязательность подписей держит server action, не база.
drop function if exists public.replace_fuel_card(uuid, uuid, uuid, uuid, date, text, text);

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

commit;
