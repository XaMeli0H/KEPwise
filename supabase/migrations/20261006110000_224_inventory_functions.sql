-- 224. «Инвентарь»: функции базы — жизнь вещи и пересчёт (Inventur).
--
-- Зачем: 223 закрыла клиенту запись состояния вещи (место, статус, количество,
-- списание) и всех таблиц пересчёта. Меняют их только эти функции: каждая
-- проверяет право, держит Inventursperre, пишет событие в журнал и датирует его
-- деловой датой. Спек: docs/superpowers/specs/2026-10-06-inventory-design.md,
-- разделы 5.2, 6.2, 6.3.
--
-- Общие правила функций:
--   • security definer, search_path = public; клиенту — execute у authenticated,
--     у public/anon отозвано. Внутренние помощники (inventory_require и т. п.)
--     клиенту не выданы;
--   • «кто я» — public.verified_uid() и хелперы 197 (member_org_ids,
--     module_org_ids, edit_org_ids, member_org_ids_direct), не auth.uid():
--     сессия aal1 при включённом факторе прав не имеет;
--   • невидимое (нет членства или права «Инвентаря» на чтение) — 'not_found';
--     видно, но нет правки — 'no_right';
--   • всё, что формирует протокол пересчёта (старт, отметки, добавление при
--     обходе, снятие дублей, причины, статусы, подписи, закрытие, аннулирование), —
--     только действующий участник фирмы: сеанс поддержки платформы получает
--     'support_session_forbidden' (юридический протокол клиента, спек 5.1; решения
--     контролёра R4/R6). Функции реестра вещей (перемещение, приход, списание…)
--     требуют обычной правки — их сеанс поддержки делать может;
--   • состояние вещи меняется под флагом транзакции kepwise.inventory_rpc='on'
--     (страж 223 без него отказывает даже служебной роли). Флаг ставит
--     set_config(…, true) и возвращает прежнее значение перед выходом: SET в
--     заголовке функции для своего параметра базе без суперпользователя
--     недоступен, а флаг, оставшийся до конца транзакции, пропустил бы прямой
--     UPDATE после вызова. При ошибке откат подтранзакции снимает его сам;
--   • под флагом триггер журнала 223 не пишет 'edited' — функции пишут свои
--     события сами (moved, relocated, booked_*, corrected, counted,
--     marked_missing, found, disposed, restored);
--   • отказ — raise exception '<код>' using errcode = 'P0001' (стиль 198);
--     explainDbError узнаёт код по тексту.
--
-- Inventursperre: вещь, у которой есть живая строка (не снятая «добавлено по
-- ошибке») в открытом пересчёте (counting|review), не двигается, не
-- приходуется, не пропадает/находится, не списывается, не восстанавливается и не
-- удаляется — 'item_in_open_count' (DETAIL — название пересчёта). Единицу держит
-- страж 223. Закрытие ещё раз сверяет снимок с реестром — 'snapshot_changed'.
--
-- Деловая дата occurred_on: по умолчанию сегодня в поясе фирмы; не в будущем
-- ('occurred_on_future') и не раньше дня снимка последнего закрытого пересчёта
-- этой вещи ('occurred_on_before_count'). Списание: не раньше дня снимка
-- последнего закрытого пересчёта, который вещь НАШЁЛ ('dispose_before_count') —
-- пропавшую можно списать задним числом. События закрытия датированы днём снимка.
--
-- Закрытие: проверки в порядке canClose клиента — lines_open, reason_missing,
-- counter_signature_missing, counter_signature_stale, leader_signature_missing.
-- Итог пишется в строки ДО смены статуса (страж 223 замораживает закрытый).
-- Подпись руководителя закрывает и его роль считающего (считал один — подписал
-- один раз). Подпись устарела, если подписант добавил отметку после неё.
--
-- Время отметок и подписей: стражи 223 ставили now() — начало транзакции. Здесь
-- они переопределены на clock_timestamp(): «последняя отметка» и «подпись
-- устарела» сравнивают моменты записи, а не начала транзакции (в одной
-- транзакции — например, смоук или массовая отметка — now() одинаково у всех).
--
-- Места: удалить или отправить в архив место из рамки открытого пересчёта
-- нельзя ('count_open'); удалить место с вещами (и списанными) — 'place_not_empty'
-- (раньше внешнего ключа, который дал бы безымянный 23503).
--
-- Коды сверх списка плана (тоже переводятся на клиенте): 'line_not_added'
-- (снять/привязать можно только строку обхода; ставит и страж 223),
-- 'signature_path_invalid' (картинка подписи не из папки этого пересчёта),
-- 'same_location' (перенос в ту же локацию), 'line_kind_mismatch' («та же вещь»
-- другого вида), 'book_kind_invalid'.
--
-- Проверка после применения (облако):
--   select
--    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--      where n.nspname = 'public' and p.proname in (
--       'inventory_move_item','inventory_move_item_to_location','inventory_book_quantity',
--       'inventory_set_missing','inventory_dispose_item','inventory_restore_item',
--       'inventory_delete_item','inventory_resolve_item','inventory_start_count',
--       'inventory_record_entry','inventory_add_item_during_count','inventory_withdraw_added_line',
--       'inventory_link_same_item','inventory_mark_rest_missing','inventory_set_count_status',
--       'inventory_set_line_resolution','inventory_add_signature','inventory_mark_signature_unable',
--       'inventory_void_signature','inventory_close_count','inventory_annul_count')) as rpcs,          -- 21
--    has_function_privilege('authenticated', 'public.inventory_close_count(uuid)', 'EXECUTE') as close_auth, -- true
--    has_function_privilege('anon', 'public.inventory_close_count(uuid)', 'EXECUTE') as close_anon,        -- false
--    has_function_privilege('authenticated', 'public.inventory_require(uuid,text)', 'EXECUTE') as req_auth, -- false
--    exists (select 1 from pg_trigger where tgname = 'inventory_places_count_guard') as place_guard,       -- true
--    (select prosrc like '%clock_timestamp()%' from pg_proc where proname = 'inventory_count_entries_guard') as entry_clock; -- true

begin;
set local lock_timeout = '5s';

-- ═══ 0. Время отметок и подписей — момент записи ════════════════════════════
-- Тела — как в 223, кроме clock_timestamp() вместо now().
create or replace function public.inventory_count_entries_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count_org uuid;
  v_status text;
begin
  if tg_op = 'DELETE' then
    if coalesce(current_setting('kepwise.org_delete', true), '') = 'on'
       or not exists (select 1 from public.inventory_counts c where c.id = old.count_id)
       or not exists (select 1 from public.inventory_count_lines l where l.id = old.line_id) then
      return old;
    end if;
    raise exception 'count_entry_immutable' using errcode = 'P0001';
  end if;

  if tg_op = 'UPDATE' then
    -- Каскад (200 § 7): удаление аккаунта считающего. Имя осталось снимком.
    if pg_trigger_depth() > 1
       and old.counted_by is not null and new.counted_by is null
       and (to_jsonb(new) - 'counted_by') = (to_jsonb(old) - 'counted_by') then
      return new;
    end if;
    raise exception 'count_entry_immutable' using errcode = 'P0001';
  end if;

  select c.organization_id, c.status into v_count_org, v_status
    from public.inventory_counts c where c.id = new.count_id;
  if v_status is null or v_status not in ('counting', 'review') then
    raise exception 'count_closed_immutable' using errcode = 'P0001';
  end if;
  if new.organization_id is distinct from v_count_org
     or not exists (select 1 from public.inventory_count_lines l
                     where l.id = new.line_id and l.count_id = new.count_id) then
    raise exception 'count_org_mismatch' using errcode = 'P0001';
  end if;
  -- «Последняя отметка» — по часам базы в момент записи, не устройства.
  new.created_at := clock_timestamp();
  return new;
end;
$$;

revoke all on function public.inventory_count_entries_guard() from public, anon, authenticated;

create or replace function public.inventory_count_signatures_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count_org uuid;
  v_status text;
begin
  if tg_op = 'DELETE' then
    if coalesce(current_setting('kepwise.org_delete', true), '') = 'on'
       or not exists (select 1 from public.inventory_counts c where c.id = old.count_id) then
      return old;
    end if;
    raise exception 'count_signature_immutable' using errcode = 'P0001';
  end if;

  -- Каскад (200 § 7): удаление аккаунта подписавшего, хозяина устройства или
  -- отменившего. Только «uuid → null», остальная строка прежняя.
  if tg_op = 'UPDATE'
     and pg_trigger_depth() > 1
     and (new.signer_user_id is null or new.signer_user_id is not distinct from old.signer_user_id)
     and (new.captured_by is null or new.captured_by is not distinct from old.captured_by)
     and (new.voided_by is null or new.voided_by is not distinct from old.voided_by)
     and (to_jsonb(new) - 'signer_user_id' - 'captured_by' - 'voided_by')
         = (to_jsonb(old) - 'signer_user_id' - 'captured_by' - 'voided_by') then
    return new;
  end if;

  select c.organization_id, c.status into v_count_org, v_status
    from public.inventory_counts c where c.id = new.count_id;
  if v_status is null or v_status not in ('counting', 'review') then
    raise exception 'count_closed_immutable' using errcode = 'P0001';
  end if;

  if tg_op = 'INSERT' then
    if new.organization_id is distinct from v_count_org then
      raise exception 'count_org_mismatch' using errcode = 'P0001';
    end if;
    if coalesce(new.status, '') not in ('signed', 'unable')
       or new.voided_at is not null or new.voided_by is not null or new.void_reason is not null then
      raise exception 'count_signature_immutable' using errcode = 'P0001';
    end if;
    if new.status = 'signed' then
      new.signed_at := clock_timestamp();
    end if;
    new.created_at := clock_timestamp();
    return new;
  end if;

  -- Единственная правка — отмена живой подписи с причиной; остальное прежнее.
  if old.status in ('signed', 'unable') and new.status = 'voided'
     and (to_jsonb(new) - 'status' - 'voided_at' - 'voided_by' - 'void_reason')
         = (to_jsonb(old) - 'status' - 'voided_at' - 'voided_by' - 'void_reason') then
    if char_length(btrim(coalesce(new.void_reason, ''))) = 0 then
      raise exception 'void_reason_required' using errcode = 'P0001';
    end if;
    new.voided_at := clock_timestamp();
    return new;
  end if;
  raise exception 'count_signature_immutable' using errcode = 'P0001';
end;
$$;

revoke all on function public.inventory_count_signatures_guard() from public, anon, authenticated;

-- ═══ 1. Внутренние помощники (клиенту не выданы) ═══════════════════════════
-- Право на локацию: 'view' — видно (член ∩ право «Инвентаря»), 'edit' — правка,
-- 'direct' — правка действующим участником, не сеансом поддержки.
create or replace function public.inventory_require(p_org uuid, p_level text)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if p_org is null
     or not (p_org in (select public.member_org_ids())
             and p_org in (select public.module_org_ids('inventory'))) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if p_level in ('edit', 'direct')
     and not (p_org in (select public.edit_org_ids('inventory'))) then
    raise exception 'no_right' using errcode = 'P0001';
  end if;
  if p_level = 'direct'
     and not (p_org in (select public.member_org_ids_direct())) then
    raise exception 'support_session_forbidden' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function public.inventory_require(uuid, text) from public, anon, authenticated;

-- Сегодня в поясе фирмы (не UTC: в 00:30 по Берлину это уже сегодня).
create or replace function public.inventory_today(p_org uuid)
returns date
language sql
stable
security definer
set search_path = public
as $$
  select (now() at time zone coalesce(o.timezone, 'Europe/Berlin'))::date
    from public.organizations o where o.id = p_org;
$$;

revoke all on function public.inventory_today(uuid) from public, anon, authenticated;

-- Название локации для людей (как в 198): у головной — location_name, у локации — имя.
create or replace function public.inventory_org_label(p_org uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(nullif(btrim(case when o.parent_id is null then coalesce(o.location_name, '') else o.name end), ''), o.name)
    from public.organizations o where o.id = p_org;
$$;

revoke all on function public.inventory_org_label(uuid) from public, anon, authenticated;

-- Имя человека снимком: профиль, иначе почта.
create or replace function public.inventory_user_name(p_user uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select nullif(btrim(p.full_name), '') from public.profiles p where p.id = p_user),
    (select u.email::text from auth.users u where u.id = p_user),
    '—');
$$;

revoke all on function public.inventory_user_name(uuid) from public, anon, authenticated;

-- Название открытого пересчёта, который держит вещь (Inventursperre), или null.
create or replace function public.inventory_item_lock_title(p_item uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select c.title
    from public.inventory_count_lines l
    join public.inventory_counts c on c.id = l.count_id
   where l.item_id = p_item
     and c.status in ('counting', 'review')
     and l.withdrawn_at is null
   limit 1;
$$;

revoke all on function public.inventory_item_lock_title(uuid) from public, anon, authenticated;

create or replace function public.inventory_assert_unlocked(p_item uuid)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_title text := public.inventory_item_lock_title(p_item);
begin
  if v_title is not null then
    raise exception 'item_in_open_count' using errcode = 'P0001', detail = v_title;
  end if;
end;
$$;

revoke all on function public.inventory_assert_unlocked(uuid) from public, anon, authenticated;

-- Вещь под запись: строка под замком, право правки в её локации.
create or replace function public.inventory_item_for_write(p_item uuid)
returns public.inventory_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.inventory_items;
begin
  select * into v from public.inventory_items where id = p_item for update;
  if v.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform public.inventory_require(v.organization_id, 'edit');
  return v;
end;
$$;

revoke all on function public.inventory_item_for_write(uuid) from public, anon, authenticated;

-- Деловая дата события: по умолчанию сегодня; не в будущем и не раньше дня
-- снимка последнего закрытого пересчёта этой вещи.
create or replace function public.inventory_occurred_on(p_item uuid, p_org uuid, p_on date)
returns date
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := public.inventory_today(p_org);
  v_on date := coalesce(p_on, v_today);
  v_last date;
begin
  if v_on > v_today then
    raise exception 'occurred_on_future' using errcode = 'P0001';
  end if;
  select max(c.snapshot_on) into v_last
    from public.inventory_count_lines l
    join public.inventory_counts c on c.id = l.count_id
   where l.item_id = p_item
     and c.status = 'closed'
     and l.withdrawn_at is null
     and l.same_as_line_id is null;
  if v_last is not null and v_on < v_last then
    raise exception 'occurred_on_before_count' using errcode = 'P0001';
  end if;
  return v_on;
end;
$$;

revoke all on function public.inventory_occurred_on(uuid, uuid, date) from public, anon, authenticated;

-- Правило удаления (спек 5.2; то же держит страж удаления 223): в журнале одни
-- created/edited и нет живых строк пересчёта, кроме аннулированных пересчётов и
-- строк «добавлено по ошибке» / «та же вещь».
create or replace function public.inventory_item_deletable(p_item uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (select 1 from public.inventory_events e
                      where e.item_id = p_item and e.kind not in ('created', 'edited'))
     and not exists (select 1
                       from public.inventory_count_lines l
                       join public.inventory_counts c on c.id = l.count_id
                      where l.item_id = p_item
                        and c.status <> 'annulled'
                        and l.withdrawn_at is null
                        and l.same_as_line_id is null);
$$;

revoke all on function public.inventory_item_deletable(uuid) from public, anon, authenticated;

-- Вещь, заведённая при обходе ЭТОГО пересчёта и без другой истории, удаляется,
-- когда её строку сняли («добавлено по ошибке») или привязали («та же вещь»).
-- Вещь, существовавшая до пересчёта (перенесена сюда, заведена раньше), остаётся.
create or replace function public.inventory_drop_added_item(p_item uuid, p_count uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_item is null
     or not exists (select 1 from public.inventory_events e
                     where e.item_id = p_item and e.kind = 'created' and e.count_id = p_count)
     or not public.inventory_item_deletable(p_item) then
    return false;
  end if;
  delete from public.inventory_items where id = p_item;
  return true;
end;
$$;

revoke all on function public.inventory_drop_added_item(uuid, uuid) from public, anon, authenticated;

-- ═══ 2. Места: рамка открытого пересчёта и вещи ═════════════════════════════
create or replace function public.inventory_places_count_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('kepwise.org_delete', true), '') = 'on' then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    -- Каскад от удалённой локации — не держим.
    if not exists (select 1 from public.organizations o where o.id = old.organization_id) then
      return old;
    end if;
    if exists (select 1 from public.inventory_items i where i.place_id = old.id) then
      raise exception 'place_not_empty' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.inventory_counts c
                where c.organization_id = old.organization_id
                  and c.status in ('counting', 'review')
                  and old.id = any (c.place_ids)) then
      raise exception 'count_open' using errcode = 'P0001';
    end if;
    return old;
  end if;
  if old.archived_at is null and new.archived_at is not null
     and exists (select 1 from public.inventory_counts c
                  where c.organization_id = old.organization_id
                    and c.status in ('counting', 'review')
                    and old.id = any (c.place_ids)) then
    raise exception 'count_open' using errcode = 'P0001';
  end if;
  -- В архив — только пустое место: вещи на месте из архива пропали бы с экрана
  -- счёта и из выбора места, оставаясь на нём (экран держит это же, база — от гонки).
  if old.archived_at is null and new.archived_at is not null
     and exists (select 1 from public.inventory_items i
                  where i.place_id = old.id and i.status <> 'disposed') then
    raise exception 'place_not_empty' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.inventory_places_count_guard() from public, anon, authenticated;

drop trigger if exists inventory_places_count_guard on public.inventory_places;
create trigger inventory_places_count_guard
  before update or delete on public.inventory_places
  for each row execute function public.inventory_places_count_guard();

-- Открытый пересчёт локации, в рамку которого входит место (вся локация или
-- место в place_ids), — его название, иначе null. Inventursperre с обеих сторон
-- (решение 11, R13): вещь не въезжает в место, которое сейчас считают, — иначе
-- её нет в снимке, и на дату отчёта она не попала бы ни в один протокол.
create or replace function public.inventory_place_count_title(p_place uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select c.title
    from public.inventory_places p
    join public.inventory_counts c on c.organization_id = p.organization_id
   where p.id = p_place
     and c.status in ('counting', 'review')
     and (c.place_ids is null or p.id = any (c.place_ids))
   limit 1;
$$;

revoke all on function public.inventory_place_count_title(uuid) from public, anon, authenticated;

-- ═══ 3. Вещи ═════════════════════════════════════════════════════════════════

-- Перемещение внутри локации (место + уточнение).
create or replace function public.inventory_move_item(
  p_item uuid, p_place uuid, p_place_detail text, p_note text, p_occurred_on date)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev text := coalesce(current_setting('kepwise.inventory_rpc', true), '');
  v_uid uuid := public.verified_uid();
  v_item public.inventory_items;
  v_on date;
  v_place public.inventory_places;
  v_detail text := nullif(btrim(coalesce(p_place_detail, '')), '');
  v_title text;
begin
  v_item := public.inventory_item_for_write(p_item);
  if v_item.status = 'disposed' then
    raise exception 'item_disposed' using errcode = 'P0001';
  end if;
  perform public.inventory_assert_unlocked(p_item);
  v_on := public.inventory_occurred_on(p_item, v_item.organization_id, p_occurred_on);
  select * into v_place from public.inventory_places where id = p_place;
  if v_place.id is null or v_place.organization_id <> v_item.organization_id then
    raise exception 'place_other_location' using errcode = 'P0001';
  end if;
  if v_place.archived_at is not null then
    raise exception 'place_archived' using errcode = 'P0001';
  end if;
  if v_place.id = v_item.place_id and v_detail is not distinct from v_item.place_detail then
    return;
  end if;
  if v_place.id <> v_item.place_id then
    v_title := public.inventory_place_count_title(v_place.id);
    if v_title is not null then
      raise exception 'target_in_open_count' using errcode = 'P0001', detail = v_title;
    end if;
  end if;

  perform set_config('kepwise.inventory_rpc', 'on', true);
  update public.inventory_items set place_id = v_place.id, place_detail = v_detail where id = p_item;
  insert into public.inventory_events
    (organization_id, item_id, kind, from_place_id, from_place_name, to_place_id, to_place_name,
     note, changes, occurred_on, created_by)
  values
    (v_item.organization_id, p_item, 'moved', v_item.place_id,
     (select p.name from public.inventory_places p where p.id = v_item.place_id),
     v_place.id, v_place.name, nullif(btrim(coalesce(p_note, '')), ''),
     case when v_detail is distinct from v_item.place_detail
          then jsonb_build_object('place_detail', jsonb_build_object('from', v_item.place_detail, 'to', v_detail)) end,
     v_on, v_uid);
  perform set_config('kepwise.inventory_rpc', v_prev, true);
end;
$$;

revoke all on function public.inventory_move_item(uuid, uuid, text, text, date) from public, anon;
grant execute on function public.inventory_move_item(uuid, uuid, text, text, date) to authenticated;

-- Перенос в другую локацию фирмы (клон 198): право правки в обеих, вещь не в
-- открытом пересчёте, место — целевой локации и не в рамке её открытого
-- пересчёта (R13; исключение — «Перенести сюда» из самого этого пересчёта,
-- inventory_move_item_here). Вещь и её журнал переезжают,
-- событие relocated хранит снимок названий локаций и мест. Номер уникален на
-- фирму — столкнуться не может. Файлы остаются где лежат (выдаются после гарда).
create or replace function public.inventory_move_item_to_location(
  p_item uuid, p_target uuid, p_place uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev text := coalesce(current_setting('kepwise.inventory_rpc', true), '');
  v_uid uuid := public.verified_uid();
  v_item public.inventory_items;
  v_target_company uuid;
  v_place public.inventory_places;
  v_title text;
begin
  select * into v_item from public.inventory_items where id = p_item for update;
  if v_item.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform public.inventory_require(v_item.organization_id, 'view');
  if p_target = v_item.organization_id then
    raise exception 'same_location' using errcode = 'P0001';
  end if;
  select coalesce(o.parent_id, o.id) into v_target_company from public.organizations o where o.id = p_target;
  if v_target_company is null or v_target_company <> v_item.company_id then
    raise exception 'target_other_company' using errcode = 'P0001';
  end if;
  if not (v_item.organization_id in (select public.edit_org_ids('inventory')))
     or not (p_target in (select public.member_org_ids()))
     or not (p_target in (select public.edit_org_ids('inventory'))) then
    raise exception 'no_right' using errcode = 'P0001';
  end if;
  if v_item.status = 'disposed' then
    raise exception 'item_disposed' using errcode = 'P0001';
  end if;
  perform public.inventory_assert_unlocked(p_item);
  select * into v_place from public.inventory_places where id = p_place;
  if v_place.id is null or v_place.organization_id <> p_target then
    raise exception 'place_other_location' using errcode = 'P0001';
  end if;
  if v_place.archived_at is not null then
    raise exception 'place_archived' using errcode = 'P0001';
  end if;
  -- Пропуск ставит только inventory_move_item_here (id пересчёта, в который
  -- вещь встаёт строкой обхода): клиенту настройки транзакции не доступны.
  v_title := public.inventory_place_count_title(v_place.id);
  if v_title is not null
     and not exists (select 1 from public.inventory_counts c
                      where c.organization_id = p_target and c.status in ('counting', 'review')
                        and c.id::text = coalesce(current_setting('kepwise.inventory_move_into_count', true), '')) then
    raise exception 'target_in_open_count' using errcode = 'P0001', detail = v_title;
  end if;

  perform set_config('kepwise.inventory_rpc', 'on', true);
  update public.inventory_items set organization_id = p_target, place_id = v_place.id where id = p_item;
  update public.inventory_events set organization_id = p_target where item_id = p_item;
  insert into public.inventory_events
    (organization_id, item_id, kind, from_place_id, from_place_name, to_place_id, to_place_name,
     from_org_id, from_org_name, to_org_id, to_org_name, note, occurred_on, created_by)
  values
    (p_target, p_item, 'relocated', v_item.place_id,
     (select p.name from public.inventory_places p where p.id = v_item.place_id),
     v_place.id, v_place.name,
     v_item.organization_id, public.inventory_org_label(v_item.organization_id),
     p_target, public.inventory_org_label(p_target),
     nullif(btrim(coalesce(p_note, '')), ''), public.inventory_today(p_target), v_uid);
  perform set_config('kepwise.inventory_rpc', v_prev, true);
end;
$$;

revoke all on function public.inventory_move_item_to_location(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.inventory_move_item_to_location(uuid, uuid, uuid, text) to authenticated;

-- Приход / расход / поправка остатка вещи по количеству. Для 'correct' p_qty —
-- новый остаток, причина обязательна. В минус уйти нельзя. Возвращает остаток.
create or replace function public.inventory_book_quantity(
  p_item uuid, p_kind text, p_qty numeric, p_occurred_on date, p_note text)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev text := coalesce(current_setting('kepwise.inventory_rpc', true), '');
  v_uid uuid := public.verified_uid();
  v_item public.inventory_items;
  v_on date;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_after numeric;
begin
  v_item := public.inventory_item_for_write(p_item);
  if v_item.status = 'disposed' then
    raise exception 'item_disposed' using errcode = 'P0001';
  end if;
  if v_item.kind <> 'stock' then
    raise exception 'piece_quantity' using errcode = 'P0001';
  end if;
  if p_kind is null or p_kind not in ('in', 'out', 'correct') then
    raise exception 'book_kind_invalid' using errcode = 'P0001';
  end if;
  if p_qty = 'NaN' then
    raise exception 'quantity_invalid' using errcode = 'P0001';
  end if;
  if p_qty is null or p_qty < 0 then
    raise exception 'quantity_negative' using errcode = 'P0001';
  end if;
  if p_kind = 'correct' and v_note is null then
    raise exception 'reason_missing' using errcode = 'P0001';
  end if;
  perform public.inventory_assert_unlocked(p_item);
  v_on := public.inventory_occurred_on(p_item, v_item.organization_id, p_occurred_on);

  v_after := case p_kind when 'in' then v_item.quantity + p_qty
                         when 'out' then v_item.quantity - p_qty
                         else p_qty end;
  if v_after < 0 then
    raise exception 'quantity_negative' using errcode = 'P0001';
  end if;
  if v_after = v_item.quantity then
    return v_after;
  end if;

  perform set_config('kepwise.inventory_rpc', 'on', true);
  update public.inventory_items set quantity = v_after where id = p_item;
  insert into public.inventory_events
    (organization_id, item_id, kind, qty_delta, qty_after, reason, note, occurred_on, created_by)
  values
    (v_item.organization_id, p_item,
     case p_kind when 'in' then 'booked_in' when 'out' then 'booked_out' else 'corrected' end,
     v_after - v_item.quantity, v_after,
     case when p_kind = 'correct' then v_note end,
     case when p_kind <> 'correct' then v_note end,
     v_on, v_uid);
  perform set_config('kepwise.inventory_rpc', v_prev, true);
  return v_after;
end;
$$;

revoke all on function public.inventory_book_quantity(uuid, text, numeric, date, text) from public, anon;
grant execute on function public.inventory_book_quantity(uuid, text, numeric, date, text) to authenticated;

-- «Пропала» (p_missing = true) / «Нашлась» (false). Повтор — без нового события.
create or replace function public.inventory_set_missing(
  p_item uuid, p_missing boolean, p_note text, p_occurred_on date)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev text := coalesce(current_setting('kepwise.inventory_rpc', true), '');
  v_uid uuid := public.verified_uid();
  v_item public.inventory_items;
  v_on date;
  v_to text := case when coalesce(p_missing, true) then 'missing' else 'active' end;
begin
  v_item := public.inventory_item_for_write(p_item);
  if v_item.status = 'disposed' then
    raise exception 'item_disposed' using errcode = 'P0001';
  end if;
  perform public.inventory_assert_unlocked(p_item);
  v_on := public.inventory_occurred_on(p_item, v_item.organization_id, p_occurred_on);
  if v_item.status = v_to then
    return;
  end if;

  perform set_config('kepwise.inventory_rpc', 'on', true);
  update public.inventory_items set status = v_to where id = p_item;
  insert into public.inventory_events
    (organization_id, item_id, kind, note, occurred_on, created_by)
  values
    (v_item.organization_id, p_item, case when v_to = 'missing' then 'marked_missing' else 'found' end,
     nullif(btrim(coalesce(p_note, '')), ''), v_on, v_uid);
  perform set_config('kepwise.inventory_rpc', v_prev, true);
end;
$$;

revoke all on function public.inventory_set_missing(uuid, boolean, text, date) from public, anon;
grant execute on function public.inventory_set_missing(uuid, boolean, text, date) to authenticated;

-- Списание (Ausmusterung): дата, причина, заметка, выручка. Номер не освобождается.
create or replace function public.inventory_dispose_item(
  p_item uuid, p_reason text, p_on date, p_note text, p_proceeds numeric)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev text := coalesce(current_setting('kepwise.inventory_rpc', true), '');
  v_uid uuid := public.verified_uid();
  v_item public.inventory_items;
  v_today date;
  v_on date;
  v_found_on date;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  v_item := public.inventory_item_for_write(p_item);
  if v_item.status = 'disposed' then
    raise exception 'item_disposed' using errcode = 'P0001';
  end if;
  if p_reason is null or p_reason not in ('sold', 'scrapped', 'defect', 'lost', 'stolen', 'donated', 'other') then
    raise exception 'reason_missing' using errcode = 'P0001';
  end if;
  if p_proceeds = 'NaN' then
    raise exception 'quantity_invalid' using errcode = 'P0001';
  end if;
  if p_proceeds is not null and p_proceeds < 0 then
    raise exception 'quantity_negative' using errcode = 'P0001';
  end if;
  perform public.inventory_assert_unlocked(p_item);
  v_today := public.inventory_today(v_item.organization_id);
  v_on := coalesce(p_on, v_today);
  if v_on > v_today then
    raise exception 'occurred_on_future' using errcode = 'P0001';
  end if;
  -- Не раньше последнего закрытого пересчёта, который вещь НАШЁЛ.
  select max(c.snapshot_on) into v_found_on
    from public.inventory_count_lines l
    join public.inventory_counts c on c.id = l.count_id
   where l.item_id = p_item
     and c.status = 'closed'
     and l.withdrawn_at is null
     and l.same_as_line_id is null
     and l.counted_qty > 0;
  if v_found_on is not null and v_on < v_found_on then
    raise exception 'dispose_before_count' using errcode = 'P0001';
  end if;

  perform set_config('kepwise.inventory_rpc', 'on', true);
  update public.inventory_items
     set status = 'disposed', disposed_on = v_on, disposal_reason = p_reason,
         disposal_note = v_note, disposal_proceeds_net = p_proceeds
   where id = p_item;
  insert into public.inventory_events
    (organization_id, item_id, kind, reason, note, occurred_on, created_by)
  values
    (v_item.organization_id, p_item, 'disposed', p_reason, v_note, v_on, v_uid);
  perform set_config('kepwise.inventory_rpc', v_prev, true);
end;
$$;

revoke all on function public.inventory_dispose_item(uuid, text, date, text, numeric) from public, anon;
grant execute on function public.inventory_dispose_item(uuid, text, date, text, numeric) to authenticated;

-- Восстановление списанной — с причиной. Если старое место в архиве, нужно новое.
-- Повтор (вещь уже не списана) — без изменений.
create or replace function public.inventory_restore_item(p_item uuid, p_reason text, p_place uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev text := coalesce(current_setting('kepwise.inventory_rpc', true), '');
  v_uid uuid := public.verified_uid();
  v_item public.inventory_items;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_place public.inventory_places;
begin
  v_item := public.inventory_item_for_write(p_item);
  if v_item.status <> 'disposed' then
    return;
  end if;
  if v_reason is null then
    raise exception 'reason_missing' using errcode = 'P0001';
  end if;
  perform public.inventory_assert_unlocked(p_item);
  select * into v_place from public.inventory_places where id = coalesce(p_place, v_item.place_id);
  if v_place.id is null or v_place.organization_id <> v_item.organization_id then
    raise exception 'place_other_location' using errcode = 'P0001';
  end if;
  if v_place.archived_at is not null then
    raise exception 'place_archived' using errcode = 'P0001';
  end if;

  perform set_config('kepwise.inventory_rpc', 'on', true);
  update public.inventory_items
     set status = 'active', place_id = v_place.id, disposed_on = null, disposal_reason = null,
         disposal_note = null, disposal_proceeds_net = null
   where id = p_item;
  insert into public.inventory_events
    (organization_id, item_id, kind, from_place_id, from_place_name, to_place_id, to_place_name,
     reason, occurred_on, created_by)
  values
    (v_item.organization_id, p_item, 'restored',
     case when v_place.id <> v_item.place_id then v_item.place_id end,
     case when v_place.id <> v_item.place_id then (select p.name from public.inventory_places p where p.id = v_item.place_id) end,
     v_place.id, v_place.name, v_reason,
     public.inventory_today(v_item.organization_id), v_uid);
  perform set_config('kepwise.inventory_rpc', v_prev, true);
end;
$$;

revoke all on function public.inventory_restore_item(uuid, text, uuid) from public, anon;
grant execute on function public.inventory_restore_item(uuid, text, uuid) to authenticated;

-- Удаление вещи, заведённой по ошибке (и откат импорта, 225): только без истории.
-- Файлы вещи удаляет действие сервисным ключом после успешного вызова.
create or replace function public.inventory_delete_item(p_item uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.inventory_items;
begin
  v_item := public.inventory_item_for_write(p_item);
  perform public.inventory_assert_unlocked(p_item);
  if not public.inventory_item_deletable(p_item) then
    raise exception 'item_has_history' using errcode = 'P0001';
  end if;
  delete from public.inventory_items where id = p_item;
end;
$$;

revoke all on function public.inventory_delete_item(uuid) from public, anon;
grant execute on function public.inventory_delete_item(uuid) to authenticated;

-- QR-наклейка (/i/[id], образец узкого чтения 201): где вещь и можно ли открыть.
--   • право «Инвентаря» в локации вещи → {organization_id, location_label, can_open: true};
--   • участник фирмы вещи без этого права → {"no_right": true} — без данных вещи;
--   • иначе (чужая фирма, не вошёл, нет вещи) → null («не найдено»).
create or replace function public.inventory_resolve_item(p_item uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_company uuid;
begin
  if p_item is null or public.verified_uid() is null then
    return null;
  end if;
  select i.organization_id, i.company_id into v_org, v_company
    from public.inventory_items i where i.id = p_item;
  if v_org is null then
    return null;
  end if;
  if v_org in (select public.member_org_ids())
     and v_org in (select public.module_org_ids('inventory')) then
    return jsonb_build_object(
      'organization_id', v_org,
      'location_label', public.inventory_org_label(v_org),
      'can_open', true);
  end if;
  if exists (select 1 from public.organizations o
              where (o.id = v_company or o.parent_id = v_company)
                and o.id in (select public.member_org_ids_direct())) then
    return jsonb_build_object('no_right', true);
  end if;
  return null;
end;
$$;

revoke all on function public.inventory_resolve_item(uuid) from public, anon;
grant execute on function public.inventory_resolve_item(uuid) to authenticated;

-- ═══ 4. Пересчёт: старт и счёт ══════════════════════════════════════════════

-- Старт: снимок «что должно быть» одним запросом (все не списанные вещи области,
-- по месту и номеру). Номер пересчёта в локации — max + 1 под замком локации.
create or replace function public.inventory_start_count(
  p_org uuid, p_title text, p_method text, p_reference_date date, p_place_ids uuid[],
  p_blind boolean, p_instruction text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.verified_uid();
  v_places uuid[] := case when coalesce(cardinality(p_place_ids), 0) = 0 then null else p_place_ids end;
  v_no integer;
  v_today date;
  v_id uuid;
begin
  perform public.inventory_require(p_org, 'direct');
  perform pg_advisory_xact_lock(hashtextextended('inventory_counts:' || p_org::text, 0));
  if exists (select 1 from public.inventory_counts c
              where c.organization_id = p_org and c.status in ('counting', 'review')) then
    raise exception 'count_open' using errcode = 'P0001';
  end if;
  if v_places is not null then
    if exists (select 1 from unnest(v_places) x(id)
                left join public.inventory_places p on p.id = x.id
               where p.id is null or p.organization_id <> p_org) then
      raise exception 'place_other_location' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.inventory_places p
                where p.id = any (v_places) and p.archived_at is not null) then
      raise exception 'place_archived' using errcode = 'P0001';
    end if;
  end if;

  v_today := public.inventory_today(p_org);
  select coalesce(max(c.count_no), 0) + 1 into v_no from public.inventory_counts c where c.organization_id = p_org;

  -- Вещи области под разделяемый замок: приход/расход, начатый раньше, допишется
  -- до снимка; начатый позже увидит пересчёт и откажет (Inventursperre).
  perform 1 from public.inventory_items i
   where i.organization_id = p_org and i.status <> 'disposed'
     and (v_places is null or i.place_id = any (v_places))
   for share;

  insert into public.inventory_counts
    (organization_id, count_no, title, method, reference_date, place_ids, blind_stock, instruction,
     snapshot_on, started_by, started_by_name)
  values
    (p_org, v_no,
     coalesce(nullif(btrim(coalesce(p_title, '')), ''), 'Inventur ' || v_no),
     coalesce(p_method, 'stichtag'),
     coalesce(p_reference_date, v_today),
     v_places, coalesce(p_blind, true), coalesce(p_instruction, ''),
     v_today, v_uid, public.inventory_user_name(v_uid))
  returning id into v_id;

  insert into public.inventory_count_lines
    (organization_id, count_id, line_no, item_id, source, item_kind, inventory_number, item_name,
     serial_number, unit, place_id, place_name, place_detail, expected_qty, expected_status)
  select p_org, v_id,
         row_number() over (order by lower(p.name), lower(i.inventory_number), i.id),
         i.id, 'snapshot', i.kind, i.inventory_number, i.name, i.serial_number, i.unit,
         i.place_id, p.name, i.place_detail, i.quantity, i.status
    from public.inventory_items i
    join public.inventory_places p on p.id = i.place_id
   where i.organization_id = p_org and i.status <> 'disposed'
     and (v_places is null or i.place_id = any (v_places));

  return v_id;
end;
$$;

revoke all on function public.inventory_start_count(uuid, text, text, date, uuid[], boolean, text) from public, anon;
grant execute on function public.inventory_start_count(uuid, text, text, date, uuid[], boolean, text) to authenticated;

-- Отметка считающего. Заголовок — FOR SHARE (закрытие ждёт отметки и наоборот).
-- В counting пишут считающие; в review — тоже, но с причиной поправки (p_note).
-- id отметки приходит от клиента: повтор возвращает duplicate = true.
create or replace function public.inventory_record_entry(
  p_count uuid, p_entry_id uuid, p_line uuid, p_qty numeric, p_found_place uuid,
  p_condition text, p_note text, p_is_recount boolean, p_device_at timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.verified_uid();
  v_count public.inventory_counts;
  v_line public.inventory_count_lines;
  v_seen record;
  v_place public.inventory_places;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_rows integer;
begin
  select * into v_count from public.inventory_counts where id = p_count for share;
  if v_count.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform public.inventory_require(v_count.organization_id, 'direct');

  if p_entry_id is not null then
    select e.count_id, e.line_id into v_seen from public.inventory_count_entries e where e.id = p_entry_id;
    if found then
      if v_seen.count_id <> p_count then
        raise exception 'not_found' using errcode = 'P0001';
      end if;
      return jsonb_build_object('line_id', v_seen.line_id, 'duplicate', true);
    end if;
  end if;

  if v_count.status not in ('counting', 'review') then
    raise exception 'count_not_open' using errcode = 'P0001';
  end if;
  select * into v_line from public.inventory_count_lines where id = p_line and count_id = p_count;
  if v_line.id is null or v_line.withdrawn_at is not null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if p_qty = 'NaN' then
    raise exception 'quantity_invalid' using errcode = 'P0001';
  end if;
  if p_qty is null or p_qty < 0 then
    raise exception 'quantity_negative' using errcode = 'P0001';
  end if;
  if v_line.item_kind = 'piece' and p_qty not in (0, 1) then
    raise exception 'piece_quantity' using errcode = 'P0001';
  end if;
  -- Строку обхода завели, потому что вещь здесь: «нет» (0) у неё не бывает.
  -- Ошиблись — «Добавлено по ошибке» (снять строку), а не отметка 0: иначе
  -- закрытие записало бы «заведено» / «нашлась» вещи, которой нет (I1).
  if v_line.source = 'added' and v_line.same_as_line_id is null and p_qty = 0 then
    raise exception 'added_line_zero' using errcode = 'P0001';
  end if;
  if v_count.status = 'review' and v_note is null then
    raise exception 'reason_missing' using errcode = 'P0001';
  end if;
  if p_found_place is not null then
    select * into v_place from public.inventory_places where id = p_found_place;
    if v_place.id is null or v_place.organization_id <> v_count.organization_id then
      raise exception 'place_other_location' using errcode = 'P0001';
    end if;
    if v_place.archived_at is not null then
      raise exception 'place_archived' using errcode = 'P0001';
    end if;
  end if;

  insert into public.inventory_count_entries
    (id, organization_id, count_id, line_id, counted_qty, found_place_id, found_place_name, condition,
     note, is_recount, correction_reason, counted_by, counter_name, device_recorded_at)
  values
    (coalesce(p_entry_id, gen_random_uuid()), v_count.organization_id, p_count, p_line, p_qty,
     v_place.id, v_place.name, p_condition, v_note,
     -- Nachzählung: после возврата из проверки отметки идут как «пересчёт заново».
     coalesce(p_is_recount, false) or (v_count.status = 'counting' and v_count.review_started_at is not null),
     case when v_count.status = 'review' then v_note end,
     v_uid, public.inventory_user_name(v_uid), p_device_at)
  on conflict (id) do nothing;
  get diagnostics v_rows = row_count;
  return jsonb_build_object('line_id', p_line, 'duplicate', v_rows = 0);
end;
$$;

revoke all on function public.inventory_record_entry(uuid, uuid, uuid, numeric, uuid, text, text, boolean, timestamptz) from public, anon;
grant execute on function public.inventory_record_entry(uuid, uuid, uuid, numeric, uuid, text, text, boolean, timestamptz) to authenticated;

-- «Нет в списке — добавить». Номер сначала ищется по всей фирме (спек 6.3, п. 2):
--   • вещь другой локации → {other_location: {item_id, location_label, can_move}},
--     ничего не создаётся; location_label — null, если человек в той локации не
--     состоит; can_move — правка в обеих и вещь не в открытом пересчёте там (тогда
--     клиент зовёт inventory_move_item_to_location и повторяет вызов);
--   • вещь этой локации в снимке пересчёта → 'number_taken_here' (её ищут поиском);
--   • вещь этой локации вне снимка (перенесена сюда, заведена после старта) →
--     строка обхода на неё, отметка «на месте», результат закрытия — found;
--   • иначе вещь создаётся с id клиента (событие created со ссылкой на пересчёт),
--     строка обхода + отметка «на месте»; результат закрытия — recorded.
-- Повтор с тем же p_item_id (или повтор для существующей вещи) — duplicate = true.
create or replace function public.inventory_add_item_during_count(
  p_count uuid, p_item_id uuid, p_kind text, p_name text, p_number text, p_qty numeric,
  p_unit text, p_place uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.verified_uid();
  v_count public.inventory_counts;
  v_company uuid;
  v_number text := nullif(btrim(coalesce(p_number, '')), '');
  v_kind text := coalesce(p_kind, 'piece');
  v_qty numeric;
  v_unit text;
  v_place public.inventory_places;
  v_item public.inventory_items;
  v_line record;
  v_line_id uuid;
begin
  select * into v_count from public.inventory_counts where id = p_count for share;
  if v_count.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform public.inventory_require(v_count.organization_id, 'direct');
  -- Добавления в пересчёт — по одному (номера строк обхода и повтор с тем же id):
  -- замок раньше проверки «вещь с этим id уже есть», иначе одновременный повтор
  -- из подвала получил бы 23505 вместо duplicate = true.
  perform pg_advisory_xact_lock(hashtextextended('inventory_count_lines:' || p_count::text, 0));

  -- Повтор из подвала: вещь с этим id уже есть.
  if p_item_id is not null and exists (select 1 from public.inventory_items i where i.id = p_item_id) then
    select l.id into v_line_id from public.inventory_count_lines l
     where l.count_id = p_count and l.item_id = p_item_id
     order by l.line_no limit 1;
    if v_line_id is null then
      raise exception 'not_found' using errcode = 'P0001';
    end if;
    return jsonb_build_object('item_id', p_item_id, 'line_id', v_line_id, 'duplicate', true);
  end if;

  if v_count.status not in ('counting', 'review') then
    raise exception 'count_not_open' using errcode = 'P0001';
  end if;
  if v_kind = 'piece' then
    if p_qty is not null and p_qty <> 1 then
      raise exception 'piece_quantity' using errcode = 'P0001';
    end if;
    v_qty := 1;
    v_unit := 'pcs';
  else
    v_qty := coalesce(p_qty, 0);
    if v_qty = 'NaN' then
      raise exception 'quantity_invalid' using errcode = 'P0001';
    end if;
    if v_qty < 0 then
      raise exception 'quantity_negative' using errcode = 'P0001';
    end if;
    -- Добавляют найденное: «нашли 0» — не строка обхода (см. record_entry).
    if v_qty = 0 then
      raise exception 'added_line_zero' using errcode = 'P0001';
    end if;
    v_unit := coalesce(nullif(p_unit, ''), 'pcs');
  end if;
  select * into v_place from public.inventory_places where id = p_place;
  if v_place.id is null or v_place.organization_id <> v_count.organization_id then
    raise exception 'place_other_location' using errcode = 'P0001';
  end if;
  if v_place.archived_at is not null then
    raise exception 'place_archived' using errcode = 'P0001';
  end if;

  select coalesce(o.parent_id, o.id) into v_company from public.organizations o where o.id = v_count.organization_id;

  if v_number is not null then
    select * into v_item from public.inventory_items i
     where i.company_id = v_company and lower(i.inventory_number) = lower(v_number);
    if v_item.id is not null then
      if v_item.organization_id <> v_count.organization_id then
        return jsonb_build_object('other_location', jsonb_build_object(
          'item_id', v_item.id,
          -- Локация названа, только если человек в ней состоит (спек 6.1).
          'location_label', case when v_item.organization_id in (select public.member_org_ids())
                                 then public.inventory_org_label(v_item.organization_id) end,
          'can_move', v_item.status <> 'disposed'
                      and v_item.organization_id in (select public.edit_org_ids('inventory'))
                      and v_count.organization_id in (select public.edit_org_ids('inventory'))
                      and public.inventory_item_lock_title(v_item.id) is null));
      end if;
      if v_item.status = 'disposed' then
        raise exception 'item_disposed' using errcode = 'P0001';
      end if;
      select l.id, l.source into v_line from public.inventory_count_lines l
       where l.count_id = p_count and l.item_id = v_item.id and l.withdrawn_at is null
       order by l.line_no limit 1;
      if v_line.id is not null then
        if v_line.source = 'added' then
          return jsonb_build_object('item_id', v_item.id, 'line_id', v_line.id, 'duplicate', true);
        end if;
        raise exception 'number_taken_here' using errcode = 'P0001';
      end if;
    end if;
  end if;

  if v_item.id is null then
    -- Новая вещь: триггер журнала 223 возьмёт ссылку на пересчёт из настройки.
    perform set_config('kepwise.inventory_count_id', p_count::text, true);
    insert into public.inventory_items
      (id, organization_id, kind, inventory_number, name, place_id, unit, quantity, created_by)
    values
      (coalesce(p_item_id, gen_random_uuid()), v_count.organization_id, v_kind, coalesce(v_number, ''),
       p_name, v_place.id, v_unit, v_qty, v_uid)
    returning * into v_item;
    perform set_config('kepwise.inventory_count_id', '', true);
  end if;

  insert into public.inventory_count_lines
    (organization_id, count_id, line_no, item_id, source, item_kind, inventory_number, item_name,
     serial_number, unit, place_id, place_name, place_detail)
  values
    (v_count.organization_id, p_count,
     (select coalesce(max(l.line_no), 0) + 1 from public.inventory_count_lines l where l.count_id = p_count),
     v_item.id, 'added', v_item.kind, v_item.inventory_number, v_item.name, v_item.serial_number, v_item.unit,
     v_place.id, v_place.name, v_item.place_detail)
  returning id into v_line_id;

  insert into public.inventory_count_entries
    (organization_id, count_id, line_id, counted_qty, found_place_id, found_place_name, counted_by, counter_name)
  values
    (v_count.organization_id, p_count, v_line_id,
     case when v_item.kind = 'piece' then 1 else v_qty end,
     v_place.id, v_place.name, v_uid, public.inventory_user_name(v_uid));

  return jsonb_build_object('item_id', v_item.id, 'line_id', v_line_id, 'duplicate', false);
end;
$$;

revoke all on function public.inventory_add_item_during_count(uuid, uuid, text, text, text, numeric, text, uuid) from public, anon;
grant execute on function public.inventory_add_item_during_count(uuid, uuid, text, text, text, numeric, text, uuid) to authenticated;

-- «Перенести сюда»: вещь другой локации фирмы переезжает в локацию пересчёта на
-- место p_place и в той же транзакции встаёт строкой обхода (итог «нашлась»).
-- Место в рамке этого пересчёта — пропуск R13 только для него (настройка
-- транзакции, клиенту недоступна). Вещь уже здесь (повтор после сбоя) — перенос
-- пропускается, строка добавляется; повтор целиком — duplicate = true.
-- Право: правка в обеих локациях и участие напрямую (протокол — люди фирмы).
create or replace function public.inventory_move_item_here(
  p_count uuid, p_item uuid, p_place uuid, p_qty numeric, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count public.inventory_counts;
  v_item public.inventory_items;
begin
  select * into v_count from public.inventory_counts where id = p_count for share;
  if v_count.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform public.inventory_require(v_count.organization_id, 'direct');
  if v_count.status not in ('counting', 'review') then
    raise exception 'count_not_open' using errcode = 'P0001';
  end if;
  select * into v_item from public.inventory_items where id = p_item;
  if v_item.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if v_item.organization_id <> v_count.organization_id then
    perform set_config('kepwise.inventory_move_into_count', p_count::text, true);
    perform public.inventory_move_item_to_location(p_item, v_count.organization_id, p_place, p_note);
    perform set_config('kepwise.inventory_move_into_count', '', true);
  end if;
  return public.inventory_add_item_during_count(
    p_count, null, v_item.kind, v_item.name, v_item.inventory_number,
    case when v_item.kind = 'piece' then null else p_qty end, v_item.unit, p_place);
end;
$$;

revoke all on function public.inventory_move_item_here(uuid, uuid, uuid, numeric, text) from public, anon;
grant execute on function public.inventory_move_item_here(uuid, uuid, uuid, numeric, text) to authenticated;

-- «Добавлено по ошибке»: строка обхода снимается с причиной (видна зачёркнутой),
-- вещь, заведённая этим обходом без другой истории, удаляется.
create or replace function public.inventory_withdraw_added_line(p_line uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.verified_uid();
  v_line public.inventory_count_lines;
  v_count public.inventory_counts;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into v_line from public.inventory_count_lines where id = p_line;
  if v_line.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select * into v_count from public.inventory_counts where id = v_line.count_id for share;
  perform public.inventory_require(v_count.organization_id, 'direct');
  if v_count.status not in ('counting', 'review') then
    raise exception 'count_not_open' using errcode = 'P0001';
  end if;
  if v_line.source <> 'added' then
    raise exception 'line_not_added' using errcode = 'P0001';
  end if;
  if v_line.withdrawn_at is not null then
    return;
  end if;
  if v_line.same_as_line_id is not null then
    raise exception 'line_not_added' using errcode = 'P0001';
  end if;
  if v_reason is null then
    raise exception 'reason_missing' using errcode = 'P0001';
  end if;

  update public.inventory_count_lines
     set withdrawn_at = now(), withdrawn_by = v_uid, withdrawn_reason = v_reason
   where id = p_line;
  perform public.inventory_drop_added_item(v_line.item_id, v_line.count_id);
end;
$$;

revoke all on function public.inventory_withdraw_added_line(uuid, text) from public, anon;
grant execute on function public.inventory_withdraw_added_line(uuid, text) to authenticated;

-- «Это та же вещь»: строка обхода привязывается к строке снимка того же пересчёта.
-- Закрытие засчитывает отметки обеих строк строке снимка; дубль-вещь, заведённая
-- этим обходом без другой истории, удаляется сразу.
create or replace function public.inventory_link_same_item(p_added_line uuid, p_snapshot_line uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_added public.inventory_count_lines;
  v_snap public.inventory_count_lines;
  v_count public.inventory_counts;
begin
  select * into v_added from public.inventory_count_lines where id = p_added_line;
  if v_added.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select * into v_count from public.inventory_counts where id = v_added.count_id for share;
  perform public.inventory_require(v_count.organization_id, 'direct');
  if v_count.status not in ('counting', 'review') then
    raise exception 'count_not_open' using errcode = 'P0001';
  end if;
  select * into v_snap from public.inventory_count_lines
   where id = p_snapshot_line and count_id = v_added.count_id;
  if v_snap.id is null or v_snap.withdrawn_at is not null or v_added.withdrawn_at is not null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if v_added.same_as_line_id = v_snap.id then
    return;
  end if;
  if v_added.source <> 'added' or v_added.same_as_line_id is not null or v_snap.source <> 'snapshot' then
    raise exception 'line_not_added' using errcode = 'P0001';
  end if;
  if v_added.item_kind <> v_snap.item_kind then
    raise exception 'line_kind_mismatch' using errcode = 'P0001';
  end if;

  update public.inventory_count_lines set same_as_line_id = v_snap.id where id = p_added_line;
  perform public.inventory_drop_added_item(v_added.item_id, v_added.count_id);
end;
$$;

revoke all on function public.inventory_link_same_item(uuid, uuid) from public, anon;
grant execute on function public.inventory_link_same_item(uuid, uuid) to authenticated;

-- «Отметить остальное как не найденное» (в проверке): строки снимка без отметок
-- (в месте p_place или во всей рамке) получают отметку 0 от руководителя и общую
-- причину разницы (её можно поправить по строке). Возвращает число строк.
create or replace function public.inventory_mark_rest_missing(p_count uuid, p_place uuid, p_reason text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.verified_uid();
  v_count public.inventory_counts;
  v_name text;
  v_lines uuid[];
begin
  select * into v_count from public.inventory_counts where id = p_count for share;
  if v_count.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform public.inventory_require(v_count.organization_id, 'direct');
  if v_count.status <> 'review' then
    raise exception 'count_not_open' using errcode = 'P0001';
  end if;
  if p_reason is null or p_reason not in (
       'consumption', 'booking_error', 'misplaced', 'lost', 'stolen', 'defect', 'found_unbooked', 'other') then
    raise exception 'reason_missing' using errcode = 'P0001';
  end if;
  v_name := public.inventory_user_name(v_uid);

  with marked as (
    insert into public.inventory_count_entries
      (organization_id, count_id, line_id, counted_qty, correction_reason, counted_by, counter_name)
    select v_count.organization_id, p_count, l.id, 0, p_reason, v_uid, v_name
      from public.inventory_count_lines l
     where l.count_id = p_count
       and l.source = 'snapshot'
       and l.withdrawn_at is null
       and (p_place is null or l.place_id = p_place)
       and not exists (
         select 1 from public.inventory_count_entries e
           join public.inventory_count_lines el on el.id = e.line_id
          where el.count_id = p_count and el.withdrawn_at is null
            and (el.id = l.id or el.same_as_line_id = l.id))
    returning line_id
  )
  select coalesce(array_agg(line_id), '{}') into v_lines from marked;

  -- Общая причина — строкам, где она нужна («Weiterhin vermisst» без причины).
  update public.inventory_count_lines l
     set difference_reason = coalesce(l.difference_reason, p_reason)
   where l.id = any (v_lines) and l.expected_status is distinct from 'missing';
  return cardinality(v_lines);
end;
$$;

revoke all on function public.inventory_mark_rest_missing(uuid, uuid, text) from public, anon;
grant execute on function public.inventory_mark_rest_missing(uuid, uuid, text) to authenticated;

-- Проверка ↔ счёт: 'review' — к проверке, 'counting' — пересчитать заново (Nachzählung).
create or replace function public.inventory_set_count_status(p_count uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count public.inventory_counts;
begin
  select * into v_count from public.inventory_counts where id = p_count for update;
  if v_count.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform public.inventory_require(v_count.organization_id, 'direct');
  if v_count.status not in ('counting', 'review') or p_status is null or p_status not in ('counting', 'review') then
    raise exception 'count_not_open' using errcode = 'P0001';
  end if;
  if v_count.status = p_status then
    return;
  end if;
  update public.inventory_counts set status = p_status where id = p_count;
end;
$$;

revoke all on function public.inventory_set_count_status(uuid, text) from public, anon;
grant execute on function public.inventory_set_count_status(uuid, text) to authenticated;

-- Решение руководителя по строке (пока пересчёт открыт): причина разницы
-- (null — снять), заметка, «перенести в найденное место».
create or replace function public.inventory_set_line_resolution(
  p_line uuid, p_reason text, p_note text, p_apply_move boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_line public.inventory_count_lines;
  v_count public.inventory_counts;
begin
  select * into v_line from public.inventory_count_lines where id = p_line;
  if v_line.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select * into v_count from public.inventory_counts where id = v_line.count_id for share;
  perform public.inventory_require(v_count.organization_id, 'direct');
  if v_count.status not in ('counting', 'review') then
    raise exception 'count_not_open' using errcode = 'P0001';
  end if;
  if v_line.withdrawn_at is not null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if p_reason is not null and p_reason not in (
       'consumption', 'booking_error', 'misplaced', 'lost', 'stolen', 'defect', 'found_unbooked', 'other') then
    raise exception 'reason_missing' using errcode = 'P0001';
  end if;
  update public.inventory_count_lines
     set difference_reason = p_reason,
         resolution_note = nullif(btrim(coalesce(p_note, '')), ''),
         apply_move = coalesce(p_apply_move, false)
   where id = p_line;
end;
$$;

revoke all on function public.inventory_set_line_resolution(uuid, text, text, boolean) from public, anon;
grant execute on function public.inventory_set_line_resolution(uuid, text, text, boolean) to authenticated;

-- ═══ 5. Подписи ══════════════════════════════════════════════════════════════

-- Подпись считающего или руководителя. Подписант — действующий участник локации
-- пересчёта (не обязательно тот, кто держит телефон: captured_by — вызывающий).
-- Картинка — signatures/<org>/inventur/<count>/… Живая подпись той же роли и
-- того же человека заменяется новой (прежняя снимается с причиной 'superseded').
create or replace function public.inventory_add_signature(
  p_count uuid, p_role text, p_signer_user uuid, p_signer_name text, p_path text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.verified_uid();
  v_count public.inventory_counts;
  v_id uuid;
begin
  select * into v_count from public.inventory_counts where id = p_count for share;
  if v_count.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform public.inventory_require(v_count.organization_id, 'direct');
  if v_count.status not in ('counting', 'review') then
    raise exception 'count_not_open' using errcode = 'P0001';
  end if;
  if p_role is null or p_role not in ('counter', 'leader') then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if p_signer_user is null or not exists (
       select 1 from public.organization_members m
        where m.organization_id = v_count.organization_id
          and m.user_id = p_signer_user and m.is_active) then
    raise exception 'not_company_member' using errcode = 'P0001';
  end if;
  if p_path is null
     or split_part(p_path, '/', 1) <> v_count.organization_id::text
     or split_part(p_path, '/', 2) <> 'inventur'
     or split_part(p_path, '/', 3) <> p_count::text
     or split_part(p_path, '/', 4) = ''
     or p_path like '%..%' then
    raise exception 'signature_path_invalid' using errcode = 'P0001';
  end if;

  update public.inventory_count_signatures
     set status = 'voided', voided_by = v_uid, void_reason = 'superseded'
   where count_id = p_count and role = p_role and signer_user_id = p_signer_user and status <> 'voided';

  insert into public.inventory_count_signatures
    (organization_id, count_id, role, signer_user_id, captured_by, signer_name, signature_path, status)
  values
    (v_count.organization_id, p_count, p_role, p_signer_user, v_uid,
     coalesce(nullif(btrim(coalesce(p_signer_name, '')), ''), public.inventory_user_name(p_signer_user)),
     p_path, 'signed')
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.inventory_add_signature(uuid, text, uuid, text, text) from public, anon;
grant execute on function public.inventory_add_signature(uuid, text, uuid, text, text) to authenticated;

-- «Unterschrift nicht möglich»: руководитель отмечает считающего, который не
-- может подписать (больничный, уволен, аккаунт удалён — тогда p_signer_user null,
-- а p_signer_name — имя из его отметок). Считающий должен быть среди отметивших.
create or replace function public.inventory_mark_signature_unable(
  p_count uuid, p_signer_user uuid, p_signer_name text, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.verified_uid();
  v_count public.inventory_counts;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_name text;
  v_id uuid;
begin
  select * into v_count from public.inventory_counts where id = p_count for share;
  if v_count.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform public.inventory_require(v_count.organization_id, 'direct');
  if v_count.status not in ('counting', 'review') then
    raise exception 'count_not_open' using errcode = 'P0001';
  end if;
  if v_reason is null then
    raise exception 'reason_missing' using errcode = 'P0001';
  end if;
  if p_signer_user is not null then
    select e.counter_name into v_name from public.inventory_count_entries e
     where e.count_id = p_count and e.counted_by = p_signer_user
     order by e.created_at desc limit 1;
  else
    select e.counter_name into v_name from public.inventory_count_entries e
     where e.count_id = p_count and e.counted_by is null
       and e.counter_name = btrim(coalesce(p_signer_name, ''))
     limit 1;
  end if;
  if v_name is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  update public.inventory_count_signatures s
     set status = 'voided', voided_by = v_uid, void_reason = 'superseded'
   where s.count_id = p_count and s.role = 'counter' and s.status <> 'voided'
     and ((p_signer_user is not null and s.signer_user_id = p_signer_user)
       or (p_signer_user is null and s.signer_user_id is null and s.signer_name = v_name));

  insert into public.inventory_count_signatures
    (organization_id, count_id, role, signer_user_id, captured_by, signer_name, status, unable_reason)
  values
    (v_count.organization_id, p_count, 'counter', p_signer_user, v_uid,
     coalesce(nullif(btrim(coalesce(p_signer_name, '')), ''), v_name), 'unable', v_reason)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.inventory_mark_signature_unable(uuid, uuid, text, text) from public, anon;
grant execute on function public.inventory_mark_signature_unable(uuid, uuid, text, text) to authenticated;

-- Отменить подпись (не того человека, ошибка) — с причиной, пока пересчёт открыт.
create or replace function public.inventory_void_signature(p_sig uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.verified_uid();
  v_sig public.inventory_count_signatures;
  v_count public.inventory_counts;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into v_sig from public.inventory_count_signatures where id = p_sig;
  if v_sig.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  select * into v_count from public.inventory_counts where id = v_sig.count_id for share;
  perform public.inventory_require(v_count.organization_id, 'direct');
  if v_count.status not in ('counting', 'review') then
    raise exception 'count_not_open' using errcode = 'P0001';
  end if;
  if v_reason is null then
    raise exception 'reason_missing' using errcode = 'P0001';
  end if;
  if v_sig.status = 'voided' then
    return;
  end if;
  update public.inventory_count_signatures
     set status = 'voided', voided_by = v_uid, void_reason = v_reason
   where id = p_sig;
end;
$$;

revoke all on function public.inventory_void_signature(uuid, text) from public, anon;
grant execute on function public.inventory_void_signature(uuid, text) to authenticated;

-- ═══ 6. Закрытие и аннулирование ════════════════════════════════════════════

-- Действующая отметка строки: последняя по (created_at, id) среди отметок самой
-- строки и строк обхода, привязанных к ней («та же вещь»). Строки — живые
-- (не сняты и сами не привязаны).
create or replace function public.inventory_count_effective(p_count uuid)
returns table (line_id uuid, counted_qty numeric, found_place_id uuid, found_place_name text)
language sql
stable
security definer
set search_path = public
as $$
  select l.id, eff.counted_qty, eff.found_place_id, eff.found_place_name
    from public.inventory_count_lines l
    left join lateral (
      select e.counted_qty, e.found_place_id, e.found_place_name
        from public.inventory_count_entries e
        join public.inventory_count_lines el on el.id = e.line_id
       where el.count_id = l.count_id
         and el.withdrawn_at is null
         and (el.id = l.id or el.same_as_line_id = l.id)
       order by e.created_at desc, e.id desc
       limit 1) eff on true
   where l.count_id = p_count
     and l.withdrawn_at is null
     and l.same_as_line_id is null;
$$;

revoke all on function public.inventory_count_effective(uuid) from public, anon, authenticated;

-- Итог строк (то же, что lineResult клиента):
--   • строка обхода — recorded (вещь заведена этим обходом) или found (вещь была);
--   • снимок «Пропала»: найдена — found, нет — still_missing (без причины и без минуса);
--   • штучная: 0 — missing (нужна причина), найдена в другом месте — moved, иначе ok;
--   • по количеству: = ok, меньше — missing, больше — surplus; причина по
--     умолчанию — consumption (минус) / found_unbooked (плюс).
create or replace function public.inventory_count_results(p_count uuid)
returns table (
  line_id uuid, item_id uuid, item_kind text, source text, counted_qty numeric, difference numeric,
  result text, difference_reason text, apply_move boolean, found_place_id uuid, found_place_name text)
language sql
stable
security definer
set search_path = public
as $$
  with base as (
    select l.id, l.count_id, l.item_id, l.item_kind, l.source, l.place_id, l.expected_qty, l.expected_status,
           l.difference_reason, l.apply_move, f.counted_qty, f.found_place_id, f.found_place_name
      from public.inventory_count_lines l
      join public.inventory_count_effective(p_count) f on f.line_id = l.id
  ), res as (
    select b.*,
      case
        when b.counted_qty is null then null
        when b.source = 'added' then
          case when b.item_id is null
                 or exists (select 1 from public.inventory_events ev
                             where ev.item_id = b.item_id and ev.kind = 'created' and ev.count_id = b.count_id)
               then 'recorded' else 'found' end
        when b.expected_status = 'missing' then
          case when b.counted_qty > 0 then 'found' else 'still_missing' end
        when b.item_kind = 'piece' then
          case when b.counted_qty = 0 then 'missing'
               when b.found_place_id is not null and b.found_place_id is distinct from b.place_id then 'moved'
               else 'ok' end
        else
          case when b.counted_qty = b.expected_qty then 'ok'
               when b.counted_qty < b.expected_qty then 'missing'
               else 'surplus' end
      end as res
    from base b
  )
  select r.id, r.item_id, r.item_kind, r.source, r.counted_qty,
         case when r.source = 'added' or r.res = 'still_missing' or r.counted_qty is null then null
              else r.counted_qty - r.expected_qty end,
         r.res,
         case when r.item_kind = 'stock' and r.res = 'missing' then coalesce(r.difference_reason, 'consumption')
              when r.item_kind = 'stock' and r.res = 'surplus' then coalesce(r.difference_reason, 'found_unbooked')
              else r.difference_reason end,
         r.apply_move, r.found_place_id, r.found_place_name
    from res r;
$$;

revoke all on function public.inventory_count_results(uuid) from public, anon, authenticated;

-- Сводка итогов закрытого пересчёта (ответ закрытия).
create or replace function public.inventory_count_summary(p_count uuid, p_already boolean)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'count_id', p_count,
    'already_closed', p_already,
    'lines', count(*) filter (where l.result is not null),
    'results', jsonb_build_object(
      'ok', count(*) filter (where l.result = 'ok'),
      'missing', count(*) filter (where l.result = 'missing'),
      'still_missing', count(*) filter (where l.result = 'still_missing'),
      'surplus', count(*) filter (where l.result = 'surplus'),
      'moved', count(*) filter (where l.result = 'moved'),
      'found', count(*) filter (where l.result = 'found'),
      'recorded', count(*) filter (where l.result = 'recorded')))
    from public.inventory_count_lines l
   where l.count_id = p_count;
$$;

revoke all on function public.inventory_count_summary(uuid, boolean) from public, anon, authenticated;

-- Закрытие. Заголовок — FOR UPDATE. Из счёта сначала переводит в проверку.
-- Проверки: snapshot_changed, lines_open, reason_missing, counter_signature_missing,
-- counter_signature_stale, leader_signature_missing. Затем итог в строки, реестр
-- (события датированы днём снимка), last_counted_*, и только потом — 'closed'.
-- Повтор закрытия возвращает ту же сводку с already_closed = true.
-- Ответ: {count_id, already_closed, lines, results: {ok, missing, still_missing,
-- surplus, moved, found, recorded}}. Печать (SHA-256) ставит сервер после.
create or replace function public.inventory_close_count(p_count uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev text := coalesce(current_setting('kepwise.inventory_rpc', true), '');
  v_uid uuid := public.verified_uid();
  v_count public.inventory_counts;
  r record;
  v_item public.inventory_items;
  v_leader text;
begin
  select * into v_count from public.inventory_counts where id = p_count for update;
  if v_count.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform public.inventory_require(v_count.organization_id, 'direct');
  if v_count.status = 'closed' then
    return public.inventory_count_summary(p_count, true);
  end if;
  if v_count.status not in ('counting', 'review') then
    raise exception 'count_not_open' using errcode = 'P0001';
  end if;

  -- Снимок совпадает с реестром (Inventursperre держит это; сверяем ещё раз).
  if exists (
    select 1
      from public.inventory_count_lines l
      left join public.inventory_items i on i.id = l.item_id
     where l.count_id = p_count and l.source = 'snapshot'
       and (i.id is null
            or i.organization_id <> v_count.organization_id
            or i.kind <> l.item_kind
            or i.unit <> l.unit
            or i.status is distinct from l.expected_status
            or (i.kind = 'stock' and i.quantity <> l.expected_qty))) then
    raise exception 'snapshot_changed' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.inventory_count_results(p_count) x where x.result is null) then
    raise exception 'lines_open' using errcode = 'P0001';
  end if;
  -- Строка обхода с действующей отметкой 0 (данные до запрета в record_entry):
  -- ни «заведено», ни «нашлась» — её снимают «Добавлено по ошибке».
  if exists (select 1 from public.inventory_count_results(p_count) x
              where x.source = 'added' and x.counted_qty = 0) then
    raise exception 'added_line_zero' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.inventory_count_results(p_count) x
              where x.item_kind = 'piece' and x.result = 'missing' and x.difference_reason is null) then
    raise exception 'reason_missing' using errcode = 'P0001';
  end if;

  -- Подписи. Считающий — ключ (uuid, а после удаления аккаунта — имя снимком).
  -- Подпись руководителя закрывает и его роль считающего.
  if exists (
    with counters as (
      select coalesce(e.counted_by::text, 'name:' || e.counter_name) as k
        from public.inventory_count_entries e where e.count_id = p_count group by 1
    )
    select 1 from counters c
     where not exists (
       select 1 from public.inventory_count_signatures s
        where s.count_id = p_count and s.status <> 'voided'
          and coalesce(s.signer_user_id::text, 'name:' || s.signer_name) = c.k
          and (s.role = 'counter' or (s.role = 'leader' and s.status = 'signed')))) then
    raise exception 'counter_signature_missing' using errcode = 'P0001';
  end if;
  if exists (
    with counters as (
      select coalesce(e.counted_by::text, 'name:' || e.counter_name) as k, max(e.created_at) as last_at
        from public.inventory_count_entries e where e.count_id = p_count group by 1
    )
    select 1 from counters c
     where not exists (
       select 1 from public.inventory_count_signatures s
        where s.count_id = p_count and s.status <> 'voided'
          and coalesce(s.signer_user_id::text, 'name:' || s.signer_name) = c.k
          and ((s.role = 'counter' and s.status = 'unable')
               or (s.status = 'signed' and s.signed_at >= c.last_at)))) then
    raise exception 'counter_signature_stale' using errcode = 'P0001';
  end if;
  select s.signer_name into v_leader
    from public.inventory_count_signatures s
   where s.count_id = p_count and s.role = 'leader' and s.status = 'signed'
   order by s.signed_at desc limit 1;
  if v_leader is null then
    raise exception 'leader_signature_missing' using errcode = 'P0001';
  end if;

  if v_count.status = 'counting' then
    update public.inventory_counts set status = 'review' where id = p_count;
  end if;

  perform set_config('kepwise.inventory_rpc', 'on', true);
  for r in select * from public.inventory_count_results(p_count) loop
    update public.inventory_count_lines
       set counted_qty = r.counted_qty, difference = r.difference, result = r.result,
           difference_reason = r.difference_reason
     where id = r.line_id;
    continue when r.item_id is null;

    select * into v_item from public.inventory_items where id = r.item_id for update;

    -- По количеству: остаток = по факту, событие counted с разницей «факт − было».
    -- И у строк обхода (recorded): отметку после «добавить» правят «Записать».
    if r.item_kind = 'stock' and r.result in ('missing', 'surplus', 'found', 'recorded')
       and r.counted_qty <> v_item.quantity then
      update public.inventory_items set quantity = r.counted_qty where id = r.item_id;
      insert into public.inventory_events
        (organization_id, item_id, kind, qty_delta, qty_after, count_id, reason, occurred_on, created_by)
      values
        (v_item.organization_id, r.item_id, 'counted', r.counted_qty - v_item.quantity, r.counted_qty,
         p_count, r.difference_reason, v_count.snapshot_on, v_uid);
    end if;

    if r.result = 'missing' and r.item_kind = 'piece' and v_item.status = 'active' then
      update public.inventory_items set status = 'missing' where id = r.item_id;
      insert into public.inventory_events
        (organization_id, item_id, kind, count_id, reason, occurred_on, created_by)
      values
        (v_item.organization_id, r.item_id, 'marked_missing', p_count, r.difference_reason, v_count.snapshot_on, v_uid);
    elsif r.result = 'found' and r.counted_qty > 0 and v_item.status = 'missing' then
      update public.inventory_items set status = 'active' where id = r.item_id;
      insert into public.inventory_events
        (organization_id, item_id, kind, count_id, reason, occurred_on, created_by)
      values
        (v_item.organization_id, r.item_id, 'found', p_count, r.difference_reason, v_count.snapshot_on, v_uid);
    end if;

    -- Найдена в другом месте и руководитель велел перенести.
    if r.item_kind = 'piece' and r.result in ('moved', 'found') and r.apply_move
       and r.found_place_id is not null and r.found_place_id <> v_item.place_id then
      update public.inventory_items set place_id = r.found_place_id where id = r.item_id;
      insert into public.inventory_events
        (organization_id, item_id, kind, from_place_id, from_place_name, to_place_id, to_place_name,
         count_id, occurred_on, created_by)
      values
        (v_item.organization_id, r.item_id, 'moved', v_item.place_id,
         (select p.name from public.inventory_places p where p.id = v_item.place_id),
         r.found_place_id, r.found_place_name, p_count, v_count.snapshot_on, v_uid);
    end if;

    update public.inventory_items set last_counted_at = now(), last_count_id = p_count where id = r.item_id;
  end loop;

  update public.inventory_counts
     set status = 'closed', closed_by = v_uid, leader_name = coalesce(leader_name, v_leader)
   where id = p_count;
  perform set_config('kepwise.inventory_rpc', v_prev, true);
  return public.inventory_count_summary(p_count, false);
end;
$$;

revoke all on function public.inventory_close_count(uuid) from public, anon;
grant execute on function public.inventory_close_count(uuid) to authenticated;

-- Аннулирование — только открытого, с причиной. Закрытый окончателен. Вещи,
-- заведённые обходом, остаются в реестре: они реальны. Повтор — без изменений.
create or replace function public.inventory_annul_count(p_count uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.verified_uid();
  v_count public.inventory_counts;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into v_count from public.inventory_counts where id = p_count for update;
  if v_count.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform public.inventory_require(v_count.organization_id, 'direct');
  if v_count.status = 'closed' then
    raise exception 'count_closed_final' using errcode = 'P0001';
  end if;
  if v_count.status = 'annulled' then
    return;
  end if;
  if v_reason is null then
    raise exception 'reason_missing' using errcode = 'P0001';
  end if;
  update public.inventory_counts
     set status = 'annulled', annul_reason = v_reason, annulled_by = v_uid
   where id = p_count;
end;
$$;

revoke all on function public.inventory_annul_count(uuid, text) from public, anon;
grant execute on function public.inventory_annul_count(uuid, text) to authenticated;

commit;
