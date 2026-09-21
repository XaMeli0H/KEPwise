-- 164. ДТП (Unfallbericht) — вторая половина раздела «ДТП и штрафы».
--
-- Сегодня ДТП оформляется на бумаге (синий бланк Europäischer Unfallbericht),
-- потом перепечатывается, страховой сообщают по памяти (срок — 7 дней),
-- повреждения заводятся отдельным актом, ремонт — отдельно, а какой полис
-- покрывает машину — вспоминают. Всё это в программе уже есть по частям;
-- 164 добавляет только то, чего нет: само происшествие и его связи.
--
-- Право — тот же `incidents`, что у штрафов (162). Нового ключа модуля нет:
-- хелперы 116 принимают ключ параметром, перечня модулей в базе нет нигде.
--
-- ПЕРСОНАЛЬНЫЕ ДАННЫЕ ТРЕТЬИХ ЛИЦ. Колонки other_* и witnesses — первые в
-- продукте данные людей, которые в фирме НЕ работают и согласия не давали.
-- Основание — ст. 6(1)(f) DSGVO (Geltendmachung und Abwehr von Ansprüchen
-- aus dem Unfall), срок хранения — по docs/legal/Loeschkonzept.md вместе с
-- перепиской по страховому случаю. Поэтому:
--   • читает их ТОЛЬКО модуль incidents — не «любой член фирмы», как documents
--     до 121/162; правило то же, что у Bußgeldbescheid;
--   • в audit_log они не попадают НИКОГДА (журнал читает любой член фирмы,
--     116:141-144) — там только факт «поле изменено»;
--   • в витрину ассистента (ai_*) не попадают вовсе: витрины у раздела нет и в
--     фазе 3 данные второй стороны в неё не выносятся.
--
-- Статус ДТП, как и статус штрафа, НЕ хранится: он выводится из дат чистой
-- функцией accidentStatus. Хранить его рядом с датами значит однажды получить
-- «урегулировано» без даты урегулирования.
--
-- ДТП НЕ УДАЛЯЕТСЯ вовсе (спек § 7, в отличие от штрафа): документ уходит
-- страховой в первые дни, и запись, по которой уже собран Unfallbericht,
-- стирать нечем. Ошибка помечается voided_at + причиной.
begin;
set local lock_timeout = '5s';

create table public.accidents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- on delete restrict, как у fines: каскад стёр бы страховой случай вместе с
  -- машиной, а машину после ДТП как раз и списывают.
  vehicle_id uuid not null references public.vehicles (id) on delete restrict,
  -- Момент — timestamptz: столкновение в 23:50 по Берлину принадлежит
  -- берлинскому дню, а день считает приложение (спек § 7).
  occurred_at timestamptz not null,
  driver_id uuid references public.employees (id) on delete restrict,
  -- Те же пять исходов, что у штрафа (спек § 3.2): правило подсказки одно на
  -- продукт, и значения обязаны совпадать — иначе статистика достоверности
  -- разъедется между двумя таблицами.
  driver_source text check (driver_source in ('plan','assignment','current','manual')),

  -- ── Место ────────────────────────────────────────────────────────────────
  -- Текст обязателен по смыслу, но не по констрейнту: первый шаг потока «на
  -- месте» сохраняется до того, как человек успел что-то напечатать, и
  -- отказать ему в сохранении значит потерять момент и машину.
  location_text text not null default '',
  -- GPS браузера. Отдельными числами, а не point: по ним ничего не ищут, зато
  -- их показывают ссылкой на карту и печатают в бланк.
  lat double precision check (lat is null or (lat >= -90 and lat <= 90)),
  lng double precision check (lng is null or (lng >= -180 and lng <= 180)),
  -- Обе координаты или ни одной: одна широта без долготы — не место, а мусор.
  constraint accidents_latlng_pair check ((lat is null) = (lng is null)),

  description text not null default '',
  police_called boolean not null default false,
  police_case_number text not null default '',
  -- Номер дела полиции без вызова полиции — след ошибки ввода, а не факт.
  constraint accidents_police_case check (police_called or police_case_number = ''),

  -- ── Вторая сторона (ПДн третьих лиц, см. шапку) ──────────────────────────
  -- Отдельными полями, а не одной строкой: по номеру и страховой потом ищут —
  -- тот же принцип, что в 144 (other_party_name/plate/insurer).
  other_name text not null default '',
  other_address text not null default '',
  other_insurer text not null default '',
  other_policy_number text not null default '',
  other_make text not null default '',
  other_plate text not null default '',
  -- Свидетели: [{ "name": "...", "contact": "..." }]. jsonb, а не таблица: их
  -- не ищут, не считают и не связывают ни с чем — только печатают в бланк.
  witnesses jsonb not null default '[]'::jsonb,
  constraint accidents_witnesses_array check (jsonb_typeof(witnesses) = 'array'),

  -- ── Вина ─────────────────────────────────────────────────────────────────
  -- Та же тройка, что в 144, чтобы повреждение и ДТП не спорили друг с другом.
  fault text not null default 'unknown' check (fault in ('ours','third_party','unknown')),

  -- ── Страховая и деньги ───────────────────────────────────────────────────
  -- on delete set null: полис удалят (расторгли, завели заново) — ДТП остаётся,
  -- и снимок франшизы вместе с ним. Каскад стёр бы страховой случай.
  policy_id uuid references public.insurance_policies (id) on delete set null,
  -- Снимок Selbstbeteiligung на момент ДТП: полис потом продлевают с другой
  -- франшизой, а платили мы по той, что действовала (спек § 5.1).
  deductible numeric(10,2) check (deductible is null or deductible >= 0),
  insurer_amount numeric(12,2) check (insurer_amount is null or insurer_amount >= 0),
  company_amount numeric(12,2) check (company_amount is null or company_amount >= 0),
  insurer_reported_on date,
  settled_on date,
  -- Урегулировано без сообщения страховой — противоречие: значит одну из дат
  -- поставили не глядя, и срок в ленте погас молча.
  constraint accidents_settled_needs_report check (settled_on is null or insurer_reported_on is not null),

  -- Последний собранный PDF. Пересборка кладёт НОВЫЙ файл рядом (старый мог
  -- уже уйти страховой), поэтому здесь указатель, а не история (спек § 5.3).
  report_path text,
  report_built_at timestamptz,

  voided_at timestamptz,
  voided_by uuid references auth.users (id) on delete set null,
  void_reason text,

  note text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Источник без водителя — бессмыслица (то же правило, что в 162).
  constraint accidents_source_needs_driver check (driver_id is not null or driver_source is null),
  constraint accidents_void_reason check (
    voided_at is null or length(btrim(coalesce(void_reason, ''))) > 0),
  constraint accidents_voided_pair check ((voided_at is null) = (voided_by is null))
);

create index accidents_org_idx on public.accidents (organization_id);
create index accidents_org_occurred_idx on public.accidents (organization_id, occurred_at desc);
create index accidents_org_vehicle_idx on public.accidents (organization_id, vehicle_id, occurred_at desc);
create index accidents_org_driver_idx on public.accidents (organization_id, driver_id, occurred_at desc);
-- Живой срок «сообщить страховой»: лента напоминаний спрашивает именно это.
create index accidents_org_unreported_idx on public.accidents (organization_id, occurred_at)
  where voided_at is null and insurer_reported_on is null;

comment on column public.accidents.deductible is
  'Снимок Selbstbeteiligung полиса НА МОМЕНТ ДТП: полис продлевают с другой франшизой, а платили по той, что действовала.';
comment on column public.accidents.other_name is
  'Персональные данные третьего лица (не сотрудника). Ст. 6(1)(f) DSGVO — Schadensregulierung. Срок хранения — docs/legal/Loeschkonzept.md. В audit_log и витрины ассистента не попадает.';
comment on column public.accidents.witnesses is
  'Свидетели: [{name, contact}] — персональные данные третьих лиц, см. комментарий к other_name.';
comment on column public.accidents.fault is
  'ours | third_party | unknown — та же тройка, что в 144: повреждение и ДТП не должны спорить.';

-- ── Подписи ──────────────────────────────────────────────────────────────────
-- По образцу подписей актов повреждений (044): улика, только вставка и чтение.
-- Уникальности по (accident_id, role) НЕТ намеренно: подпись на обочине
-- выходит смазанной, и переподписать надо уметь. Правки у улики быть не может
-- (политики update нет по устройству), поэтому переподпись — НОВАЯ строка, а
-- PDF берёт последнюю по signed_at (latestSignatures). Старый файл остаётся:
-- в бакете signatures удаления нет ни у кого, и это правильно.
create table public.accident_signatures (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  accident_id uuid not null references public.accidents (id) on delete cascade,
  role text not null check (role in ('driver','other_party')),
  signer_name text not null default '',
  signature_path text not null,
  signed_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete set null
);
create index accident_signatures_org_idx on public.accident_signatures (organization_id);
create index accident_signatures_accident_idx on public.accident_signatures (accident_id, role, signed_at desc);

-- ── Связь с актами повреждений ───────────────────────────────────────────────
-- ОТДЕЛЬНАЯ таблица, а не колонка accident_id в акте (спек § 5.1, находка A5).
-- У актов повреждений есть только вставка и чтение — политики правки нет ПО
-- УСТРОЙСТВУ (077:37-46, 116:662-664), — поэтому колонку можно было бы
-- проставить лишь в момент создания акта. А порядок событий обратный: водитель
-- отмечает повреждения вечером обычным потоком, ДТП заводят утром. Отдельная
-- таблица связывает в любом порядке и позволяет несколько актов на одно ДТП.
--
-- Удаление связи РАЗРЕШЕНО (в отличие от самого ДТП): связь — указатель, а не
-- улика. Прицепили не тот акт — отцепили; сам акт при этом не меняется вовсе.
create table public.accident_damage_inspections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  accident_id uuid not null references public.accidents (id) on delete cascade,
  inspection_id uuid not null references public.vehicle_damage_inspections (id) on delete cascade,
  linked_by uuid references auth.users (id) on delete set null,
  linked_at timestamptz not null default now(),
  unique (accident_id, inspection_id)
);
create index accident_damage_inspections_org_idx on public.accident_damage_inspections (organization_id);
create index accident_damage_inspections_inspection_idx on public.accident_damage_inspections (inspection_id);

create trigger accidents_set_updated_at
  before update on public.accidents
  for each row execute function public.set_updated_at();

-- ── Страж удаления ───────────────────────────────────────────────────────────
-- ДТП не удаляется никогда: по нему уже мог уйти Unfallbericht страховой, и
-- запись — часть переписки по страховому случаю. Ошибка помечается voided_at.
-- Экран объясняет это словами, но держит правило база.
create or replace function public.accidents_guard_delete()
returns trigger language plpgsql
as $$
begin
  -- Исключение ровно одно: удаление ФИРМЫ целиком (delete_organization_cascade
  -- ниже). Страж защищает запись от человека, а не организацию от её
  -- собственного удаления: organization_id у ДТП — on delete cascade, и без
  -- этой строки платформа не смогла бы удалить ни одну фирму, где ДТП хоть раз
  -- заводили. Флаг ставит только та security definer функция: из PostgREST
  -- set_config недостижим — та же гарантия, что у kepwise.renumber и
  -- kepwise.move.
  if current_setting('kepwise.org_delete', true) = 'on' then
    return old;
  end if;
  raise exception 'accident_not_deletable' using errcode = '42501';
end;
$$;
revoke all on function public.accidents_guard_delete() from public, anon, authenticated;

drop trigger if exists accidents_guard_delete on public.accidents;
create trigger accidents_guard_delete
  before delete on public.accidents
  for each row execute function public.accidents_guard_delete();

-- ── Права ────────────────────────────────────────────────────────────────────
alter table public.accidents enable row level security;
alter table public.accident_signatures enable row level security;
alter table public.accident_damage_inspections enable row level security;

-- Без delete: ДТП не удаляется никогда, и второй рубеж — отсутствие права, а не
-- только триггер (если страж однажды пересоздадут без ветки raise, RLS не пропустит).
grant select, insert, update on public.accidents to authenticated;
grant select, insert on public.accident_signatures to authenticated;
grant select, insert, delete on public.accident_damage_inspections to authenticated;

-- Форма 116 (set-returning), не форма 091.
create policy "accidents select" on public.accidents
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('incidents')));

create policy "accidents write" on public.accidents
  for all to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents')))
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents')));

-- Подписи: вставка и чтение, без update и delete — улика (044).
create policy "accident signatures select" on public.accident_signatures
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('incidents')));

create policy "accident signatures insert" on public.accident_signatures
  for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents')));

create policy "accident damage links select" on public.accident_damage_inspections
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('incidents')));

create policy "accident damage links insert" on public.accident_damage_inspections
  for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents')));

create policy "accident damage links delete" on public.accident_damage_inspections
  for delete to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents')));

-- ── Переезд машины между депо ────────────────────────────────────────────────
-- Функция переписана целиком из 162 (create or replace требует всего тела);
-- изменены только строки, помеченные «164»: ДТП, его подписи и связи с актами
-- едут за машиной так же, как штраф (162) и остальные дочерние таблицы.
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
  -- 164: ДТП едет за машиной. При переезде ЧЕЛОВЕКА ДТП остаётся с машиной, а
  -- driver_id продолжает указывать на него — как и у штрафа.
  update public.accidents set organization_id = p_target where vehicle_id = p_vehicle;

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
  -- 164: подписи и связи с актами — через родителя.
  update public.accident_signatures s set organization_id = p_target
    from public.accidents a
   where a.id = s.accident_id and a.vehicle_id = p_vehicle;
  update public.accident_damage_inspections l set organization_id = p_target
    from public.accidents a
   where a.id = l.accident_id and a.vehicle_id = p_vehicle;

  return jsonb_build_object(
    'from', v_source, 'to', p_target,
    'fleet_number', v_new_fleet, 'fleet_number_before', v_fleet,
    'fleet_number_changed', v_new_fleet <> v_fleet,
    'driver_unassigned', v_unassigned
  );
end;
$$;

-- ── Граница организации у связей ─────────────────────────────────────────────
-- Политика вставки проверяет только СВОЙ organization_id строки, а FK — лишь то,
-- что чужой id где-то существует. Значит, человек с правом incidents мог, зная
-- UUID чужого акта повреждений (из ссылки, скриншота, старой выгрузки), привязать
-- его к своему ДТП: строка легла бы в базу молча и ничем не отличалась бы от
-- законной. Сама по себе она чужих полей не открывает — RLS акта на месте, — но
-- любой будущий отчёт или платформенный инструмент, читающий связь через
-- service_role или security definer, утащил бы данные чужой фирмы в документ
-- нашей. Найдено сторожем миграций 20.09, до применения в облаке.
--
-- Почему триггер, а не условие в политике: подзапрос в политике читается ПРАВАМИ
-- ЗАПРОСИВШЕГО, а `vehicle_damage_inspections` право `incidents` не открывает
-- (116:662-664 требует inspection или fleet). Условие в политике закрыло бы
-- законный путь вместе с чужим — именно поэтому у раздела и есть узкое служебное
-- чтение. Триггер security definer сверяет организации, не раздавая прав.
create or replace function public.accident_link_same_org()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_accident_org uuid;
  v_inspection_org uuid;
begin
  select organization_id into v_accident_org from public.accidents where id = new.accident_id;
  if v_accident_org is null or v_accident_org <> new.organization_id then
    raise exception 'accident_cross_org' using errcode = '42501';
  end if;

  if tg_table_name = 'accident_damage_inspections' then
    select organization_id into v_inspection_org
      from public.vehicle_damage_inspections where id = new.inspection_id;
    if v_inspection_org is null or v_inspection_org <> new.organization_id then
      raise exception 'accident_cross_org' using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;
revoke all on function public.accident_link_same_org() from public, anon, authenticated;

drop trigger if exists accident_damage_inspections_same_org on public.accident_damage_inspections;
create trigger accident_damage_inspections_same_org
  before insert or update on public.accident_damage_inspections
  for each row execute function public.accident_link_same_org();

drop trigger if exists accident_signatures_same_org on public.accident_signatures;
create trigger accident_signatures_same_org
  before insert or update on public.accident_signatures
  for each row execute function public.accident_link_same_org();

-- Индекс под FK на полис: без него простановка NULL при удалении полиса идёт
-- последовательным сканом ДТП (заметка сторожа миграций).
create index if not exists accidents_policy_idx on public.accidents (organization_id, policy_id);

-- ── Шаг «Повреждения» обязателен ─────────────────────────────────────────────
-- Решение владельца 20.09: при оформлении ДТП повреждения отмечаются сразу, а не
-- «потом из карточки машины». Шаг закрыт либо привязанным актом повреждений
-- (accident_damage_inspections), либо явным «своих повреждений нет» — случай,
-- когда задели чужую машину, а наша цела. Без закрытого шага подписи и бланк
-- не собираются (правило — reportReadiness, гард — signAccident/buildUnfallbericht).
-- Отметка с автором и временем: это утверждение человека, а не пустота.
alter table public.accidents
  add column if not exists no_own_damage_at timestamptz,
  add column if not exists no_own_damage_by uuid references auth.users (id) on delete set null,
  add constraint accidents_no_own_damage_pair check ((no_own_damage_at is null) = (no_own_damage_by is null));

-- ── Удаление компании целиком ────────────────────────────────────────────────
-- Платформенный кабинет удаляет фирму (и депо) одним `delete from organizations`
-- — каскадом уходят все её данные. С 162/164 каскад упирался в стражей удаления:
-- ДТП не удаляется НИКОГДА, штраф с исходом — тоже. Итог: фирму, где хоть раз
-- завели ДТП или оплатили штраф, удалить стало нельзя, а экран показывал сырой
-- код 'accident_not_deletable'.
--
-- Правило, которое мы этим держим: страж защищает ЗАПИСЬ от человека, а не
-- организацию от её собственного удаления. Когда фирмы не станет, хранить её
-- страховой случай не для кого — Löschkonzept как раз и требует стереть данные
-- по окончании договора.
--
-- Разрешение — локальный флаг транзакции kepwise.org_delete, и ставит его
-- только эта функция. Из PostgREST set_config недостижим (как у kepwise.renumber
-- в 132 и kepwise.move в 135/150), а execute отозван у public/anon/authenticated:
-- позвать её может лишь служебный ключ, то есть платформенный кабинет после
-- requirePlatform() (src/lib/actions/platform.ts).
create or replace function public.delete_organization_cascade(p_org uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Второй рубеж к отозванным правам: служебный ключ (роль service_role, JWT
  -- без субъекта) или вошедший платформенный админ. Форма проверки роли — та
  -- же, что у стражей 149/150/151.
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role')
       <> 'service_role'
     and not public.is_platform_admin() then
    raise exception 'not_platform_admin' using errcode = '42501';
  end if;

  perform set_config('kepwise.org_delete', 'on', true);
  delete from public.organizations where id = p_org;
  perform set_config('kepwise.org_delete', 'off', true);
end;
$$;
revoke all on function public.delete_organization_cascade(uuid) from public, anon, authenticated;
grant execute on function public.delete_organization_cascade(uuid) to service_role;

commit;
