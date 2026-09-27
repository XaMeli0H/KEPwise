-- 198. Топливная карта: перенос в другую локацию и отмена ошибочной передачи.
--
-- Решения владельца 28.09.
--
-- A. ПЕРЕНОС КАРТЫ В ДРУГОЕ ДЕПО. Выписку и счёт Hoyer получает ФИРМА, а не депо, и
--    топливо по депо не делится. Значит, перенести карту — просто сменить её локацию.
--    Локация (127) — организация с parent_id, у каждой строки свой organization_id, а
--    прямую смену organization_id под ролью клиента закрывает страж 194. Поэтому перенос —
--    security definer `move_fuel_card_to_location`, по образцу move_vehicle_to_location
--    (132/174), но с правом модуля, а не админа компании: картами занимается человек с
--    «Топливо: изменять», и он же их переносит. Проверки:
--      • обе локации — одной компании (other_company), не та же самая (same_location);
--      • право записи «Топливо» (или админ) и в ИСХОДНОЙ, и в ЦЕЛЕВОЙ локации (forbidden):
--        унести карту туда, где ты ничего не решаешь, нельзя, как и забрать чужую;
--      • карта не на руках (card_held): держатель — сотрудник исходной локации, в целевой его
--        не видно; сначала карту принимают под подпись, потом переносят. Снимать держателя
--        молча, как делает переезд сотрудника (132), здесь незачем — человек рядом;
--      • номер карты уже есть среди неархивных карт целевой локации (card_number_taken) —
--        отказ: две живые карты с одним номером в одной локации ломают резолвер заправок;
--      • метка «KURIER N» занята в целевой — метку снимаем и возвращаем прежнюю в ответе
--        (label_before), как табельный номер при переезде человека (174). При переносе
--        ОБРАТНО метку можно вернуть (p_restore_label), если она там свободна (label_restored);
--      • передачи в новой локации датируются не раньше дня переноса (fuel_card_move_day в
--        правиле порядка дат и в replace_fuel_card, код handover_before_move), а запись,
--        сделанная до переноса, не отменяется (moved_after) — QA 28.09, T2/R4.
--    С картой едет ВСЯ её история: журнал передач (с подписями — пути в бакете не меняются),
--    PIN, журнал просмотров PIN и прежние переносы.
--    ВНИМАНИЕ про подписи: путь файла начинается с id ИСХОДНОЙ локации, а политика чтения
--    бакета signatures (044) требует членства в ней. Сегодня файлы подписей карт никто не
--    читает; будущий акт/PDF передачи карты обязан читать их служебным ключом после гарда. Так карточка в
--    новой локации показывает ленту целиком, как машина после переезда.
--    НЕ едут заправки, выписки, счета и находки аудита: это документы фирмы от Hoyer, они
--    лежат там, куда загружена выписка (решение владельца). Карта при этом остаётся той же
--    строкой (id не меняется), ссылки заправок на неё целы.
--    След — новая append-only таблица `fuel_card_moves` («перенесена из X в Y»): имена
--    локаций — снимком текста, потому что зритель целевой локации может не состоять в
--    исходной, а локацию могут переименовать. Строки пишет только функция: у клиента нет
--    ни insert, ни update, ни delete. Отмена — перенос обратно той же функцией.
--
-- B. ОТМЕНА ОШИБОЧНОЙ ПЕРЕДАЧИ. Журнал передач append-only (080/161/181/189/195): строку
--    нельзя ни править, ни удалить. Ошибку («выдали не тому») отменяем пометкой: колонки
--    voided_at / voided_by / void_reason и security definer `void_fuel_card_handover`.
--      • только право записи «Топливо» (или админ) в организации карты;
--      • только ПОСЛЕДНЯЯ неотменённая запись карты (not_latest): отменять из середины —
--        переписывать историю, после которой уже были другие передачи;
--      • причина обязательна (1–500 знаков);
--      • замена карты (124) — две строки одной операции (operation_id): отменяется вся
--        операция, и каждая её строка обязана быть последней на своей карте;
--      • держатель пересчитывается из последней НЕотменённой записи: выдача → её сотрудник,
--        возврат или пусто → на базе. Если так карта возвращается человеку, он должен быть
--        в штате этой локации (не в архиве), а карта — «в работе» (holder_unavailable /
--        card_not_active): уволенному или утерянной карте держателя не вернуть;
--      • подписи остаются: это документ, что передача была оформлена, пусть и ошибочно.
--    Отменённая строка перестаёт участвовать в правиле порядка дат (195, 189), в
--    определении держателя на дату заправки (резолвер приложения) и в «последней дате».
--
-- Попутно:
--   • `fuel_card_journal_authors` (189) отдаёт и тех, кто отменял записи и переносил карту;
--   • `fuel_card_journal_employees` — имена сотрудников из журнала карты. Держатели старых
--     передач после переноса числятся в ИСХОДНОЙ локации, и RLS целевой их имён не отдаёт —
--     в документе на 10 лет стояло бы «—». Отдаём только тех, кто стоит в журнале ЭТОЙ
--     карты ЭТОЙ организации, с правом чтения «Топливо» (тот же приём, что 189).
--
-- Модуль: 'fuel'.
--
-- Проверка после применения (облако):
--   select
--    (select count(*) from information_schema.columns where table_name = 'fuel_card_handovers'
--       and column_name in ('voided_at','voided_by','void_reason')) as void_cols,             -- 3
--    to_regclass('public.fuel_card_moves') is not null as moves_table,                        -- true
--    (select count(*) from pg_proc where proname in ('move_fuel_card_to_location',
--       'void_fuel_card_handover','fuel_card_journal_employees')) as fns,                     -- 3
--    (select count(*) from pg_trigger where tgname = 'zzz_org_change_guard'
--       and tgrelid = 'public.fuel_card_moves'::regclass) as moves_guard,                     -- 1
--    (select count(*) from pg_trigger where tgname = 'fuel_card_handovers_append_only'
--       and tgrelid = 'public.fuel_card_handovers'::regclass) as handover_immutable,          -- 1
--    (select with_check from pg_policies where tablename = 'fuel_card_handovers'
--       and policyname = 'fuel can insert card handovers') like '%voided_at IS NULL%' as insert_no_void, -- true
--    has_table_privilege('authenticated', 'public.fuel_card_moves', 'INSERT') as moves_insert_open,  -- false
--    has_function_privilege('anon', 'public.void_fuel_card_handover(uuid,uuid,text)', 'EXECUTE') as anon_void,   -- false
--    has_function_privilege('anon', 'public.move_fuel_card_to_location(uuid,uuid,boolean)', 'EXECUTE') as anon_move,  -- false
--    (select count(*) from information_schema.columns where table_name = 'fuel_card_moves'
--       and column_name = 'label_restored') as moves_label_restored,                           -- 1
--    (select count(*) from pg_proc where proname = 'fuel_card_move_day') as move_day_fn,       -- 1
--    (select count(*) from pg_proc where proname = 'move_fuel_card_to_location') as move_overloads, -- 1
--    position('moved_after' in (select prosrc from pg_proc where proname = 'void_fuel_card_handover')) > 0 as void_moved_after, -- true
--    position('handover_before_move' in (select prosrc from pg_proc where proname = 'fuel_card_handover_date_order')) > 0 as date_after_move, -- true
--    position('pg_trigger_depth() > 1' in (select prosrc from pg_proc where proname = 'fuel_card_handovers_append_only')) > 0 as void_author_cascade, -- true
--    (select confdeltype from pg_constraint where conname = 'fuel_card_moves_moved_by_fkey') as moved_by_on_delete,  -- n
--    (select is_nullable from information_schema.columns where table_name = 'fuel_card_moves'
--       and column_name = 'moved_by') as moved_by_nullable;                                    -- YES
begin;
set local lock_timeout = '5s';

-- ── B. Колонки отмены ─────────────────────────────────────────────────────────
alter table public.fuel_card_handovers
  add column if not exists voided_at timestamptz,
  add column if not exists voided_by uuid references auth.users (id) on delete set null,
  add column if not exists void_reason text;

alter table public.fuel_card_handovers
  drop constraint if exists fuel_card_handovers_void_consistent;
alter table public.fuel_card_handovers
  add constraint fuel_card_handovers_void_consistent check (
    (voided_at is null and voided_by is null and void_reason is null)
    or (voided_at is not null and void_reason is not null
        and length(btrim(void_reason)) between 1 and 500)
  );

comment on column public.fuel_card_handovers.voided_at is
  '198: запись отменена как ошибочная (void_fuel_card_handover). Строка остаётся в журнале, но не определяет держателя.';

-- Вставка не несёт отмену: иначе клиент записал бы строку сразу «отменённой» и приписал
-- отмену другому человеку. Политика 161 пересоздаётся дословно плюс это условие.
drop policy if exists "fuel can insert card handovers" on public.fuel_card_handovers;
create policy "fuel can insert card handovers"
  on public.fuel_card_handovers for insert to authenticated
  with check (
    organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel')))
    and source = 'human'
    and recorded_by = (select auth.uid())
    and voided_at is null and voided_by is null and void_reason is null
    -- Карта той же организации, что и строка: card_id — простой внешний ключ, и без этой
    -- проверки передачу можно было записать на uuid карты чужой фирмы (ревью 201).
    and exists (select 1 from public.fuel_cards c
                 where c.id = card_id and c.organization_id = fuel_card_handovers.organization_id)
  );

-- Append-only не только отсутствием права UPDATE (161): триггер пропускает ровно две
-- законные правки — отмену (все три поля из пусто в значение, один раз) и смену
-- организации при переносе карты. Всё остальное — 42501, для любой роли, включая
-- служебный ключ и definer-функции: будущая политика «for all» журнал не откроет.
create or replace function public.fuel_card_handovers_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if row(new.id, new.card_id, new.action, new.employee_id, new.occurred_on, new.signature_path,
         new.company_signature_path, new.company_signer_name, new.note, new.recorded_by,
         new.source, new.created_at, new.operation_id)
     is distinct from
     row(old.id, old.card_id, old.action, old.employee_id, old.occurred_on, old.signature_path,
         old.company_signature_path, old.company_signer_name, old.note, old.recorded_by,
         old.source, old.created_at, old.operation_id) then
    raise exception 'fuel_card_handover_immutable' using errcode = '42501';
  end if;
  if row(new.voided_at, new.voided_by, new.void_reason)
     is distinct from row(old.voided_at, old.voided_by, old.void_reason) then
    -- Третья законная правка: удаление учётной записи отменившего. Внешний ключ
    -- `voided_by … on delete set null` обнуляет автора каскадом — это не
    -- подмена отмены, и без поблажки отказ стража откатывал всё удаление
    -- аккаунта (deleteMember → «удалить не удалось», стыки 28.09, п. 4).
    -- Только переход «uuid → пусто» при прежних времени и причине, и только
    -- из каскада (глубина триггеров > 1): прямым UPDATE автора не стереть.
    if pg_trigger_depth() > 1
       and old.voided_by is not null and new.voided_by is null
       and new.voided_at is not distinct from old.voided_at
       and new.void_reason is not distinct from old.void_reason then
      return new;
    end if;
    if old.voided_at is not null or old.voided_by is not null or old.void_reason is not null
       or new.voided_at is null or new.void_reason is null then
      raise exception 'fuel_card_handover_immutable' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.fuel_card_handovers_append_only() from public, anon, authenticated;

drop trigger if exists fuel_card_handovers_append_only on public.fuel_card_handovers;
create trigger fuel_card_handovers_append_only
  before update on public.fuel_card_handovers
  for each row execute function public.fuel_card_handovers_append_only();

-- ── A. Журнал переносов ───────────────────────────────────────────────────────
create table if not exists public.fuel_card_moves (
  id uuid primary key default gen_random_uuid(),
  -- Локация, где карта сейчас: строка едет вместе с картой при следующем переносе.
  organization_id uuid not null references public.organizations (id) on delete cascade,
  card_id uuid not null references public.fuel_cards (id) on delete cascade,
  from_org_id uuid references public.organizations (id) on delete set null,
  to_org_id uuid references public.organizations (id) on delete set null,
  -- Имена локаций снимком: пусто — основная локация без своего имени («Основная»).
  from_name text not null default '',
  to_name text not null default '',
  -- Метка «KURIER N», снятая из-за занятости в целевой локации; пусто — не снимали.
  label_before text not null default '',
  -- Кто переносил. `on delete set null`, а не restrict (стыки 28.09, п. 4): restrict
  -- запрещал удалить учётную запись любого, кто хоть раз переносил карту, и
  -- deleteMember падал полусделанным. Как у отмены передачи (`voided_by`) и у
  -- авторов ДТП (185): запись переноса остаётся, автор после удаления — «—».
  moved_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

-- Повторный прогон поверх прежней редакции 198 (где было not null + restrict).
alter table public.fuel_card_moves alter column moved_by drop not null;
alter table public.fuel_card_moves drop constraint if exists fuel_card_moves_moved_by_fkey;
alter table public.fuel_card_moves
  add constraint fuel_card_moves_moved_by_fkey
  foreign key (moved_by) references auth.users (id) on delete set null;

-- Метка, возвращённая карте при переносе обратно (QA 28.09, U4): человек согласился вернуть
-- метку, снятую прошлым переносом из этой локации. Пусто — не возвращали. Отдельной
-- командой, а не в create table: таблица могла появиться раньше этой правки.
alter table public.fuel_card_moves
  add column if not exists label_restored text not null default '';

create index if not exists fuel_card_moves_org_card_idx
  on public.fuel_card_moves (organization_id, card_id, created_at desc);

alter table public.fuel_card_moves enable row level security;

drop policy if exists "fuel can read card moves" on public.fuel_card_moves;
create policy "fuel can read card moves"
  on public.fuel_card_moves for select to authenticated
  using (
    organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.module_org_ids('fuel')))
  );
-- insert/update/delete — политик нет, и права отозваны: пишет только функция переноса.
revoke insert, update, delete, truncate on public.fuel_card_moves from authenticated, anon;

-- Страж 194: новая таблица с organization_id — под общий триггер.
drop trigger if exists zzz_org_change_guard on public.fuel_card_moves;
create trigger zzz_org_change_guard before update on public.fuel_card_moves
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

-- ── 195: порядок дат — по НЕотменённым записям и не раньше переноса ──────────
-- Нижняя граница даты новой передачи — max(последняя неотменённая запись, день последнего
-- переноса карты В ЭТУ локацию). Без второй половины выдачу в новом депо можно было
-- датировать днём до переноса (QA 28.09, T2): карта «была у водителя» депо, где её ещё не
-- было, и резолвер приписал бы ему заправки из чужого периода. День переноса — в поясе
-- локации, как и дата передачи на бумаге.
create or replace function public.fuel_card_move_day(p_org uuid, p_card uuid)
returns date
language sql
stable
security invoker
set search_path = public
as $$
  select max((m.created_at at time zone o.timezone)::date)
    from public.fuel_card_moves m
    join public.organizations o on o.id = m.organization_id
   where m.organization_id = p_org and m.card_id = p_card and m.to_org_id = p_org;
$$;
-- Invoker: из триггера (definer) читает как владелец, из replace_fuel_card (invoker) — под
-- RLS вызывающего, у которого право «Топливо» и так есть. Лишнего не открывает.
revoke all on function public.fuel_card_move_day(uuid, uuid) from public, anon;
grant execute on function public.fuel_card_move_day(uuid, uuid) to authenticated;

create or replace function public.fuel_card_handover_date_order()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.occurred_on is null or exists (
    select 1 from public.fuel_card_handovers h
     where h.organization_id = new.organization_id
       and h.card_id = new.card_id
       and h.voided_at is null
       and h.occurred_on > new.occurred_on
  ) then
    raise exception 'handover_before_last' using errcode = 'P0001';
  end if;
  if new.occurred_on < public.fuel_card_move_day(new.organization_id, new.card_id) then
    raise exception 'handover_before_move' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.fuel_card_handover_date_order() from public, anon, authenticated;

-- ── 189: replace_fuel_card — то же правило без отменённых строк ──────────────
-- Тело из 189 дословно, кроме `h.voided_at is null` в проверке даты.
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
  if not (p_org in (select public.edit_org_ids('fuel')) or p_org in (select public.admin_org_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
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
  if p_occurred_on is null or exists (
    select 1 from public.fuel_card_handovers h
     where h.organization_id = p_org
       and h.card_id in (p_old_card, p_new_card)
       and h.voided_at is null
       and h.occurred_on > p_occurred_on
  ) then
    raise exception 'handover_before_last' using errcode = 'P0001';
  end if;
  -- Ни одна из двух карт не получает запись датой до своего переноса сюда (T2).
  if p_occurred_on < public.fuel_card_move_day(p_org, p_old_card)
     or p_occurred_on < public.fuel_card_move_day(p_org, p_new_card) then
    raise exception 'handover_before_move' using errcode = 'P0001';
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

-- ── B. Отмена ошибочной передачи ─────────────────────────────────────────────
create or replace function public.void_fuel_card_handover(p_org uuid, p_handover uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row record;
  v_ids uuid[];
  v_cards uuid[];
  v_card uuid;
  v_latest uuid;
  v_last record;
  v_holder uuid;
  v_status public.fuel_card_status;
  v_out jsonb := '[]'::jsonb;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if not (p_org in (select public.edit_org_ids('fuel')) or p_org in (select public.admin_org_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 or length(btrim(p_reason)) > 500 then
    raise exception 'void_reason_required' using errcode = '22023';
  end if;

  select id, card_id, operation_id, voided_at into v_row
    from public.fuel_card_handovers
   where id = p_handover and organization_id = p_org;
  if v_row.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_row.voided_at is not null then raise exception 'already_voided' using errcode = 'P0001'; end if;

  -- Замена карты (124) — одна операция из двух строк: отменяется целиком.
  if v_row.operation_id is not null then
    -- Одна из двух карт замены уже перенесена в другую локацию — отменить можно было бы
    -- лишь половину операции: старая карта вернулась бы водителю, а новая осталась у него
    -- же в другой локации. Отказ, пусть переносят карту обратно.
    if exists (
      select 1 from public.fuel_card_handovers h
       where h.operation_id = v_row.operation_id and h.organization_id <> p_org
    ) then
      raise exception 'operation_split' using errcode = 'P0001';
    end if;
    select array_agg(h.id), array_agg(distinct h.card_id) into v_ids, v_cards
      from public.fuel_card_handovers h
     where h.organization_id = p_org and h.operation_id = v_row.operation_id and h.voided_at is null;
  else
    v_ids := array[v_row.id];
    v_cards := array[v_row.card_id];
  end if;

  -- Карты — под замок до проверки «последняя ли»: параллельная передача не проскочит.
  perform 1 from public.fuel_cards c
   where c.organization_id = p_org and c.id = any (v_cards)
   order by c.id
   for update;

  foreach v_card in array v_cards loop
    select h.id into v_latest
      from public.fuel_card_handovers h
     where h.organization_id = p_org and h.card_id = v_card and h.voided_at is null
     order by h.occurred_on desc, h.created_at desc, h.id desc
     limit 1;
    if v_latest is null or not (v_latest = any (v_ids)) then
      raise exception 'not_latest' using errcode = 'P0001';
    end if;
    -- Запись сделана ДО переноса карты (QA 28.09, R4): её держатель — человек прежней
    -- локации, и отмена переписала бы историю по ту сторону переноса. Исправление после
    -- переноса — новой передачей под подпись.
    if exists (
      select 1 from public.fuel_card_moves m
       where m.organization_id = p_org and m.card_id = v_card
         and m.created_at > (select max(h.created_at) from public.fuel_card_handovers h
                              where h.id = any (v_ids) and h.card_id = v_card)
    ) then
      raise exception 'moved_after' using errcode = 'P0001';
    end if;
  end loop;

  update public.fuel_card_handovers
     set voided_at = now(), voided_by = v_uid, void_reason = btrim(p_reason)
   where organization_id = p_org and id = any (v_ids) and voided_at is null;

  -- Держатель — из последней неотменённой записи каждой карты.
  foreach v_card in array v_cards loop
    select h.action, h.employee_id into v_last
      from public.fuel_card_handovers h
     where h.organization_id = p_org and h.card_id = v_card and h.voided_at is null
     order by h.occurred_on desc, h.created_at desc, h.id desc
     limit 1;
    v_holder := case when v_last.action = 'issued' then v_last.employee_id else null end;
    if v_holder is not null then
      select status into v_status from public.fuel_cards where id = v_card and organization_id = p_org;
      if v_status <> 'active' then
        raise exception 'card_not_active' using errcode = 'P0001';
      end if;
      if not exists (
        select 1 from public.employees e
         where e.id = v_holder and e.organization_id = p_org and e.archived_at is null
      ) then
        raise exception 'holder_unavailable' using errcode = 'P0001';
      end if;
    end if;
    update public.fuel_cards set current_holder_id = v_holder
     where id = v_card and organization_id = p_org;
    v_out := v_out || jsonb_build_object('card_id', v_card, 'holder_id', v_holder);
  end loop;

  return jsonb_build_object('voided', to_jsonb(v_ids), 'cards', v_out);
end;
$$;
revoke all on function public.void_fuel_card_handover(uuid, uuid, text) from public, anon;
grant execute on function public.void_fuel_card_handover(uuid, uuid, text) to authenticated;

-- ── A. Перенос карты в другую локацию компании ───────────────────────────────
-- p_restore_label (QA 28.09, U4): при переносе ОБРАТНО вернуть метку, которую снял прошлый
-- перенос из целевой локации, — если человек согласился и метка там всё ещё свободна.
-- Подпись функции сменилась до выпуска в облако: прежнюю (uuid, uuid) убираем, чтобы не
-- осталось двух перегрузок с разными правилами.
drop function if exists public.move_fuel_card_to_location(uuid, uuid);
create or replace function public.move_fuel_card_to_location(p_card uuid, p_target uuid, p_restore_label boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_card record;
  v_company uuid;
  v_target_company uuid;
  v_from_name text;
  v_to_name text;
  v_label_before text := '';
  v_label_restored text := '';
  v_last_move record;
begin
  if v_uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select id, organization_id, provider, card_number, label, status, current_holder_id into v_card
    from public.fuel_cards where id = p_card for update;
  if v_card.id is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  -- Чужая карта для вызывающего — «не найдена», а не «нет прав»: не подсказываем, что она есть.
  if not (v_card.organization_id in (select public.member_org_ids())) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_card.organization_id = p_target then raise exception 'same_location' using errcode = '22023'; end if;
  select coalesce(parent_id, id) into v_company from public.organizations where id = v_card.organization_id;
  select coalesce(parent_id, id) into v_target_company from public.organizations where id = p_target;
  if v_target_company is null or v_target_company <> v_company then
    raise exception 'other_company' using errcode = '42501';
  end if;
  -- Право записи «Топливо» в ОБЕИХ локациях (см. шапку).
  if not (v_card.organization_id in (select public.edit_org_ids('fuel'))
          or v_card.organization_id in (select public.admin_org_ids()))
     or not (p_target in (select public.edit_org_ids('fuel'))
          or p_target in (select public.admin_org_ids())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_card.current_holder_id is not null then
    raise exception 'card_held' using errcode = 'P0001';
  end if;
  if v_card.status <> 'archived' and exists (
    select 1 from public.fuel_cards c
     where c.organization_id = p_target and c.provider = v_card.provider
       and c.card_number = v_card.card_number and c.status <> 'archived'
  ) then
    raise exception 'card_number_taken' using errcode = 'P0001';
  end if;
  if v_card.label <> '' and v_card.status <> 'archived' and exists (
    select 1 from public.fuel_cards c
     where c.organization_id = p_target and c.label = v_card.label and c.status <> 'archived'
  ) then
    v_label_before := v_card.label;
  end if;
  -- Вернуть метку: последний перенос карты привёз её СЮДА из целевой локации и снял там
  -- метку; у карты сейчас метки нет, а в целевой эту метку никто не занял.
  if p_restore_label and v_card.label = '' and v_card.status <> 'archived' then
    select m.from_org_id, m.label_before into v_last_move
      from public.fuel_card_moves m
     where m.organization_id = v_card.organization_id and m.card_id = p_card
     order by m.created_at desc, m.id desc
     limit 1;
    if v_last_move.from_org_id = p_target and coalesce(v_last_move.label_before, '') <> ''
       and not exists (
         select 1 from public.fuel_cards c
          where c.organization_id = p_target and c.label = v_last_move.label_before
            and c.status <> 'archived'
       ) then
      v_label_restored := v_last_move.label_before;
    end if;
  end if;

  select case when parent_id is null then coalesce(location_name, '') else name end
    into v_from_name from public.organizations where id = v_card.organization_id;
  select case when parent_id is null then coalesce(location_name, '') else name end
    into v_to_name from public.organizations where id = p_target;

  update public.fuel_cards
     set organization_id = p_target,
         label = case when v_label_before <> '' then ''
                      when v_label_restored <> '' then v_label_restored
                      else label end
   where id = p_card;
  update public.fuel_card_handovers set organization_id = p_target where card_id = p_card;
  update public.fuel_card_pins set organization_id = p_target where card_id = p_card;
  update public.fuel_card_pin_access set organization_id = p_target where card_id = p_card;
  update public.fuel_card_moves set organization_id = p_target where card_id = p_card;

  insert into public.fuel_card_moves
    (organization_id, card_id, from_org_id, to_org_id, from_name, to_name, label_before, label_restored, moved_by)
  values
    (p_target, p_card, v_card.organization_id, p_target, v_from_name, v_to_name, v_label_before, v_label_restored, v_uid);

  return jsonb_build_object(
    'from', v_card.organization_id, 'to', p_target,
    'from_name', v_from_name, 'to_name', v_to_name,
    'label_before', v_label_before,
    'label_restored', v_label_restored
  );
end;
$$;
revoke all on function public.move_fuel_card_to_location(uuid, uuid, boolean) from public, anon;
grant execute on function public.move_fuel_card_to_location(uuid, uuid, boolean) to authenticated;

-- ── 189: авторы журнала — плюс отменившие и переносившие ─────────────────────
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
    select h.voided_by from public.fuel_card_handovers h
     where h.organization_id = p_org and h.card_id = p_card and h.voided_by is not null
    union
    select a.user_id from public.fuel_card_pin_access a
     where a.organization_id = p_org and a.card_id = p_card
    union
    select m.moved_by from public.fuel_card_moves m
     where m.organization_id = p_org and m.card_id = p_card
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

-- ── Имена сотрудников из журнала карты (держатели передач в другой локации) ──
create or replace function public.fuel_card_journal_employees(p_org uuid, p_card uuid)
returns table (employee_id uuid, full_name text)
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
  select e.id, e.full_name
    from public.employees e
   where e.id in (
     select h.employee_id from public.fuel_card_handovers h
      where h.organization_id = p_org and h.card_id = p_card and h.employee_id is not null
   );
end;
$fn$;
revoke all on function public.fuel_card_journal_employees(uuid, uuid) from public, anon;
grant execute on function public.fuel_card_journal_employees(uuid, uuid) to authenticated;

commit;
