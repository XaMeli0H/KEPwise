-- 185. Фото ДТП — обязательный шаг раздела «ДТП и штрафы».
--
-- Зачем: заявка владельца 26.09 — «Фотки с ДТП обязательно должны быть в ДТП».
-- У ДТП (164) своих фото не было вовсе: единственные картинки в деле — фото
-- меток акта повреждений, а они показывают только НАШУ машину. Место, чужая
-- машина, её номер и документы, знаки и разметка оставались в личной галерее
-- водителя, и Unfallbericht уходил страховой без единого снимка.
--
-- Решение (спек docs/superpowers/specs/2026-09-26-accident-photos-design.md):
--   • своя таблица, а не fine_files / vehicle_damage_marks: у фото ДТП своё
--     правило удаления (улика после бланка) и своё место в бланке;
--   • шаг обязателен — хотя бы одно фото ИЛИ отметка «Фото нет» с причиной
--     (no_photos_* ниже); закрывает он только сборку Unfallbericht, подписи —
--     нет (решение владельца 26.09). Правило держат приложение (photoStepDone)
--     и гард buildUnfallbericht, а не база: «фото ещё нет» — законное
--     промежуточное состояние каждого нового ДТП;
--   • файлы — в бакете documents под `<org>/incidents/accidents/<id>/photos/`.
--     Второй сегмент `incidents` уже закрыт политиками бакета 162/182 (читает
--     модуль incidents, грузит incidents: edit). ПОЛИТИКИ STORAGE НЕ МЕНЯЮТСЯ.
--     Удаления файла в бакете у incidents нет (только у админа организации,
--     008) — удаляет действие служебным ключом после гарда, как файлы штрафа.
--
-- ПЕРСОНАЛЬНЫЕ ДАННЫЕ ТРЕТЬИХ ЛИЦ. На снимках — чужой номер, документы второй
-- стороны, люди в кадре. Поэтому, как у other_* в 164: читает только модуль
-- incidents, в audit_log — только факт и число, в витрины ассистента — никогда.
--
-- Находки прогулки по спеку (26.09), решённые здесь, а не второй миграцией:
--   A1 `in_report_at` — какие снимки РЕАЛЬНО вшиты в собранный бланк (в бланк
--      идёт не больше 24): удаляемо, пока пусто. Сравнение created_at с
--      report_built_at врало бы на снимках сверх потолка и на гонке часов.
--   A2 `taken_at` — время съёмки из EXIF (браузер читает до сжатия, сжатие
--      его стирает). Кадровик грузит снимки из мессенджера назавтра, и без
--      этого бланк печатал бы время загрузки как время снимка.
--   A3 `unique (file_path)` — повтор после потерянного ответа на обочине не
--      плодит дубль строки (вставка on conflict do nothing).
--   A4 путь обязан лежать в папке ЭТОГО ДТП (check) и ДТП — в той же
--      организации (триггер 164): строка мимо действия не сошлётся ни на
--      документ сотрудника, ни на PDF бланка, ни на чужое ДТП, а удаление
--      служебным ключом не сотрёт чужой файл.
--   A5 переезд машины переносит и снимки (move_vehicle_to_location поверх 174).
--   A8 вид и заметку можно поправить, пока снимок не в бланке — колоночный
--      grant update (kind, note), остальные колонки пользователю не пишутся.
--
-- Попутная починка 164/162 (26.09, до облака 185): удаление учётной записи,
-- которая когда-то отметила «своих повреждений нет» (или аннулировала ДТП /
-- штраф), падало. Автор отметки — `no_own_damage_by … on delete set null`, а
-- check `accidents_no_own_damage_pair` требовал «время ⇔ автор»: обнуление
-- автора каскадом нарушало check, и откатывалось всё удаление пользователя.
-- Тот же узор у `accidents_voided_pair` (164) и `fines_voided_pair` (162).
-- Меняем на «без времени нет и автора» — как у no_photos_* ниже: время
-- остаётся утверждением, автор может исчезнуть вместе с аккаунтом.
--
-- Находки сторожа миграций (26.09, до облака), тоже здесь: права таблицы
-- сначала отзываются целиком (default ACL раздаёт всё), вшитый в бланк снимок
-- держит триггер-страж и под служебным ключом, первый сегмент пути при вставке
-- — своя организация, автор — сам вошедший, индекс под FK accident_id.
-- Политику бакета «org admins delete their files» (админ удаляет в documents
-- всё, кроме sick-notes) НЕ трогаем: это касается и файлов штрафов, и PDF
-- бланков — отдельное решение владельца, а не часть фото ДТП.
begin;
set local lock_timeout = '5s';

create table public.accident_photos (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Каскад от ДТП безопасен: само ДТП не удаляется никогда (страж 164), кроме
  -- удаления фирмы целиком — тогда и снимкам храниться не для кого.
  accident_id uuid not null references public.accidents (id) on delete cascade,
  file_path text not null,
  -- Вид снимка — необязательная подпись. Обязательным не делаем: на обочине
  -- выбирать категорию у каждого кадра — повод не снимать вовсе.
  kind text check (kind in ('scene','own_vehicle','other_vehicle','other_plate_docs','signs','other')),
  note text not null default '' check (length(note) <= 500),
  -- Время съёмки из EXIF; пусто — не известно (HEIC без перекодирования,
  -- скриншот, файл из мессенджера без метаданных). Бланк пишет, что есть.
  taken_at timestamptz,
  -- Момент, когда снимок вшит в собранный Unfallbericht. Ставит сборка
  -- служебным ключом; пользователю колонка не пишется (grant ниже).
  in_report_at timestamptz,
  -- Автор снимка — часть доказательства: по умолчанию и по политике вставки
  -- это сам вошедший, подставить чужой uid нельзя (заметка сторожа миграций).
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),

  -- A3: один файл — одна строка.
  constraint accident_photos_file_unique unique (file_path),
  -- A4: только папка снимков ЭТОГО ДТП, один сегмент имени, без «..».
  -- organization_id в шаблон НЕ входит намеренно: после переезда машины строка
  -- уезжает в новое депо, а файл остаётся под префиксом старого (как у штрафов).
  constraint accident_photos_path_own check (
    file_path ~ ('^[0-9a-f-]{36}/incidents/accidents/' || accident_id::text || '/photos/[A-Za-z0-9._-]+$')
    and file_path !~ '/\.\.?$'
  )
);

create index accident_photos_org_idx on public.accident_photos (organization_id);
create index accident_photos_accident_idx on public.accident_photos (organization_id, accident_id, created_at);
-- Под FK: каскад от accidents (удаление фирмы) без него шёл бы сканом.
create index accident_photos_accident_fk_idx on public.accident_photos (accident_id);

comment on table public.accident_photos is
  'Фото ДТП (185): обязательный шаг, хотя бы один снимок. Снимок с in_report_at — вшит в собранный Unfallbericht, улика, не удаляется. ПДн третьих лиц в кадре: в audit_log и витрины ассистента не попадает.';
comment on column public.accident_photos.in_report_at is
  'Когда снимок вшит в собранный Unfallbericht. Ставит только сборка (служебный ключ). Пусто — снимок можно удалить и поправить.';
comment on column public.accident_photos.taken_at is
  'Время съёмки из EXIF DateTimeOriginal (читается в браузере до сжатия). Пусто — неизвестно; бланк печатает время загрузки с пометкой.';

-- A4: та же организация, что у ДТП. Функция 164 общая для дочерних таблиц ДТП:
-- ветка про акты повреждений срабатывает только на своей таблице.
drop trigger if exists accident_photos_same_org on public.accident_photos;
create trigger accident_photos_same_org
  before insert or update on public.accident_photos
  for each row execute function public.accident_link_same_org();

-- ── Страж улики ──────────────────────────────────────────────────────────────
-- Снимок, вшитый в собранный Unfallbericht, база держит сама, а не только гард
-- действия: удаление идёт служебным ключом, он обходит RLS, и ошибка в гарде
-- или новый путь удаления молча уничтожили бы снимок, на который ссылается
-- документ страховой (как accidents_guard_delete в 164). Триггеры срабатывают
-- и под service_role.
--   • delete: вшитый — нельзя; исключение одно — удаление фирмы целиком (флаг
--     kepwise.org_delete ставит только delete_organization_cascade, 164);
--   • update: у вшитого меняется ТОЛЬКО organization_id (переезд машины);
--     отметку бланка не снять и не переписать;
--   • insert: первый сегмент пути — своя организация. Проверка только на
--     вставке: переезд делает update, и путь у него законно остаётся старым.
create or replace function public.accident_photos_guard()
returns trigger language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    if split_part(new.file_path, '/', 1) <> new.organization_id::text then
      raise exception 'accident_photo_path' using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if old.in_report_at is not null
       and coalesce(current_setting('kepwise.org_delete', true), '') <> 'on' then
      raise exception 'accident_photo_in_report' using errcode = '42501';
    end if;
    return old;
  end if;

  -- UPDATE
  if old.in_report_at is not null and (
       new.in_report_at is distinct from old.in_report_at
       or new.kind is distinct from old.kind
       or new.note is distinct from old.note
       or new.file_path is distinct from old.file_path
       or new.accident_id is distinct from old.accident_id
       or new.taken_at is distinct from old.taken_at
       -- Автор обнуляется каскадом FK при удалении учётной записи (on delete
       -- set null) — это не подмена улики; пользователь created_by не пишет
       -- (колоночный grant — только kind, note).
       or (new.created_by is distinct from old.created_by and new.created_by is not null)
       or new.created_at is distinct from old.created_at) then
    raise exception 'accident_photo_in_report' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.accident_photos_guard() from public, anon, authenticated;

drop trigger if exists accident_photos_guard on public.accident_photos;
create trigger accident_photos_guard
  before insert or update or delete on public.accident_photos
  for each row execute function public.accident_photos_guard();

-- ── Права ────────────────────────────────────────────────────────────────────
alter table public.accident_photos enable row level security;

-- Default ACL схемы public раздаёт новой таблице ВСЕ права на уровне таблицы
-- (authenticated=arwdxtm), и колоночный grant к ним лишь добавляет, ничего не
-- отнимая (находка сторожа миграций; образец — 128). Поэтому сначала забираем
-- всё, потом выдаём ровно нужное:
--   • delete — никому: удаляет только действие служебным ключом после гарда;
--   • update — только вида и заметки (A8): путь, ДТП, время съёмки, автор и
--     отметка бланка пользователю не пишутся;
--   • anon — ничего.
revoke all on public.accident_photos from anon, authenticated;
grant select, insert on public.accident_photos to authenticated;
grant update (kind, note) on public.accident_photos to authenticated;

create policy "accident photos select" on public.accident_photos
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('incidents')));

create policy "accident photos insert" on public.accident_photos
  for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents'))
     -- Вставка с готовой отметкой бланка сделала бы снимок неудаляемым «уликой»,
     -- которой в бланке не было.
     and in_report_at is null
     and created_by = auth.uid());

create policy "accident photos update" on public.accident_photos
  for update to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents'))
     and in_report_at is null)
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('incidents'))
     and in_report_at is null);

-- ── «Фото нет» — отметка с автором и причиной ─────────────────────────────────
-- Решение владельца 26.09 (после QA): бывают ДТП, где снимков нет и не будет —
-- виновник скрылся, телефон разбит, галерея стёрта, старое ДТП до 185. Шаг
-- «Фото» закрывается либо хотя бы одним снимком, либо этой отметкой — по
-- образцу no_own_damage_* из 164: это УТВЕРЖДЕНИЕ человека, поэтому в строке
-- автор, время и причина словами (она же печатается в Unfallbericht как
-- «Keine Fotos: <Grund>»). Отметка закрывает только сборку бланка: подписи
-- от фото не зависят вовсе (решение владельца 26.09).
--
-- Права — как у no_own_damage_*: таблица accidents отдана authenticated на
-- update целиком (164), политика «accidents update» пускает incidents: edit.
-- Пишет действие setAccidentNoPhotos пользовательским клиентом.
--
-- Автор НЕ входит в check «всё или ничего» намеренно: `on delete set null`
-- обнуляет его при удалении учётной записи, и check вида «at ⇔ by» тогда
-- уронил бы само удаление пользователя. Держим: время и причина — вместе;
-- без времени нет и автора; причина непустая и не длиннее 500 знаков.
alter table public.accidents
  add column if not exists no_photos_at timestamptz,
  add column if not exists no_photos_by uuid references auth.users (id) on delete set null,
  add column if not exists no_photos_reason text,
  add constraint accidents_no_photos_mark check (
    (no_photos_at is null) = (no_photos_reason is null)
    and (no_photos_at is not null or no_photos_by is null)
    and (no_photos_reason is null or length(btrim(no_photos_reason)) between 1 and 500)
  );

-- ── Автор отметки может исчезнуть вместе с аккаунтом ─────────────────────────
-- См. заголовок: pair-check'и 164/162 роняли удаление пользователя. Новый check
-- ослабляет старый (всё, что проходило «at ⇔ by», проходит и его), поэтому
-- существующие строки ему заведомо удовлетворяют.
alter table public.accidents
  drop constraint if exists accidents_no_own_damage_pair,
  add constraint accidents_no_own_damage_author check (no_own_damage_at is not null or no_own_damage_by is null),
  drop constraint if exists accidents_voided_pair,
  add constraint accidents_voided_author check (voided_at is not null or voided_by is null);
alter table public.fines
  drop constraint if exists fines_voided_pair,
  add constraint fines_voided_author check (voided_at is not null or voided_by is null);

comment on column public.accidents.no_photos_at is
  'Отметка «Фото нет» (185): шаг «Фото» закрыт без снимков. Вместе с no_photos_reason; причина печатается в Unfallbericht.';
comment on column public.accidents.no_photos_reason is
  'Почему снимков нет — словами человека (1–500 знаков). Пусто, пока отметки нет.';

-- ── Переезд машины между депо (A5) ───────────────────────────────────────────
-- Функция переписана целиком из 174 (create or replace требует всего тела);
-- изменены только строки, помеченные «185»: снимки ДТП едут за ДТП, как его
-- подписи и связи с актами. Права на функцию (132) create or replace сохраняет.
create or replace function public.move_vehicle_to_location(p_vehicle uuid, p_target uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_source uuid;
  v_company uuid;
  v_target_company uuid;
  v_fleet text;
  v_new_fleet text;
  v_driver uuid;
  v_driver_org uuid;
  v_unassigned boolean := false;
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

  -- Номер парка: занят в целевой — берём СВОБОДНЫЙ из её счётчика (174).
  -- Раньше здесь стоял `vehicle_seq + 1` без проверки: если это значение уже
  -- занимала машина, переехавшая прошлой пачкой, весь переезд падал на 23505.
  v_new_fleet := v_fleet;
  if exists (select 1 from public.vehicles where organization_id = p_target and fleet_number = v_fleet) then
    v_new_fleet := public.next_free_fleet_number(p_target);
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
  -- 185: снимки ДТП — через родителя. Файлы остаются под префиксом старого
  -- депо (путь в check не зависит от organization_id); бланк и миниатюры
  -- проверяют путь по списку локаций компании.
  update public.accident_photos ph set organization_id = p_target
    from public.accidents a
   where a.id = ph.accident_id and a.vehicle_id = p_vehicle;

  return jsonb_build_object(
    'from', v_source, 'to', p_target,
    'fleet_number', v_new_fleet, 'fleet_number_before', v_fleet,
    'fleet_number_changed', v_new_fleet <> v_fleet,
    'driver_unassigned', v_unassigned
  );
end;
$function$;

commit;
