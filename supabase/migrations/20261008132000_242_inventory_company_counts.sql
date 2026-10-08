-- 242. «Инвентарь» один на фирму: пересчёт (Inventur) — тоже один на фирму, с ролями
-- «считающий» и «руководитель».
--
-- Зачем (спек docs/superpowers/specs/2026-10-08-inventory-company-wide-design.md, решения
-- 5, 6, 7, 13; § 3.3 «Роли в пересчёте»; § 6). После 240/241 вещи и места лежат на
-- головной организации, а функции пересчёта 224 по-прежнему спрашивали право «в
-- организации пересчёта» (`inventory_require(org, 'direct')`): депо-сотрудник (не член
-- головы) не мог отметить вещь своей локации, а член головы — мог чужую. Старт брал в
-- снимок все вещи головы, т. е. всех локаций сразу.
--
-- Решения:
--   1. Пересчёт фирмы — на голове, `company_wide = true`, открытый — один на фирму (его
--      держит уникальный индекс 223 по organization_id: все новые пересчёты на голове).
--      Старт — под advisory lock 'inventory_counts:'||голова; p_org — любая организация
--      фирмы. Номер — max(count_no) по ВСЕМ организациям фирмы + 1: старые пересчёты
--      локаций (до 240) не перенумерованы (печать включает organization_id и count_no),
--      новый продолжает их счёт.
--   2. Рамка обязательна (`places_required`): места-локации разворачиваются в свои
--      комнаты не из архива, в place_ids хранится развёрнутый список (null у пересчёта
--      фирмы не бывает). Каждое место рамки правится начинающим (иначе no_right): начать
--      может только тот, кто станет руководителем этого пересчёта. Снимок — вещи этих
--      мест, подпись места — снимок `inventory_place_label` («Локация · Комната»).
--   3. Роли (definer-хелперы, выданы authenticated — их зовут политики и TS):
--      • `inventory_count_full_view(count)` — все (существующие) места рамки видны;
--        протокол PDF, подписи и хэш-журнал. Просмотра достаточно (223 § 7).
--      • `inventory_count_leader(count)` — голова в `inventory_edit_company_ids()`, человек
--        — прямой член хотя бы одной локации фирмы (сеанс поддержки не считается), все
--        места рамки правятся. Владелец и админ — члены всех локаций, поэтому
--        руководители любого пересчёта.
--      • `inventory_count_counter(count, place)` — то же, но одно место (место строки),
--        и оно в рамке. Место null (строк без места функции не пишут) — только руководителю.
--      Удалённое место рамки (пустая комната после закрытия) роли не держит: иначе
--      протокол закрытого пересчёта стал бы нечитаемым навсегда.
--      Старый пересчёт (company_wide = false, до 240) — правило 224 на своей организации
--      (член ∩ право «Инвентаря», для действий — правка и прямое членство): члены его
--      локации по-прежнему читают и переиздают протокол.
--   4. Функции пересчёта: проверка прав — служебная `inventory_count_require(count, place,
--      role)`: 'any' — фирма (not_found / no_right / support_session_forbidden), 'counter'
--      — место строки, 'leader' — все места. Считающий (отметка, «нет в списке —
--      добавить», «перенести сюда», «добавлено по ошибке», «та же вещь») — по месту строки
--      (у «той же вещи» — обеих строк); руководитель (остальное не найдено, статус,
--      причины, подписи, закрытие, аннулирование) — по всем местам. Старые пересчёты
--      закрыты или аннулированы (240), поэтому всё, что идёт после проверки «открыт»,
--      работает по правилам пересчёта фирмы; ветка старого — только в правах (те же
--      отказы, что в 224).
--   5. Места внутри пересчёта: место находки (record_entry), место новой вещи и место
--      «перенести сюда» — только из рамки (`place_not_in_count`); найденное место —
--      видимое считающему (no_right). Снимки мест в отметках и строках — полная подпись.
--   6. «Нет в списке — добавить» с номером вещи, лежащей ВНЕ рамки, отдаёт прежнюю форму
--      ответа `other_location: {item_id, location_label, can_move}` (ключи 224 — их читает
--      TS до Task 7), но смысл — «вещь числится в месте вне пересчёта»: location_label —
--      полная подпись её места, если человек это место видит, иначе null (подсказка без
--      подписи места); can_move — не списана, место вещи правится, не заперта.
--      `inventory_move_item_here` — обычное перемещение (событие moved со снимками мест и
--      локаций, как в 241) + строка обхода; прежний путь через удалённую в 241
--      `inventory_move_item_to_location` убран.
--   7. Комната, заведённая во время пересчёта в месте-локации из рамки, дописывается в
--      place_ids (триггер AFTER INSERT `inventory_places_append_to_count`) — так работает
--      первый пересчёт обходом: пришёл в комнату, завёл её, внёс вещи. Страж
--      `inventory_counts_guard` (тело 240) разрешает ровно это: пока пересчёт фирмы
--      открыт, новая рамка — надмножество старой, а каждое новое место — комната, чей
--      родитель уже в рамке. Остальная рамка неизменна, как была.
--   8. Подписант — действующий член ЛЮБОЙ локации фирмы (раньше — именно организации
--      пересчёта, `not_company_member`); подпись берёт руководитель на своём телефоне.
--      Путь картинки — `<голова>/inventur/<count>/…` (папка организации пересчёта).
--   9. Закрытие: в сверке снимка с реестром убрано «вещь в другой организации» (224:1810)
--      — у пересчёта фирмы все вещи на голове; остальные сверки (вид, единица, статус,
--      остаток) прежние. Перенос найденной вещи при закрытии пишет снимки мест полной
--      подписью и локации «откуда/куда», если локация меняется (как перемещение 241).
--  10. Политики: строки пересчёта фирмы — по видимости места строки, строка без места
--      (функции таких не пишут, решение R9) — только при full_view; отметки — если видна
--      их строка; подписи и хэш-журнал пересчёта фирмы — full_view. Старые пересчёты —
--      как в 223. Хэш-журнал старого пересчёта по-прежнему пишется на его локацию
--      (повторная выдача протокола, исключение 240 в `inventory_data_head_only`).
--  11. Хранилище `signatures`: ограничительная политика 223 заменена — для пересчёта фирмы
--      папка `<голова>/inventur/<count>/<файл>` (ровно три уровня), пересчёт открыт,
--      человек руководитель; для старого — правило 223. Разрешающая вставка для той же
--      проверки: общая 060 требует прямого членства в голове, а у депо-руководителя его
--      нет. Чтение папки пересчёта фирмы — разрешающая при full_view и ограничительная
--      «без full_view — нет»: общая 044 иначе открывала бы подписи всем членам головы,
--      в т. ч. тем, кто мест пересчёта не видит. Сервер читает подписи служебным ключом
--      (seal-server.ts) — его это не касается.
--  12. Замок фирмы 'inventory_counts:'||голова берут ещё «Изменить, где место»
--      (`inventory_relocate_place`, тело 241 + замок до проверок пересчёта: старт и
--      перенос места выстраиваются в очередь, ревью 241) и перемещение
--      (`inventory_move_item`, тело 241 + разделяемый замок ДО замка строки вещи:
--      перемещения друг другу не мешают, но вещь не въедет в место рамки между сканом и
--      вставкой снимка параллельного старта; порядок «замок фирмы → строка вещи» тот же,
--      что у старта, — без взаимной блокировки).
--  13. Inventursperre «внести» (решение 13, ревью 242): восстановление списанной
--      (`inventory_restore_item`, тело 241 + проверка и разделяемый замок фирмы) и ЛЮБАЯ
--      вставка вещи (триггер `inventory_items_count_lock` с тем же разделяемым замком
--      фирмы; клиентская, импорт, передача) в место рамки открытого пересчёта —
--      target_in_open_count с названием пересчёта.
--      Исключение одно: «нет в списке — добавить» этого же пересчёта (флаг
--      kepwise.inventory_count_id, его ставит только функция). Комната, возвращённая из
--      архива в месте-локации рамки, дописывается в рамку, как заведённая (второй
--      триггер того же назначения на UPDATE OF archived_at). «Нет в списке — добавить» с
--      номером вещи в рамке, чьё место человек не видит, — number_taken_here, без строки.
--
-- Новые коды: places_required (рамка пуста), place_not_in_count (место не из рамки).
--
-- Модуль доступа: 'inventory'. Новых таблиц и колонок нет.
--
-- Проверка после применения (облако) — запрос в конце файла.

begin;
set local lock_timeout = '5s';

-- ═══ 1. Роли в пересчёте ═════════════════════════════════════════════════════
-- Протокол виден целиком: все места рамки видны (просмотра достаточно).
create or replace function public.inventory_count_full_view(p_count uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select case
             when c.company_wide then
               c.place_ids is not null
               and c.organization_id in (select public.inventory_read_company_ids())
               and not exists (select 1 from public.inventory_places p
                                where p.id = any (c.place_ids)
                                  and not (p.id in (select public.inventory_visible_place_ids())))
             else
               c.organization_id in (select public.member_org_ids())
               and c.organization_id in (select public.module_org_ids('inventory'))
           end
      from public.inventory_counts c
     where c.id = p_count), false);
$$;

-- Руководитель: правка во всех местах рамки, прямой член локации фирмы.
create or replace function public.inventory_count_leader(p_count uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select case
             when c.company_wide then
               c.place_ids is not null
               and c.organization_id in (select public.inventory_edit_company_ids())
               and exists (select 1 from public.organizations o
                            where (o.id = c.organization_id or o.parent_id = c.organization_id)
                              and o.id in (select public.member_org_ids_direct()))
               and not exists (select 1 from public.inventory_places p
                                where p.id = any (c.place_ids)
                                  and not (p.id in (select public.inventory_editable_place_ids())))
             else
               c.organization_id in (select public.member_org_ids())
               and c.organization_id in (select public.module_org_ids('inventory'))
               and c.organization_id in (select public.edit_org_ids('inventory'))
               and c.organization_id in (select public.member_org_ids_direct())
           end
      from public.inventory_counts c
     where c.id = p_count), false);
$$;

-- Считающий места: место в рамке и правится, прямой член локации фирмы. Место null —
-- только руководителю (строк без места функции не пишут).
create or replace function public.inventory_count_counter(p_count uuid, p_place uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
           when p_place is null then public.inventory_count_leader(p_count)
           else coalesce((
             select case
                      when c.company_wide then
                        p_place = any (c.place_ids)
                        and c.organization_id in (select public.inventory_edit_company_ids())
                        and exists (select 1 from public.organizations o
                                     where (o.id = c.organization_id or o.parent_id = c.organization_id)
                                       and o.id in (select public.member_org_ids_direct()))
                        and p_place in (select public.inventory_editable_place_ids())
                      else
                        c.organization_id in (select public.member_org_ids())
                        and c.organization_id in (select public.module_org_ids('inventory'))
                        and c.organization_id in (select public.edit_org_ids('inventory'))
                        and c.organization_id in (select public.member_org_ids_direct())
                    end
               from public.inventory_counts c
              where c.id = p_count), false)
         end;
$$;

revoke all on function public.inventory_count_full_view(uuid) from public, anon, authenticated;
revoke all on function public.inventory_count_leader(uuid) from public, anon, authenticated;
revoke all on function public.inventory_count_counter(uuid, uuid) from public, anon, authenticated;
grant execute on function public.inventory_count_full_view(uuid) to authenticated;
grant execute on function public.inventory_count_leader(uuid) to authenticated;
grant execute on function public.inventory_count_counter(uuid, uuid) to authenticated;

-- Проверка прав функций пересчёта (служебная): 'any' — фирма, 'counter' — место строки,
-- 'leader' — все места. Старый пересчёт — правило 224 на своей организации.
create or replace function public.inventory_count_require(p_count uuid, p_place uuid, p_role text)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_wide boolean;
begin
  select c.organization_id, c.company_wide into v_org, v_wide
    from public.inventory_counts c where c.id = p_count;
  if v_org is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if not v_wide then
    perform public.inventory_require(v_org, 'direct');
    return;
  end if;
  if not (v_org in (select public.inventory_read_company_ids())) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if not (v_org in (select public.inventory_edit_company_ids())) then
    raise exception 'no_right' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.organizations o
                  where (o.id = v_org or o.parent_id = v_org)
                    and o.id in (select public.member_org_ids_direct())) then
    raise exception 'support_session_forbidden' using errcode = 'P0001';
  end if;
  if p_role = 'leader' and not public.inventory_count_leader(p_count) then
    raise exception 'no_right' using errcode = 'P0001';
  end if;
  if p_role = 'counter' and not public.inventory_count_counter(p_count, p_place) then
    raise exception 'no_right' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function public.inventory_count_require(uuid, uuid, text) from public, anon, authenticated;

-- ═══ 2. Рамка: дописать комнату, заведённую во время пересчёта ══════════════
-- Страж пересчёта: тело 240 + дописывание комнат в рамку открытого пересчёта фирмы.
create or replace function public.inventory_counts_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    -- Удаление фирмы целиком — единственный путь (флаг ставит только definer 164).
    if coalesce(current_setting('kepwise.org_delete', true), '') = 'on'
       or not exists (select 1 from public.organizations o where o.id = old.organization_id) then
      return old;
    end if;
    raise exception 'count_not_deletable' using errcode = 'P0001';
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'counting'
       or new.closed_at is not null or new.closed_by is not null
       or new.annulled_at is not null or new.annulled_by is not null
       or new.review_started_at is not null then
      raise exception 'count_status_invalid' using errcode = 'P0001';
    end if;
    return new;
  end if;

  -- Каскад (200 § 7): удаление аккаунта обнуляет авторов. Только «uuid → null»,
  -- остальная строка прежняя (updated_at тоже: страж идёт раньше set_updated_at).
  if pg_trigger_depth() > 1
     and (new.started_by is null or new.started_by is not distinct from old.started_by)
     and (new.closed_by is null or new.closed_by is not distinct from old.closed_by)
     and (new.annulled_by is null or new.annulled_by is not distinct from old.annulled_by)
     and (to_jsonb(new) - 'started_by' - 'closed_by' - 'annulled_by')
         = (to_jsonb(old) - 'started_by' - 'closed_by' - 'annulled_by') then
    return new;
  end if;

  -- Закрытый окончателен; аннулированный тоже.
  if old.status in ('closed', 'annulled') then
    raise exception 'count_closed_immutable' using errcode = 'P0001';
  end if;

  -- 242: рамку открытого пересчёта фирмы можно только дописать комнатами, чей родитель
  -- (место-локация) уже в рамке, — без смены статуса в той же правке.
  if new.place_ids is distinct from old.place_ids then
    if not (old.company_wide
            and new.status = old.status
            and old.place_ids is not null
            and new.place_ids is not null
            and new.place_ids @> old.place_ids
            and not exists (
              select 1
                from unnest(new.place_ids) x(id)
               where not (x.id = any (old.place_ids))
                 and not exists (select 1 from public.inventory_places p
                                  where p.id = x.id
                                    and p.kind = 'room'
                                    and p.parent_place_id = any (old.place_ids)))) then
      raise exception 'count_immutable' using errcode = 'P0001';
    end if;
  end if;

  -- Рамка пересчёта задана стартом и не меняется (240: и признак пересчёта фирмы;
  -- place_ids — по правилу выше).
  if (new.id, new.organization_id, new.count_no, new.blind_stock, new.instruction,
      new.snapshot_on, new.started_at, new.started_by, new.started_by_name, new.created_at, new.company_wide)
     is distinct from
     (old.id, old.organization_id, old.count_no, old.blind_stock, old.instruction,
      old.snapshot_on, old.started_at, old.started_by, old.started_by_name, old.created_at, old.company_wide) then
    raise exception 'count_immutable' using errcode = 'P0001';
  end if;

  if new.status is distinct from old.status then
    if not ((old.status, new.status) in (('counting', 'review'), ('review', 'counting'), ('review', 'closed'), ('counting', 'annulled'), ('review', 'annulled'))) then
      raise exception 'count_transition_invalid' using errcode = 'P0001';
    end if;
    if new.status = 'review' then
      new.review_started_at := now();
    elsif new.status = 'closed' then
      new.closed_at := now();
      new.annulled_at := null;
      new.annulled_by := null;
    elsif new.status = 'annulled' then
      if char_length(btrim(coalesce(new.annul_reason, ''))) = 0 then
        raise exception 'annul_reason_required' using errcode = 'P0001';
      end if;
      new.annulled_at := now();
      new.closed_at := null;
      new.closed_by := null;
    end if;
    return new;
  end if;

  -- Без смены статуса поля закрытия и аннулирования не трогают.
  if (new.closed_at, new.closed_by, new.annulled_at, new.annulled_by, new.annul_reason)
     is distinct from
     (old.closed_at, old.closed_by, old.annulled_at, old.annulled_by, old.annul_reason) then
    raise exception 'count_immutable' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.inventory_counts_guard() from public, anon, authenticated;

-- Комната в месте-локации из рамки открытого пересчёта фирмы дописывается в рамку:
-- заведённая (AFTER INSERT) и возвращённая из архива (AFTER UPDATE OF archived_at,
-- второй триггер ниже) — функция одна на оба триггера.
create or replace function public.inventory_places_append_to_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.inventory_counts c
     set place_ids = c.place_ids || new.id
   where c.organization_id = new.organization_id
     and c.company_wide
     and c.status in ('counting', 'review')
     and new.parent_place_id = any (c.place_ids)
     and not (new.id = any (c.place_ids));
  return null;
end;
$$;

revoke all on function public.inventory_places_append_to_count() from public, anon, authenticated;

drop trigger if exists inventory_places_append_to_count on public.inventory_places;
create trigger inventory_places_append_to_count
  after insert on public.inventory_places
  for each row when (new.kind = 'room' and new.archived_at is null)
  execute function public.inventory_places_append_to_count();

-- Комната, возвращённая из архива во время пересчёта, — то же, что заведённая: иначе
-- в место-локации из рамки появилась бы комната вне пересчёта (ревью 242).
drop trigger if exists inventory_places_append_to_count_unarchive on public.inventory_places;
create trigger inventory_places_append_to_count_unarchive
  after update of archived_at on public.inventory_places
  for each row when (new.kind = 'room' and old.archived_at is not null and new.archived_at is null)
  execute function public.inventory_places_append_to_count();

-- Inventursperre «внести» (решение 13) и для вставки вещи: в место рамки открытого
-- пересчёта вещь заводит только «нет в списке — добавить» этого пересчёта (флаг
-- kepwise.inventory_count_id ставит inventory_add_item_during_count). Иначе вещь легла
-- бы в считаемое место без строки снимка, и протокол её бы не увидел. Код — тот же, что
-- у перемещения в рамку (target_in_open_count, DETAIL — название пересчёта).
-- Разделяемый замок фирмы — как у перемещения и восстановления: вставки друг другу не
-- мешают, а старт пересчёта (исключительный замок) ждёт их, и вещь не ляжет в место
-- рамки между сканом снимка и вставкой его строк. organization_id здесь уже голова:
-- `inventory_data_head_only` срабатывает раньше (порядок имён триггеров).
create or replace function public.inventory_items_count_lock()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count uuid;
  v_title text;
begin
  perform pg_advisory_xact_lock_shared(hashtextextended('inventory_counts:' || new.organization_id::text, 0));
  select c.id, c.title into v_count, v_title
    from public.inventory_places p
    join public.inventory_counts c on c.organization_id = p.organization_id
   where p.id = new.place_id
     and c.status in ('counting', 'review')
     and (c.place_ids is null or p.id = any (c.place_ids))
   limit 1;
  if v_count is not null
     and v_count::text is distinct from nullif(current_setting('kepwise.inventory_count_id', true), '') then
    raise exception 'target_in_open_count' using errcode = 'P0001', detail = v_title;
  end if;
  return new;
end;
$$;

revoke all on function public.inventory_items_count_lock() from public, anon, authenticated;

drop trigger if exists inventory_items_count_lock on public.inventory_items;
create trigger inventory_items_count_lock
  before insert on public.inventory_items
  for each row execute function public.inventory_items_count_lock();

-- ═══ 3. Замок фирмы: «Изменить, где место» и перемещение ════════════════════
-- Тело 241 + замок 'inventory_counts:'||голова до проверок пересчёта.
create or replace function public.inventory_relocate_place(p_place uuid, p_kind text, p_location_org uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev text := coalesce(current_setting('kepwise.inventory_rpc', true), '');
  v_uid uuid := public.verified_uid();
  v_head uuid;
  v_place public.inventory_places;
  v_target public.inventory_places;
  v_parent uuid;
  v_to_loc uuid;
  v_title text;
  v_label_before text;
  v_label_after text;
  v_today date;
begin
  if p_kind is null or p_kind not in ('room', 'shared')
     or (p_kind = 'room' and p_location_org is null)
     or (p_kind = 'shared' and p_location_org is not null) then
    raise exception 'place_kind_invalid' using errcode = 'P0001';
  end if;
  v_head := public.inventory_require_place(p_place, 'edit');
  -- 242: тот же замок, что у старта пересчёта, — раньше замка строки места.
  perform pg_advisory_xact_lock(hashtextextended('inventory_counts:' || v_head::text, 0));
  select * into v_place from public.inventory_places where id = p_place for update;
  if v_place.kind = 'location' then
    raise exception 'place_is_location' using errcode = 'P0001';
  end if;

  if p_kind = 'room' then
    select * into v_target
      from public.inventory_places p
     where p.kind = 'location' and p.location_org_id = p_location_org;
    if v_target.id is null or v_target.organization_id <> v_head then
      raise exception 'place_other_company' using errcode = 'P0001';
    end if;
    if not (v_target.id in (select public.inventory_editable_place_ids())) then
      raise exception 'no_right' using errcode = 'P0001';
    end if;
    v_parent := v_target.id;
    v_to_loc := p_location_org;
  end if;

  -- Уже там — ничего не делаем (повтор нажатия).
  if v_place.kind = p_kind and v_place.parent_place_id is not distinct from v_parent then
    return;
  end if;

  -- Inventursperre: место, его вещи и место-локация цели.
  v_title := public.inventory_place_count_title(p_place);
  if v_title is null then
    select c.title into v_title
      from public.inventory_count_lines l
      join public.inventory_counts c on c.id = l.count_id
      join public.inventory_items i on i.id = l.item_id
     where i.place_id = p_place
       and c.status in ('counting', 'review')
       and l.withdrawn_at is null
     limit 1;
  end if;
  if v_title is null and v_parent is not null then
    v_title := public.inventory_place_count_title(v_parent);
  end if;
  if v_title is not null then
    raise exception 'place_in_count' using errcode = 'P0001', detail = v_title;
  end if;

  -- Имя в новом родителе (уникальный индекс держит гонку, здесь — причина словами).
  if v_place.archived_at is null
     and exists (select 1 from public.inventory_places p
                  where p.id <> p_place
                    and p.archived_at is null
                    and lower(btrim(p.name)) = lower(btrim(v_place.name))
                    and ((p_kind = 'room' and p.kind = 'room' and p.parent_place_id = v_parent)
                      or (p_kind = 'shared' and p.kind = 'shared' and p.organization_id = v_head))) then
    raise exception 'place_name_taken' using errcode = 'P0001';
  end if;

  v_label_before := public.inventory_place_label(p_place);
  v_today := public.inventory_today(v_head);

  perform set_config('kepwise.inventory_rpc', 'on', true);
  update public.inventory_places
     set kind = p_kind, parent_place_id = v_parent, location_org_id = v_to_loc
   where id = p_place;
  v_label_after := public.inventory_place_label(p_place);

  insert into public.inventory_events
    (organization_id, item_id, kind, from_place_id, from_place_name, to_place_id, to_place_name,
     from_org_id, from_org_name, to_org_id, to_org_name, occurred_on, created_by)
  select i.organization_id, i.id, 'moved', p_place, v_label_before, p_place, v_label_after,
         case when v_place.location_org_id is distinct from v_to_loc then v_place.location_org_id end,
         case when v_place.location_org_id is distinct from v_to_loc then public.inventory_org_label(v_place.location_org_id) end,
         case when v_place.location_org_id is distinct from v_to_loc then v_to_loc end,
         case when v_place.location_org_id is distinct from v_to_loc then public.inventory_org_label(v_to_loc) end,
         v_today, v_uid
    from public.inventory_items i
   where i.place_id = p_place
     and i.status <> 'disposed';
  perform set_config('kepwise.inventory_rpc', v_prev, true);
end;
$$;

revoke all on function public.inventory_relocate_place(uuid, text, uuid) from public, anon;
grant execute on function public.inventory_relocate_place(uuid, text, uuid) to authenticated;

-- Тело 241 + разделяемый замок фирмы ДО замка строки вещи (порядок старта).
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
  v_head uuid;
  v_item public.inventory_items;
  v_on date;
  v_place public.inventory_places;
  v_from_loc uuid;
  v_loc_changed boolean;
  v_detail text := nullif(btrim(coalesce(p_place_detail, '')), '');
  v_title text;
begin
  -- 242: перемещения друг другу не мешают, старт пересчёта фирмы ждёт их (и наоборот).
  select i.organization_id into v_head from public.inventory_items i where i.id = p_item;
  if v_head is not null then
    perform pg_advisory_xact_lock_shared(hashtextextended('inventory_counts:' || v_head::text, 0));
  end if;
  v_item := public.inventory_item_for_write(p_item);
  if v_item.status = 'disposed' then
    raise exception 'item_disposed' using errcode = 'P0001';
  end if;
  perform public.inventory_assert_unlocked(p_item);
  v_on := public.inventory_occurred_on(p_item, v_item.organization_id, p_occurred_on);
  select * into v_place from public.inventory_places where id = p_place;
  -- Место без правки (невидимое, чужой локации, несуществующее) — no_right: id места
  -- человеку известен, а «не найдено» звучало бы как «место удалили».
  if v_place.id is null or not (v_place.id in (select public.inventory_editable_place_ids())) then
    raise exception 'no_right' using errcode = 'P0001';
  end if;
  if v_place.organization_id <> v_item.organization_id then
    raise exception 'place_other_company' using errcode = 'P0001';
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
  select p.location_org_id into v_from_loc from public.inventory_places p where p.id = v_item.place_id;
  v_loc_changed := v_from_loc is distinct from v_place.location_org_id;

  perform set_config('kepwise.inventory_rpc', 'on', true);
  update public.inventory_items set place_id = v_place.id, place_detail = v_detail where id = p_item;
  insert into public.inventory_events
    (organization_id, item_id, kind, from_place_id, from_place_name, to_place_id, to_place_name,
     from_org_id, from_org_name, to_org_id, to_org_name, note, changes, occurred_on, created_by)
  values
    (v_item.organization_id, p_item, 'moved',
     v_item.place_id, public.inventory_place_label(v_item.place_id),
     v_place.id, public.inventory_place_label(v_place.id),
     case when v_loc_changed then v_from_loc end,
     case when v_loc_changed then public.inventory_org_label(v_from_loc) end,
     case when v_loc_changed then v_place.location_org_id end,
     case when v_loc_changed then public.inventory_org_label(v_place.location_org_id) end,
     nullif(btrim(coalesce(p_note, '')), ''),
     case when v_detail is distinct from v_item.place_detail
          then jsonb_build_object('place_detail', jsonb_build_object('from', v_item.place_detail, 'to', v_detail)) end,
     v_on, v_uid);
  perform set_config('kepwise.inventory_rpc', v_prev, true);
end;
$$;

revoke all on function public.inventory_move_item(uuid, uuid, text, text, date) from public, anon;
grant execute on function public.inventory_move_item(uuid, uuid, text, text, date) to authenticated;

-- Восстановление списанной: тело 241 + Inventursperre места назначения (решение 13:
-- списанная не возвращается в считаемое место — у неё нет строки снимка) и тот же
-- разделяемый замок фирмы, что у перемещения.
create or replace function public.inventory_restore_item(p_item uuid, p_reason text, p_place uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev text := coalesce(current_setting('kepwise.inventory_rpc', true), '');
  v_uid uuid := public.verified_uid();
  v_head uuid;
  v_item public.inventory_items;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_place public.inventory_places;
  v_from_loc uuid;
  v_loc_changed boolean;
  v_title text;
begin
  select i.organization_id into v_head from public.inventory_items i where i.id = p_item;
  if v_head is not null then
    perform pg_advisory_xact_lock_shared(hashtextextended('inventory_counts:' || v_head::text, 0));
  end if;
  v_item := public.inventory_item_for_write(p_item);
  if v_item.status <> 'disposed' then
    return;
  end if;
  -- 238: переданная оживает только возвратом из фирмы, где она сейчас. Код — тот же,
  -- что у стража company_transfer_lock, с названием фирмы: человеку важно, откуда
  -- её возвращать (место в архиве иначе ответило бы раньше чужой причиной).
  if v_item.disposal_reason = 'transferred' then
    raise exception '%', 'transferred_record_locked:'
      || coalesce(public.transfer_lock_target('inventory_item', p_item), '—') using errcode = 'P0001';
  end if;
  if v_reason is null then
    raise exception 'reason_missing' using errcode = 'P0001';
  end if;
  perform public.inventory_assert_unlocked(p_item);
  select * into v_place from public.inventory_places where id = coalesce(p_place, v_item.place_id);
  if v_place.id is null or not (v_place.id in (select public.inventory_editable_place_ids())) then
    raise exception 'no_right' using errcode = 'P0001';
  end if;
  if v_place.organization_id <> v_item.organization_id then
    raise exception 'place_other_company' using errcode = 'P0001';
  end if;
  if v_place.archived_at is not null then
    raise exception 'place_archived' using errcode = 'P0001';
  end if;
  -- 242: в место рамки открытого пересчёта — нет (и в своё прежнее место тоже).
  v_title := public.inventory_place_count_title(v_place.id);
  if v_title is not null then
    raise exception 'target_in_open_count' using errcode = 'P0001', detail = v_title;
  end if;
  select p.location_org_id into v_from_loc from public.inventory_places p where p.id = v_item.place_id;
  v_loc_changed := v_place.id <> v_item.place_id and v_from_loc is distinct from v_place.location_org_id;

  perform set_config('kepwise.inventory_rpc', 'on', true);
  update public.inventory_items
     set status = 'active', place_id = v_place.id, disposed_on = null, disposal_reason = null,
         disposal_note = null, disposal_proceeds_net = null
   where id = p_item;
  insert into public.inventory_events
    (organization_id, item_id, kind, from_place_id, from_place_name, to_place_id, to_place_name,
     from_org_id, from_org_name, to_org_id, to_org_name, reason, occurred_on, created_by)
  values
    (v_item.organization_id, p_item, 'restored',
     case when v_place.id <> v_item.place_id then v_item.place_id end,
     case when v_place.id <> v_item.place_id then public.inventory_place_label(v_item.place_id) end,
     v_place.id, public.inventory_place_label(v_place.id),
     case when v_loc_changed then v_from_loc end,
     case when v_loc_changed then public.inventory_org_label(v_from_loc) end,
     case when v_loc_changed then v_place.location_org_id end,
     case when v_loc_changed then public.inventory_org_label(v_place.location_org_id) end,
     v_reason, public.inventory_today(v_item.organization_id), v_uid);
  perform set_config('kepwise.inventory_rpc', v_prev, true);
end;
$$;

revoke all on function public.inventory_restore_item(uuid, text, uuid) from public, anon;
grant execute on function public.inventory_restore_item(uuid, text, uuid) to authenticated;

-- ═══ 4. Старт ════════════════════════════════════════════════════════════════
-- Снимок «что должно быть» одним запросом: не списанные вещи развёрнутой рамки, по
-- подписи места и номеру. Номер — max по всей фирме + 1 под замком фирмы.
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
  v_head uuid := public.inventory_company_of(p_org);
  v_places uuid[];
  v_no integer;
  v_today date;
  v_id uuid;
begin
  if v_head is null or not (v_head in (select public.inventory_read_company_ids())) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if not (v_head in (select public.inventory_edit_company_ids())) then
    raise exception 'no_right' using errcode = 'P0001';
  end if;
  -- Протокол — люди фирмы, не сеанс поддержки (как 'direct' в 224).
  if not exists (select 1 from public.organizations o
                  where (o.id = v_head or o.parent_id = v_head)
                    and o.id in (select public.member_org_ids_direct())) then
    raise exception 'support_session_forbidden' using errcode = 'P0001';
  end if;
  if coalesce(cardinality(p_place_ids), 0) = 0 then
    raise exception 'places_required' using errcode = 'P0001';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('inventory_counts:' || v_head::text, 0));
  if exists (select 1 from public.inventory_counts c
              where c.organization_id = v_head and c.status in ('counting', 'review')) then
    raise exception 'count_open' using errcode = 'P0001';
  end if;

  -- Выбранные места: есть и правятся; той же фирмы; не в архиве.
  if exists (select 1 from unnest(p_place_ids) x(id)
              where x.id is null or not (x.id in (select public.inventory_editable_place_ids()))) then
    raise exception 'no_right' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.inventory_places p
              where p.id = any (p_place_ids) and p.organization_id <> v_head) then
    raise exception 'place_other_company' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.inventory_places p
              where p.id = any (p_place_ids) and p.archived_at is not null) then
    raise exception 'place_archived' using errcode = 'P0001';
  end if;

  -- Место-локация включает свои комнаты (не из архива).
  select array_agg(distinct s.id order by s.id) into v_places
    from (select p.id from public.inventory_places p where p.id = any (p_place_ids)
          union
          select r.id from public.inventory_places r
           where r.kind = 'room' and r.archived_at is null and r.parent_place_id = any (p_place_ids)) s;
  -- Начинает будущий руководитель: правка во всей развёрнутой рамке.
  if exists (select 1 from unnest(v_places) x(id)
              where not (x.id in (select public.inventory_editable_place_ids()))) then
    raise exception 'no_right' using errcode = 'P0001';
  end if;

  v_today := public.inventory_today(v_head);
  -- Номер продолжает счёт фирмы, включая старые пересчёты локаций (до 240).
  select coalesce(max(c.count_no), 0) + 1 into v_no
    from public.inventory_counts c
   where c.organization_id in (select o.id from public.organizations o
                                where o.id = v_head or o.parent_id = v_head);

  -- Вещи рамки под разделяемый замок: приход/расход, начатый раньше, допишется
  -- до снимка; начатый позже увидит пересчёт и откажет (Inventursperre).
  perform 1 from public.inventory_items i
   where i.organization_id = v_head and i.status <> 'disposed'
     and i.place_id = any (v_places)
   for share;

  insert into public.inventory_counts
    (organization_id, count_no, title, method, reference_date, place_ids, blind_stock, instruction,
     snapshot_on, started_by, started_by_name, company_wide)
  values
    (v_head, v_no,
     coalesce(nullif(btrim(coalesce(p_title, '')), ''), 'Inventur ' || v_no),
     coalesce(p_method, 'stichtag'),
     coalesce(p_reference_date, v_today),
     v_places, coalesce(p_blind, true), coalesce(p_instruction, ''),
     v_today, v_uid, public.inventory_user_name(v_uid), true)
  returning id into v_id;

  insert into public.inventory_count_lines
    (organization_id, count_id, line_no, item_id, source, item_kind, inventory_number, item_name,
     serial_number, unit, place_id, place_name, place_detail, expected_qty, expected_status)
  select v_head, v_id,
         row_number() over (order by lower(s.label), lower(s.inventory_number), s.id),
         s.id, 'snapshot', s.kind, s.inventory_number, s.name, s.serial_number, s.unit,
         s.place_id, s.label, s.place_detail, s.quantity, s.status
    from (select i.id, i.kind, i.inventory_number, i.name, i.serial_number, i.unit, i.place_id,
                 i.place_detail, i.quantity, i.status, public.inventory_place_label(i.place_id) as label
            from public.inventory_items i
           where i.organization_id = v_head and i.status <> 'disposed'
             and i.place_id = any (v_places)) s;

  return v_id;
end;
$$;

revoke all on function public.inventory_start_count(uuid, text, text, date, uuid[], boolean, text) from public, anon;
grant execute on function public.inventory_start_count(uuid, text, text, date, uuid[], boolean, text) to authenticated;

-- ═══ 5. Счёт: считающий — по месту строки ═══════════════════════════════════
-- Отметка. Заголовок — FOR SHARE (закрытие ждёт отметки и наоборот). В counting пишут
-- считающие; в review — тоже, но с причиной поправки (p_note). Повтор — duplicate.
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
  perform public.inventory_count_require(p_count, null, 'any');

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
  perform public.inventory_count_require(p_count, v_line.place_id, 'counter');
  if p_qty = 'NaN' then
    raise exception 'quantity_invalid' using errcode = 'P0001';
  end if;
  if p_qty is null or p_qty < 0 then
    raise exception 'quantity_negative' using errcode = 'P0001';
  end if;
  if v_line.item_kind = 'piece' and p_qty not in (0, 1) then
    raise exception 'piece_quantity' using errcode = 'P0001';
  end if;
  -- Строку обхода завели, потому что вещь здесь: «нет» (0) у неё не бывает (224, I1).
  if v_line.source = 'added' and v_line.same_as_line_id is null and p_qty = 0 then
    raise exception 'added_line_zero' using errcode = 'P0001';
  end if;
  if v_count.status = 'review' and v_note is null then
    raise exception 'reason_missing' using errcode = 'P0001';
  end if;
  -- Где нашли: место из рамки, видимое считающему.
  if p_found_place is not null then
    select * into v_place from public.inventory_places where id = p_found_place;
    if v_place.id is null or not (v_place.id = any (v_count.place_ids)) then
      raise exception 'place_not_in_count' using errcode = 'P0001';
    end if;
    if not (v_place.id in (select public.inventory_visible_place_ids())) then
      raise exception 'no_right' using errcode = 'P0001';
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
     v_place.id, case when v_place.id is not null then public.inventory_place_label(v_place.id) end,
     p_condition, v_note,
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

-- «Нет в списке — добавить» в место рамки (считающий этого места). Номер ищется по
-- всей фирме:
--   • вещь в месте ВНЕ рамки → {other_location: {item_id, location_label, can_move}},
--     ничего не создаётся; location_label — полная подпись места вещи, если человек
--     его видит, иначе null; can_move — не списана, место вещи правится, не заперта
--     (тогда клиент зовёт inventory_move_item_here);
--   • вещь в рамке со строкой снимка или в месте, которого человек не видит, →
--     'number_taken_here' (её ищут поиском; невидимую — не раскрываем);
--   • вещь в рамке без строки (заведена после старта) → строка обхода, итог found;
--   • иначе вещь создаётся с id клиента (событие created со ссылкой на пересчёт),
--     строка обхода + отметка «на месте»; итог закрытия — recorded.
-- Повтор с тем же p_item_id (или для существующей вещи) — duplicate = true.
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
  v_label text;
begin
  select * into v_count from public.inventory_counts where id = p_count for share;
  if v_count.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform public.inventory_count_require(p_count, null, 'any');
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
  -- Место — из рамки, и человек его считающий.
  select * into v_place from public.inventory_places where id = p_place;
  if v_place.id is null or not (v_place.id = any (v_count.place_ids)) then
    raise exception 'place_not_in_count' using errcode = 'P0001';
  end if;
  perform public.inventory_count_require(p_count, v_place.id, 'counter');
  if v_place.archived_at is not null then
    raise exception 'place_archived' using errcode = 'P0001';
  end if;

  v_company := public.inventory_company_of(v_count.organization_id);
  v_label := public.inventory_place_label(v_place.id);

  if v_number is not null then
    select * into v_item from public.inventory_items i
     where i.company_id = v_company and lower(i.inventory_number) = lower(v_number);
    if v_item.id is not null then
      if not (v_item.place_id = any (v_count.place_ids)) then
        return jsonb_build_object('other_location', jsonb_build_object(
          'item_id', v_item.id,
          -- Место названо, только если человек его видит (спек § 6).
          'location_label', case when v_item.place_id in (select public.inventory_visible_place_ids())
                                 then public.inventory_place_label(v_item.place_id) end,
          'can_move', v_item.status <> 'disposed'
                      and v_item.place_id in (select public.inventory_editable_place_ids())
                      and public.inventory_item_lock_title(v_item.id) is null));
      end if;
      -- Вещь в рамке, но в месте, которого человек не видит: номер занят, и всё — ни
      -- строки с её названием и номером, ни признаков её места (ревью 242).
      if not (v_item.place_id in (select public.inventory_visible_place_ids())) then
        raise exception 'number_taken_here' using errcode = 'P0001';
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
    -- Новая вещь: триггер журнала возьмёт ссылку на пересчёт из настройки.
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
     v_place.id, v_label, v_item.place_detail)
  returning id into v_line_id;

  insert into public.inventory_count_entries
    (organization_id, count_id, line_id, counted_qty, found_place_id, found_place_name, counted_by, counter_name)
  values
    (v_count.organization_id, p_count, v_line_id,
     case when v_item.kind = 'piece' then 1 else v_qty end,
     v_place.id, v_label, v_uid, public.inventory_user_name(v_uid));

  return jsonb_build_object('item_id', v_item.id, 'line_id', v_line_id, 'duplicate', false);
end;
$$;

revoke all on function public.inventory_add_item_during_count(uuid, uuid, text, text, text, numeric, text, uuid) from public, anon;
grant execute on function public.inventory_add_item_during_count(uuid, uuid, text, text, text, numeric, text, uuid) to authenticated;

-- «Перенести сюда»: вещь из места вне рамки — обычным перемещением в место p_place
-- рамки (событие moved со снимками мест и локаций) и строкой обхода (итог found) в
-- одной транзакции. Нужна правка обоих мест; вещь уже в рамке (повтор после сбоя) —
-- перемещение пропускается, строка добавляется; повтор целиком — duplicate = true.
create or replace function public.inventory_move_item_here(
  p_count uuid, p_item uuid, p_place uuid, p_qty numeric, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev text := coalesce(current_setting('kepwise.inventory_rpc', true), '');
  v_uid uuid := public.verified_uid();
  v_count public.inventory_counts;
  v_item public.inventory_items;
  v_place public.inventory_places;
  v_from_loc uuid;
  v_loc_changed boolean;
begin
  select * into v_count from public.inventory_counts where id = p_count for share;
  if v_count.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform public.inventory_count_require(p_count, null, 'any');
  if v_count.status not in ('counting', 'review') then
    raise exception 'count_not_open' using errcode = 'P0001';
  end if;
  select * into v_place from public.inventory_places where id = p_place;
  if v_place.id is null or not (v_place.id = any (v_count.place_ids)) then
    raise exception 'place_not_in_count' using errcode = 'P0001';
  end if;
  perform public.inventory_count_require(p_count, v_place.id, 'counter');
  if v_place.archived_at is not null then
    raise exception 'place_archived' using errcode = 'P0001';
  end if;

  select * into v_item from public.inventory_items where id = p_item;
  if v_item.id is null or v_item.organization_id <> v_count.organization_id then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if not (v_item.place_id = any (v_count.place_ids)) then
    -- Место вещи должно правиться (иначе клиент показал только подсказку).
    if not (v_item.place_id in (select public.inventory_editable_place_ids())) then
      raise exception 'no_right' using errcode = 'P0001';
    end if;
    select * into v_item from public.inventory_items where id = p_item for update;
    if v_item.status = 'disposed' then
      raise exception 'item_disposed' using errcode = 'P0001';
    end if;
    perform public.inventory_assert_unlocked(p_item);
    select p.location_org_id into v_from_loc from public.inventory_places p where p.id = v_item.place_id;
    v_loc_changed := v_from_loc is distinct from v_place.location_org_id;

    perform set_config('kepwise.inventory_rpc', 'on', true);
    update public.inventory_items set place_id = v_place.id where id = p_item;
    insert into public.inventory_events
      (organization_id, item_id, kind, from_place_id, from_place_name, to_place_id, to_place_name,
       from_org_id, from_org_name, to_org_id, to_org_name, note, occurred_on, created_by)
    values
      (v_item.organization_id, p_item, 'moved',
       v_item.place_id, public.inventory_place_label(v_item.place_id),
       v_place.id, public.inventory_place_label(v_place.id),
       case when v_loc_changed then v_from_loc end,
       case when v_loc_changed then public.inventory_org_label(v_from_loc) end,
       case when v_loc_changed then v_place.location_org_id end,
       case when v_loc_changed then public.inventory_org_label(v_place.location_org_id) end,
       nullif(btrim(coalesce(p_note, '')), ''), public.inventory_today(v_item.organization_id), v_uid);
    perform set_config('kepwise.inventory_rpc', v_prev, true);
  end if;
  return public.inventory_add_item_during_count(
    p_count, null, v_item.kind, v_item.name, v_item.inventory_number,
    case when v_item.kind = 'piece' then null else p_qty end, v_item.unit, p_place);
end;
$$;

revoke all on function public.inventory_move_item_here(uuid, uuid, uuid, numeric, text) from public, anon;
grant execute on function public.inventory_move_item_here(uuid, uuid, uuid, numeric, text) to authenticated;

-- «Добавлено по ошибке»: считающий места строки снимает строку обхода с причиной.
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
  perform public.inventory_count_require(v_line.count_id, null, 'any');
  if v_count.status not in ('counting', 'review') then
    raise exception 'count_not_open' using errcode = 'P0001';
  end if;
  perform public.inventory_count_require(v_line.count_id, v_line.place_id, 'counter');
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

-- «Это та же вещь»: считающий мест ОБЕИХ строк привязывает строку обхода к строке снимка.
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
  perform public.inventory_count_require(v_added.count_id, null, 'any');
  if v_count.status not in ('counting', 'review') then
    raise exception 'count_not_open' using errcode = 'P0001';
  end if;
  select * into v_snap from public.inventory_count_lines
   where id = p_snapshot_line and count_id = v_added.count_id;
  if v_snap.id is null or v_snap.withdrawn_at is not null or v_added.withdrawn_at is not null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform public.inventory_count_require(v_added.count_id, v_added.place_id, 'counter');
  perform public.inventory_count_require(v_added.count_id, v_snap.place_id, 'counter');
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

-- ═══ 6. Проверка: руководитель ═══════════════════════════════════════════════
-- «Отметить остальное как не найденное» (в проверке): тело 224, право — руководитель.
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
  perform public.inventory_count_require(p_count, null, 'leader');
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

-- Проверка ↔ счёт: 'review' — к проверке, 'counting' — пересчитать заново.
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
  perform public.inventory_count_require(p_count, null, 'leader');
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

-- Решение руководителя по строке: причина разницы, заметка, «перенести в найденное».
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
  perform public.inventory_count_require(v_line.count_id, null, 'leader');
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

-- ═══ 7. Подписи: берёт руководитель ══════════════════════════════════════════
-- Подписант — действующий член любой локации фирмы (у старого пересчёта — его
-- организации). Картинка — signatures/<организация пересчёта>/inventur/<count>/…
-- Живая подпись той же роли и того же человека заменяется ('superseded').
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
  perform public.inventory_count_require(p_count, null, 'leader');
  if v_count.status not in ('counting', 'review') then
    raise exception 'count_not_open' using errcode = 'P0001';
  end if;
  if p_role is null or p_role not in ('counter', 'leader') then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if p_signer_user is null or not exists (
       select 1
         from public.organization_members m
         join public.organizations o on o.id = m.organization_id
        where m.user_id = p_signer_user and m.is_active
          and (m.organization_id = v_count.organization_id
               or (v_count.company_wide and o.parent_id = v_count.organization_id))) then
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

-- «Unterschrift nicht möglich»: тело 224, право — руководитель.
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
  perform public.inventory_count_require(p_count, null, 'leader');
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

-- Отменить подпись — с причиной, пока пересчёт открыт; право — руководитель.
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
  perform public.inventory_count_require(v_sig.count_id, null, 'leader');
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

-- ═══ 8. Закрытие и аннулирование: руководитель ═══════════════════════════════
-- Тело 224: сверка снимка без «вещь в другой организации» у пересчёта фирмы (все вещи
-- на голове); перенос найденной — снимки полной подписью и локации «откуда/куда».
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
  v_from_loc uuid;
  v_to_loc uuid;
begin
  select * into v_count from public.inventory_counts where id = p_count for update;
  if v_count.id is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  perform public.inventory_count_require(p_count, null, 'leader');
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
            or (not v_count.company_wide and i.organization_id <> v_count.organization_id)
            or i.kind <> l.item_kind
            or i.unit <> l.unit
            or i.status is distinct from l.expected_status
            or (i.kind = 'stock' and i.quantity <> l.expected_qty))) then
    raise exception 'snapshot_changed' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.inventory_count_results(p_count) x where x.result is null) then
    raise exception 'lines_open' using errcode = 'P0001';
  end if;
  -- Строка обхода с действующей отметкой 0 (данные до запрета в record_entry).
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
      select p.location_org_id into v_from_loc from public.inventory_places p where p.id = v_item.place_id;
      select p.location_org_id into v_to_loc from public.inventory_places p where p.id = r.found_place_id;
      update public.inventory_items set place_id = r.found_place_id where id = r.item_id;
      insert into public.inventory_events
        (organization_id, item_id, kind, from_place_id, from_place_name, to_place_id, to_place_name,
         from_org_id, from_org_name, to_org_id, to_org_name, count_id, occurred_on, created_by)
      values
        (v_item.organization_id, r.item_id, 'moved', v_item.place_id,
         public.inventory_place_label(v_item.place_id),
         r.found_place_id, r.found_place_name,
         case when v_from_loc is distinct from v_to_loc then v_from_loc end,
         case when v_from_loc is distinct from v_to_loc then public.inventory_org_label(v_from_loc) end,
         case when v_from_loc is distinct from v_to_loc then v_to_loc end,
         case when v_from_loc is distinct from v_to_loc then public.inventory_org_label(v_to_loc) end,
         p_count, v_count.snapshot_on, v_uid);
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

-- Аннулирование — только открытого, с причиной; право — руководитель.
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
  perform public.inventory_count_require(p_count, null, 'leader');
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

-- ═══ 9. Политики таблиц пересчёта (R1) ═══════════════════════════════════════
-- Строки пересчёта фирмы — по видимости места строки; строка без места (функции таких
-- не пишут, R9) — только тому, кто видит протокол целиком. Старого — как в 223.
drop policy if exists "inventory can read count lines" on public.inventory_count_lines;
create policy "inventory can read count lines"
  on public.inventory_count_lines for select to authenticated
  using ((count_id in (select c.id from public.inventory_counts c where c.company_wide)
          and (place_id in (select public.inventory_visible_place_ids())
               or (place_id is null
                   and count_id in (select c.id from public.inventory_counts c
                                     where c.company_wide and public.inventory_count_full_view(c.id)))))
      or (count_id in (select c.id from public.inventory_counts c where not c.company_wide)
          and organization_id in (select public.member_org_ids())
          and organization_id in (select public.module_org_ids('inventory'))));

-- Отметки пересчёта фирмы — если видна их строка (то же правило); старого — как в 223.
drop policy if exists "inventory can read count entries" on public.inventory_count_entries;
create policy "inventory can read count entries"
  on public.inventory_count_entries for select to authenticated
  using ((count_id in (select c.id from public.inventory_counts c where c.company_wide)
          and line_id in (select l.id from public.inventory_count_lines l
                           where l.place_id in (select public.inventory_visible_place_ids())
                              or (l.place_id is null
                                  and l.count_id in (select c.id from public.inventory_counts c
                                                      where c.company_wide and public.inventory_count_full_view(c.id)))))
      or (count_id in (select c.id from public.inventory_counts c where not c.company_wide)
          and organization_id in (select public.member_org_ids())
          and organization_id in (select public.module_org_ids('inventory'))));

-- Подписи и хэш-журнал пересчёта фирмы — кто видит протокол целиком; старого — как в 223.
drop policy if exists "inventory can read count signatures" on public.inventory_count_signatures;
create policy "inventory can read count signatures"
  on public.inventory_count_signatures for select to authenticated
  using (count_id in (select c.id from public.inventory_counts c
                       where c.company_wide and public.inventory_count_full_view(c.id))
      or (count_id in (select c.id from public.inventory_counts c where not c.company_wide)
          and organization_id in (select public.member_org_ids())
          and organization_id in (select public.module_org_ids('inventory'))));

drop policy if exists "inventory can read count report hashes" on public.inventory_count_report_hashes;
create policy "inventory can read count report hashes"
  on public.inventory_count_report_hashes for select to authenticated
  using (count_id in (select c.id from public.inventory_counts c
                       where c.company_wide and public.inventory_count_full_view(c.id))
      or (count_id in (select c.id from public.inventory_counts c where not c.company_wide)
          and organization_id in (select public.member_org_ids())
          and organization_id in (select public.module_org_ids('inventory'))));

-- ═══ 10. Хранилище подписей ═════════════════════════════════════════════════
-- Можно ли класть картинку подписи по этому пути: папка пересчёта своей организации,
-- пересчёт открыт; у пересчёта фирмы — ровно <голова>/inventur/<count>/<файл> и
-- руководитель; у старого — правило 223 (правка «Инвентаря» и прямое членство).
-- Definer: `name` в подзапросе политики иначе спутался бы с колонкой таблицы.
create or replace function public.inventory_count_signature_writable(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((storage.foldername(p_name))[2] = 'inventur', false)
     and exists (
       select 1
         from public.inventory_counts c
        where c.id = public.try_cast_uuid((storage.foldername(p_name))[3])
          and c.organization_id = public.try_cast_uuid((storage.foldername(p_name))[1])
          and c.status in ('counting', 'review')
          and case
                when c.company_wide then
                  cardinality(storage.foldername(p_name)) = 3
                  and public.inventory_count_leader(c.id)
                else
                  c.organization_id in (select public.edit_org_ids('inventory'))
                  and c.organization_id in (select public.member_org_ids_direct())
              end);
$$;

-- Папка пересчёта фирмы: null — путь не её (старый пересчёт, другая папка: решают
-- прежние политики); true/false — видит ли человек протокол целиком.
create or replace function public.inventory_count_signature_view(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.inventory_count_full_view(c.id)
    from public.inventory_counts c
   where coalesce((storage.foldername(p_name))[2] = 'inventur', false)
     and c.id = public.try_cast_uuid((storage.foldername(p_name))[3])
     and c.organization_id = public.try_cast_uuid((storage.foldername(p_name))[1])
     and c.company_wide;
$$;

revoke all on function public.inventory_count_signature_writable(text) from public, anon, authenticated;
revoke all on function public.inventory_count_signature_view(text) from public, anon, authenticated;
grant execute on function public.inventory_count_signature_writable(text) to authenticated;
grant execute on function public.inventory_count_signature_view(text) to authenticated;

-- Ограничительная 223 (вставка): папка inventur — только по правилу выше.
drop policy if exists "signatures inventur uploads need open count" on storage.objects;
create policy "signatures inventur uploads need open count" on storage.objects
  as restrictive
  for insert to authenticated
  with check (
    bucket_id <> 'signatures'
    or (storage.foldername(name))[2] is distinct from 'inventur'
    or public.inventory_count_signature_writable(name)
  );

-- Разрешающая вставка: руководитель без членства в голове (060 его не пустит).
drop policy if exists "inventory leaders upload count signatures" on storage.objects;
create policy "inventory leaders upload count signatures" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'signatures' and public.inventory_count_signature_writable(name));

-- Чтение папки пересчёта фирмы — только при full_view: разрешающая (депо-руководитель
-- не член головы, 044 его не пустит) и ограничительная (044 пустила бы всех членов головы).
drop policy if exists "inventory reads company count signatures" on storage.objects;
create policy "inventory reads company count signatures" on storage.objects
  for select to authenticated
  using (bucket_id = 'signatures' and coalesce(public.inventory_count_signature_view(name), false));

drop policy if exists "signatures inventur reads need full view" on storage.objects;
create policy "signatures inventur reads need full view" on storage.objects
  as restrictive
  for select to authenticated
  using (
    bucket_id <> 'signatures'
    or (storage.foldername(name))[2] is distinct from 'inventur'
    or coalesce(public.inventory_count_signature_view(name), true)
  );

commit;

-- Проверка (после применения):
-- select
--   (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--     where n.nspname = 'public' and p.proname in (
--       'inventory_count_full_view', 'inventory_count_leader', 'inventory_count_counter',
--       'inventory_count_require', 'inventory_places_append_to_count',
--       'inventory_count_signature_writable', 'inventory_count_signature_view',
--       'inventory_items_count_lock')) as fns,                                                      -- 8
--   has_function_privilege('authenticated', 'public.inventory_count_leader(uuid)', 'EXECUTE') as leader, -- true
--   has_function_privilege('anon', 'public.inventory_count_leader(uuid)', 'EXECUTE') as leader_anon,     -- false
--   has_function_privilege('authenticated', 'public.inventory_count_require(uuid,uuid,text)', 'EXECUTE') as req, -- false
--   (select prosrc like '%public.inventory_user_name(v_uid), true)%'
--      from pg_proc where oid = 'public.inventory_start_count(uuid,text,text,date,uuid[],boolean,text)'::regprocedure) as start_wide, -- true
--   (select prosrc like '%places_required%' from pg_proc
--     where oid = 'public.inventory_start_count(uuid,text,text,date,uuid[],boolean,text)'::regprocedure) as start_places, -- true
--   (select prosrc like '%inventory_counts:%' from pg_proc
--     where oid = 'public.inventory_relocate_place(uuid,text,uuid)'::regprocedure) as relocate_lock,       -- true
--   (select count(*) from pg_trigger where tgname in ('inventory_places_append_to_count',
--     'inventory_places_append_to_count_unarchive', 'inventory_items_count_lock')) as count_trgs,          -- 3
--   (select prosrc like '%target_in_open_count%' from pg_proc
--     where oid = 'public.inventory_restore_item(uuid,text,uuid)'::regprocedure) as restore_lock,         -- true
--   (select count(*) from pg_policy where polrelid = 'storage.objects'::regclass
--     and polname in ('signatures inventur uploads need open count', 'inventory leaders upload count signatures',
--                     'inventory reads company count signatures', 'signatures inventur reads need full view')) as sig_policies, -- 4
--   (select pg_get_expr(polqual, polrelid) like '%inventory_count_full_view%' from pg_policy
--     where polrelid = 'public.inventory_count_signatures'::regclass
--       and polname = 'inventory can read count signatures') as sig_read;                                    -- true
