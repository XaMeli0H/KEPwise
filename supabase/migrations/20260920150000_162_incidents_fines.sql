-- 162. Штрафы (Bußgeld) — первый модуль раздела «ДТП и штрафы».
--
-- Письмо приходит на фирму и называет номер машины. Пока водитель не установлен
-- и Anhörungsbogen не возвращён (7 дней с получения, срок стоит в самом письме),
-- штраф висит на фирме. Кто копит штрафы — сегодня не видно ниоткуда.
--
-- Право отдельное (`incidents`): штрафы ведёт конкретный человек, и давать ему
-- весь автопарк неправильно, а диспетчеру с автопарком не нужны суммы штрафов по
-- людям (решение владельца 20.09, спек § 2.1). Перечня модулей в базе нет: хелперы
-- 116 принимают ключ параметром, поэтому регистрация ключа — целиком в коде.
--
-- Статус НЕ хранится: он выводится из дат чистой функцией fineStatus (спек § 4.1).
-- Хранить статус рядом с датами значит однажды получить «оплачен» без даты оплаты.
--
-- Ошибочный штраф помечается (voided_at / voided_by / void_reason), а не стирается:
-- штраф на чужую машину находят уже после отправки Anhörungsbogen, и след правки
-- должен остаться. Удаление разрешено только у записи без файлов и без единой даты
-- исхода — это держит страж fines_guard_delete, а не только экран.
begin;
set local lock_timeout = '5s';

create table public.fines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- on delete restrict, а не cascade: каскад стёр бы расходы фирмы вместе с машиной.
  -- Экран объясняет причину отказа словами (спек § 4.1).
  vehicle_id uuid not null references public.vehicles (id) on delete restrict,
  -- Момент нарушения, вводится в поясе фирмы. Нарушение в 23:50 по Берлину — день
  -- по Берлину, поэтому timestamptz, а не date: день считает приложение.
  occurred_at timestamptz not null,
  kind text not null default 'other'
    check (kind in ('speed','parking','phone','distance','red_light','other')),
  amount numeric(10,2) check (amount is null or amount >= 0),
  authority text not null default '',
  case_number text not null default '',
  received_on date,
  -- nullable намеренно: у Halterhaftung (парковка) ответа не бывает вовсе, и пустой
  -- срок там — норма. Срок берётся ИЗ ПИСЬМА, «получение + 7» — только подсказка ввода.
  hearing_due_on date,
  payment_due_on date,
  driver_id uuid references public.employees (id) on delete restrict,
  -- Все пять исходов заводятся сразу (четыре значения + null): добавлять значение в
  -- check-constraint потом значит миграция на проде (спек § 3.2).
  --   plan       — по плану туров на тот день
  --   assignment — по журналу закреплений
  --   current    — истории на тот момент нет, подставлен нынешний водитель
  --   manual     — человек выбрал сам
  --   null       — не подставлено
  driver_source text check (driver_source in ('plan','assignment','current','manual')),
  -- Отдельный исход «водитель не установлен, платит фирма». Без него штраф вечно
  -- висел бы в списке «нужен водитель» (решение владельца 20.09).
  driver_unresolved boolean not null default false,
  forwarded_on date,
  paid_on date,
  appealed_on date,
  charged_to_driver boolean not null default false,
  charged_amount numeric(10,2) check (charged_amount is null or charged_amount >= 0),
  voided_at timestamptz,
  voided_by uuid references auth.users (id) on delete set null,
  void_reason text,
  note text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Источник без водителя — бессмыслица: «подставлено планом» и пустой водитель
  -- вместе читались бы как «кто-то был, но кто — забыли».
  constraint fines_source_needs_driver check (driver_id is not null or driver_source is null),
  -- «Не установлен» и названный водитель исключают друг друга.
  constraint fines_unresolved_excludes_driver check (not (driver_unresolved and driver_id is not null)),
  -- Сумма удержания только при самом удержании (спек § 4.1, находка B3).
  constraint fines_charged_amount check (charged_to_driver or charged_amount is null),
  -- Пометка «ошибочный» без причины — это молчаливое стирание.
  constraint fines_void_reason check (
    voided_at is null or length(btrim(coalesce(void_reason, ''))) > 0),
  constraint fines_voided_pair check ((voided_at is null) = (voided_by is null))
);
create index fines_org_idx on public.fines (organization_id);
create index fines_org_occurred_idx on public.fines (organization_id, occurred_at desc);
create index fines_org_vehicle_idx on public.fines (organization_id, vehicle_id, occurred_at desc);
create index fines_org_driver_idx on public.fines (organization_id, driver_id, occurred_at desc);
-- Живые сроки: лента напоминаний спрашивает именно их.
create index fines_org_open_idx on public.fines (organization_id, hearing_due_on, payment_due_on)
  where voided_at is null and paid_on is null;

comment on column public.fines.driver_source is
  'plan | assignment | current | manual | null. current — истории закреплений на тот момент не было, подставлен нынешний водитель; такие строки в статистике отличимы от достоверных.';
comment on column public.fines.amount is
  'Сумма по ТЕКУЩЕМУ постановлению: 35 € предупреждения превращаются в 60 € с пошлинами после Anhörung. Правится, прежнее значение остаётся в audit_log.';

create table public.fine_files (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  fine_id uuid not null references public.fines (id) on delete cascade,
  file_path text not null,
  title text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index fine_files_org_idx on public.fine_files (organization_id);
create index fine_files_fine_idx on public.fine_files (fine_id, created_at);

create trigger fines_set_updated_at
  before update on public.fines
  for each row execute function public.set_updated_at();

-- Страж удаления. Оплаченный штраф — это расход фирмы, его следы не стираются;
-- отправленный Anhörungsbogen — факт переписки с органом. Удалить можно только
-- запись без файлов и без единой даты исхода (спек § 4.1). SECURITY DEFINER:
-- страж обязан видеть файлы независимо от RLS вызывающего, иначе невидимая
-- строка даёт ноль в count и проверка тихо пропускается.
create or replace function public.fines_guard_delete()
returns trigger language plpgsql
security definer set search_path = public
as $$
begin
  -- Удаление ФИРМЫ целиком (delete_organization_cascade, 164) страж не держит:
  -- он защищает запись от человека, а не организацию от её собственного
  -- удаления. organization_id у штрафа — on delete cascade, и без этой строки
  -- фирму с первым же оплаченным штрафом платформа удалить не могла бы вовсе.
  -- Флаг ставит только та security definer функция: из PostgREST set_config
  -- недостижим — та же гарантия, что у kepwise.renumber и kepwise.move.
  if current_setting('kepwise.org_delete', true) = 'on' then
    return old;
  end if;
  if old.forwarded_on is not null or old.paid_on is not null
     or old.appealed_on is not null or old.voided_at is not null then
    raise exception 'fine_has_outcome' using errcode = '42501';
  end if;
  if exists (select 1 from public.fine_files f where f.fine_id = old.id) then
    raise exception 'fine_has_files' using errcode = '42501';
  end if;
  return old;
end;
$$;
revoke all on function public.fines_guard_delete() from public, anon, authenticated;

drop trigger if exists fines_guard_delete on public.fines;
create trigger fines_guard_delete
  before delete on public.fines
  for each row execute function public.fines_guard_delete();

-- ── Права ────────────────────────────────────────────────────────────────────
alter table public.fines enable row level security;
alter table public.fine_files enable row level security;

grant select, insert, update, delete on public.fines to authenticated;
grant select, insert, update, delete on public.fine_files to authenticated;

-- Форма 116 (set-returning), не форма 091: подзапрос без ссылки на строку
-- становится hashed SubPlan и считается один раз на запрос, а не на строку.
create policy "fines select" on public.fines
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('incidents')));

create policy "fines write" on public.fines
  for all to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents')))
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents')));

create policy "fine files select" on public.fine_files
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('incidents')));

create policy "fine files write" on public.fine_files
  for all to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents')))
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents')));

-- ── Файлы штрафов в бакете documents ─────────────────────────────────────────
-- Путь: <org>/incidents/fines/<fine_id>/<файл>.
--
-- Сегодня чтение documents разрешено любому члену организации (008), кроме
-- второго сегмента employee-docs (121); страховки открыты всем — это
-- существующий долг, и копировать его нельзя: Bußgeldbescheid несёт имя водителя
-- и фото с камеры. Образец — 121 (исключение префикса в общей политике плюс своя
-- политика по модулю) и 151 (гейт вставки по праву правки модуля).
--
-- Политики на storage.objects РАЗРЕШАЮЩИЕ и складываются по OR, поэтому узкая
-- политика ничего не закрывает сама: общую надо переписать с исключением.
drop policy if exists "org members read their files" on storage.objects;
create policy "org members read their files" on storage.objects
  for select to authenticated
  using (
    bucket_id = any (array['vehicle-photos', 'damage-photos', 'documents', 'invoices'])
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and not (bucket_id = 'documents' and (storage.foldername(name))[2] = 'employee-docs')
    and not (bucket_id = 'documents' and (storage.foldername(name))[2] = 'incidents')
  );

drop policy if exists "incidents module reads incident files" on storage.objects;
create policy "incidents module reads incident files" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[2] = 'incidents'
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('incidents'))
  );

-- Загрузка: общая политика (последнее определение — 060) переписывается с тем же
-- исключением, рядом — своя по праву правки incidents.
drop policy if exists "org members upload their files" on storage.objects;
create policy "org members upload their files" on storage.objects
  for insert to authenticated
  with check (
    bucket_id in ('vehicle-photos', 'damage-photos', 'documents', 'invoices')
    and (
      public.current_user_is_active_member_direct(
        public.try_cast_uuid((storage.foldername(name))[1])
      )
      or (public.is_platform_admin() and public.has_active_support_session(
        public.try_cast_uuid((storage.foldername(name))[1])
      ))
    )
    and not (bucket_id = 'documents' and (storage.foldername(name))[2] = 'incidents')
  );

drop policy if exists "incidents module uploads incident files" on storage.objects;
create policy "incidents module uploads incident files" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'documents'
    and (storage.foldername(name))[2] = 'incidents'
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('incidents'))
  );

-- Удаление файла политику НЕ получает намеренно: в бакете удаляет только
-- администратор организации («org admins delete their files», 008). У человека с
-- incidents: edit без админства удаление пользовательским клиентом дало бы ноль
-- строк без ошибки — строка fine_files исчезла бы, а файл остался навсегда.
-- Поэтому удаление идёт служебным ключом ПОСЛЕ гарда (спек § 3.4, action
-- deleteFineFile).

-- ── Переезд машины между депо ────────────────────────────────────────────────
-- move_vehicle_to_location переписывает организацию поимённо по двадцати с лишним
-- таблицам, и новые туда сами не попадут (находка A3). Штраф едет за машиной: он
-- про машину, и в её карточке должен остаться. При переезде ЧЕЛОВЕКА штраф
-- остаётся с машиной, а driver_id продолжает указывать на него.
--
-- Функция переписана целиком из 150 (create or replace требует всего тела);
-- изменены только строки, помеченные «162». `accidents` и `accident_signatures`
-- появятся в фазе 2 и допишутся тогда же — ссылаться на несуществующие таблицы
-- здесь нельзя. Права на функцию (132) create or replace сохраняет.
create or replace function public.move_vehicle_to_location(p_vehicle uuid, p_target uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_source uuid;
  v_company uuid;
  v_target_company uuid;
  v_fleet text;
  v_new_fleet text;
  v_driver uuid;
  v_driver_org uuid;
  v_unassigned boolean := false;
  v_seq integer;
begin
  select organization_id, fleet_number, assigned_employee_id into v_source, v_fleet, v_driver
    from public.vehicles where id = p_vehicle for update;
  if v_source is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_source = p_target then raise exception 'same_location' using errcode = '22023'; end if;
  select coalesce(parent_id, id) into v_company from public.organizations where id = v_source;
  select coalesce(parent_id, id) into v_target_company from public.organizations where id = p_target;
  if v_target_company is null or v_target_company <> v_company then
    raise exception 'other_company' using errcode = '42501';
  end if;
  perform public.company_admin_or_raise(v_company);

  -- Номер парка: занят в целевой — следующий из её счётчика.
  v_new_fleet := v_fleet;
  if exists (select 1 from public.vehicles where organization_id = p_target and fleet_number = v_fleet) then
    update public.organizations set vehicle_seq = vehicle_seq + 1 where id = p_target returning vehicle_seq into v_seq;
    v_new_fleet := v_seq::text;
  end if;

  -- Водитель из другой локации — закрепление снимаем.
  if v_driver is not null then
    select organization_id into v_driver_org from public.employees where id = v_driver;
    if v_driver_org is distinct from p_target then v_unassigned := true; end if;
  end if;

  -- keep_fleet_number (063) не даёт менять номер через UPDATE; переезд — единственное
  -- законное исключение, и триггер пропускает его по локальному флагу транзакции.
  perform set_config('kepwise.renumber', 'on', true);
  update public.vehicles
     set organization_id = p_target,
         fleet_number = v_new_fleet,
         assigned_employee_id = case when v_unassigned then null else assigned_employee_id end
   where id = p_vehicle;
  perform set_config('kepwise.renumber', 'off', true);

  update public.vehicle_documents set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_tasks set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_odometer_entries set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_status_events set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_inspections set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_damage_inspections set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_damage_repairs set organization_id = p_target where vehicle_id = p_vehicle;
  update public.vehicle_handovers set organization_id = p_target where vehicle_id = p_vehicle;
  -- 150: снятый водитель больше не ездит на машине — открытое закрепление закрываем
  -- моментом переезда, иначе история («кто ездил») показывала бы его по сей день.
  -- Машина без водителя с открытой строкой (висящая запись) закрывается тем же.
  if v_unassigned or v_driver is null then
    update public.vehicle_assignments
       set released_at = now()
     where vehicle_id = p_vehicle and released_at is null;
  end if;
  -- 150: смену organization_id истории страж пропускает только под флагом переезда.
  perform set_config('kepwise.move', 'on', true);
  update public.vehicle_assignments set organization_id = p_target where vehicle_id = p_vehicle;
  perform set_config('kepwise.move', 'off', true);
  update public.vehicle_telematics_map set organization_id = p_target where vehicle_id = p_vehicle;
  update public.fuel_entries set organization_id = p_target where vehicle_id = p_vehicle;
  update public.repairs set organization_id = p_target where vehicle_id = p_vehicle;
  update public.insurance_policies set organization_id = p_target where vehicle_id = p_vehicle;
  update public.notifications set organization_id = p_target where vehicle_id = p_vehicle;
  update public.workshop_movements set organization_id = p_target where vehicle_id = p_vehicle;
  -- 162: штраф едет за машиной.
  update public.fines set organization_id = p_target where vehicle_id = p_vehicle;

  -- Дочерние таблицы без vehicle_id — через родителя.
  update public.vehicle_damage_marks m set organization_id = p_target
    from public.vehicle_damage_inspections i
   where i.id = m.inspection_id and i.vehicle_id = p_vehicle;
  update public.vehicle_damage_signatures s set organization_id = p_target
    from public.vehicle_damage_inspections i
   where i.id = s.inspection_id and i.vehicle_id = p_vehicle;
  update public.vehicle_damage_inspection_completions c set organization_id = p_target
    from public.vehicle_damage_inspections i
   where i.id = c.inspection_id and i.vehicle_id = p_vehicle;
  update public.vehicle_damage_report_hashes h set organization_id = p_target
   where h.inspection_id in (select id from public.vehicle_damage_inspections where vehicle_id = p_vehicle)
      or h.repair_id in (select id from public.vehicle_damage_repairs where vehicle_id = p_vehicle);
  update public.vehicle_damage_repair_items it set organization_id = p_target
    from public.vehicle_damage_repairs r
   where r.id = it.repair_id and r.vehicle_id = p_vehicle;
  update public.vehicle_handover_signatures s set organization_id = p_target
    from public.vehicle_handovers h
   where h.id = s.handover_id and h.vehicle_id = p_vehicle;
  update public.vehicle_handover_photos p set organization_id = p_target
    from public.vehicle_handovers h
   where h.id = p.handover_id and h.vehicle_id = p_vehicle;
  update public.vehicle_handover_report_hashes rh set organization_id = p_target
    from public.vehicle_handovers h
   where h.id = rh.handover_id and h.vehicle_id = p_vehicle;
  update public.insurance_premiums pr set organization_id = p_target
    from public.insurance_policies pol
   where pol.id = pr.policy_id and pol.vehicle_id = p_vehicle;
  update public.insurance_files f set organization_id = p_target
    from public.insurance_policies pol
   where pol.id = f.policy_id and pol.vehicle_id = p_vehicle;
  update public.repair_parts rp set organization_id = p_target
    from public.repairs r
   where r.id = rp.repair_id and r.vehicle_id = p_vehicle;
  -- 162: файлы штрафа — через родителя.
  update public.fine_files ff set organization_id = p_target
    from public.fines fn
   where fn.id = ff.fine_id and fn.vehicle_id = p_vehicle;

  return jsonb_build_object(
    'from', v_source, 'to', p_target,
    'fleet_number', v_new_fleet, 'fleet_number_before', v_fleet,
    'fleet_number_changed', v_new_fleet <> v_fleet,
    'driver_unassigned', v_unassigned
  );
end;
$$;

commit;
