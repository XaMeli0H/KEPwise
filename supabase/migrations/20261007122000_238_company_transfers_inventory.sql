-- 238. Связанные фирмы: передача вещи «Инвентаря» в связанную фирму — превью и
-- сама передача, «как мяч»; старая наклейка ведёт к живой записи; пометку
-- origin = 'transfer' ставят только функции передачи.
--
-- Зачем: связка (236) открывает передачу машин (237) и вещей. Переезд вещи между
-- локациями (inventory_move_item_to_location, 224) переписывает organization_id
-- вместе с журналом — между юрлицами так нельзя: журнал вещи — учёт фирмы А
-- (HGB 10 лет). Передача создаёт НОВУЮ запись у получателя, у отправителя вещь
-- списывается с причиной `transferred`, строка журнала передач — в
-- `company_transfers` (237, kind = 'inventory_item'; таблицу эта миграция не
-- трогает). Спек: docs/superpowers/specs/2026-10-07-linked-companies-design.md,
-- § «Передача: общее», § «Вещь инвентаря», § «Возврат («как мяч»)»,
-- § «Права и RLS».
--
-- Решения (владелец 07.10, бриф задачи 3, конвенции 237):
--   • ШТУЧНАЯ: у получателя новая вещь в выбранном месте; у отправителя —
--     status = 'disposed', disposal_reason = 'transferred' (новое значение
--     проверки 223), событие `transferred_out`. У получателя — `created`
--     (пишет триггер 223 при вставке) и `transferred_in`: вещь с ним не удаляется
--     «как заведённая по ошибке» (иначе объект исчез бы из обеих фирм).
--   • QR-код глобально уникален и неизменен (235): у новой вещи код новый —
--     его ставит триггер вставки; `label_applied_at` не переносится (наклейку
--     печатать заново). Старая наклейка — см. «Разрешение кода» ниже.
--   • НОМЕР — по правилам Б: свой номер (`number_source = 'own'`, он на самой
--     вещи) едет как есть, занят у Б (в том числе списанной) — отказ
--     `inventory_number_taken:<номер>`; номер из счётчика А (`generated`) — артефакт
--     счётчика А, у Б вещь получает номер из счётчика Б (`INV-…`). Превью считает
--     его тем же циклом, что inventory_next_number (223), без сдвига счётчика.
--     Номер у Б другой — `legacy_label` новой вещи = номер А (он напечатан на
--     вещи, по нему её ищут); тот же — прежний `legacy_label` А (ревью 238).
--     Свой номер, вставленный у Б параллельно (превью его не видело), — тот же
--     отказ `inventory_number_taken:<номер>`, а не безымянный 23505.
--   • ЗАМКИ (ревью 238): права проверяются до замков; источник и позиция Б
--     запираются одним запросом по порядку id — встречные передачи количества не
--     ловят друг друга в 40P01.
--   • ПО КОЛИЧЕСТВУ: у А — расход событием `transferred_out` (qty_delta = −p_qty),
--     у Б — приход `transferred_in` в выбранную позицию (`p_target_item`: та же
--     единица, локация p_target, не списана) или в новую позицию (вставка с
--     количеством 0 и приход событием — сумма событий не задваивается). Позиция
--     А с нулём остаётся живой. Возврата у количества нет: обратно — обычная
--     передача.
--   • ВОЗВРАТ («как мяч», штучная): списанная с `transferred` вещь фирмы-
--     получателя с тем же object_key оживает со своим id, номером и QR-кодом
--     (старая наклейка снова ведёт куда надо) в прежнем месте; место в архиве —
--     тогда выбранное `p_place` её локации. Описание (название, производитель,
--     модель, серийный номер, состояние, гарантия, заметка) обновляется от
--     вещи-источника и пишется в `changes` события `transferred_in`; номер,
--     старая наклейка (`legacy_label`), QR и учёт покупки (поставщик, номер
--     счёта, дата покупки, цена, чек) остаются её собственными (ревью 238). Файлы:
--     копируется только слот, пустой у оживающей карточки (свой файл не
--     затираем, как документы машины при возврате в 237).
--   • ОТКАЗЫ превью `blockers` (форма `<code>[:value]`, как в 237): link_inactive,
--     forbidden, item_missing (штучная помечена пропавшей — её нечего отдавать),
--     qty_invalid (штучная: p_qty не null и не 1; количество: null, NaN, ≤ 0,
--     больше остатка, больше двух знаков), place_required (место не выбрано, а
--     нужно), place_other_org (место не локации получателя), place_archived,
--     target_item_invalid (позиция Б не той единицы/локации/вида, списана, или у
--     штучной), count_open (открытая Inventur: вещь в снимке, место вещи в рамке,
--     или место/позиция получателя в рамке), inventory_number_taken:<номер>.
--     Передача поднимает ПЕРВЫЙ. Коды place_required и target_item_invalid —
--     сверх брифа: без них отказ назывался бы чужим кодом.
--   • ДАННЫЕ ПОЛУЧАТЕЛЯ (возврат, номер у Б, место, файлы, позиция Б, Inventur у Б,
--     занятость номера) превью считает и отдаёт только при активной связке и
--     праве в обеих организациях — как 237. Иначе — отказы и сведения об источнике.
--   • ПРАВО: правка «Инвентаря» ЧЛЕНСТВОМ в обеих (`transfer_can_edit`, 237): сеанс
--     поддержки передавать не может. Подписка — гардом в действии (задача 6).
--   • ФАЙЛЫ (фото и чек) копирует приложение ДО вызова под
--     `<локация получателя>/inventory/<id вещи у получателя>/<имя>` (так их
--     проверяет src/lib/inventory/paths.ts: одно имя без вложенных папок). Превью
--     отдаёт `files_to_copy: [{slot: 'photo'|'receipt', storage_path}]`, передача
--     принимает `p_copied: [{slot, storage_path}]` — набор слотов ровно как в
--     превью, путь под этой папкой, без `..` и `//`, без повторов; иначе
--     `invalid_argument`. id новой вещи выбирает приложение (`p_new_item`), чтобы
--     папка совпала с карточкой; при возврате и приходе в позицию — id не нужен.
--   • МЕЖФИРМЕННЫХ ССЫЛОК НЕТ (§ «Три моста»): в событиях `transferred_*`
--     from_org_id/to_org_id и место другой фирмы — null, только снимок названия
--     фирмы (`from_org_name` / `to_org_name`). Колонки вещи перечислены ЯВНО:
--     новая колонка inventory_items по умолчанию не уезжает.
--   • Состояние вещей пишется под флагом `kepwise.inventory_rpc` (как 224):
--     флаг ставится и возвращается в прежнее значение до выхода.
--   • ЧЕЛОВЕК «переданной» НЕ СПИСЫВАЕТ И НЕ ОЖИВЛЯЕТ: inventory_dispose_item с
--     причиной `transferred` — `forbidden`, inventory_restore_item у переданной —
--     `transferred_record_locked:<фирма, где вещь сейчас>` (иначе вещь оказалась бы
--     живой в двух фирмах; ошибка исправляется возвратом). Тела — из 224 (последняя
--     редакция), плюс эта проверка. Все прочие пути (прямая запись, служебный ключ,
--     удаление) держит страж «как мяч» `company_transfer_lock` — ниже, решение Z;
--   • КЛЮЧ ЦЕПОЧКИ (`object_key`) — только у штучной: у количества каждая передача
--     получает свой ключ (финальное ревью 08.10) — «как мяч» у количества нет, и
--     общий ключ склеил бы приходы в разные позиции Б в одну «Прошлую историю».
--   • РАЗРЕШЕНИЕ КОДА (224/235): у переданной вещи ответ идёт по журналу передач
--     (`source_id` = вещь, последняя передача, по цепочке) к живой записи. Есть
--     членство и право «Инвентаря» в её локации — ответ
--     `{switch: true, can_open: true, organization_id, location_label, item_id,
--     company_name}` (item_id — живой записи); иначе тому, кто видит вещь-
--     источник, — `{transferred: true, company_name}`; прочим — как раньше
--     (no_right / null). inventory_resolve_code больше не подменяет item_id
--     живой записи id отсканированной вещи.
--
-- Решение контролёра N (07.10), хвосты 237:
--   • (a) `origin = 'transfer'` в vehicle_inspections и vehicle_damage_inspections
--     ставят только функции передачи (security definer — current_user там
--     владелец). Список разрешённых, а не запрещённых: пускается только роль-
--     владелец функций передачи; любая другая (authenticated, anon, service_role…)
--     получает `transfer_origin_forbidden` при вставке с пометкой и при любой
--     смене пометки. Страж — отдельный триггер (не definer: смотрит
--     current_user); стражи 191/211/237 не пересоздаются. Без него человек с
--     правом обходов вставил бы «снимок», который не блокирует передачу и не
--     считается обходом.
--   • (b, редакция ревью 238) витрина ассистента `ai.inspections` (последняя
--     редакция — 216) получает колонку `origin` последней; строки НЕ
--     фильтруются: у только что переданной машины перенесённая строка — единственный
--     источник срока огнетушителя для ассистента. Владелец и права прежние
--     (create or replace сохраняет; select ai_reader выдан заново, как в 216).
--
-- Сознательно оставлено:
--   • `ai.damages` показывает отметки снимка повреждений у получателя: это
--     действующие повреждения машины у Б, а не осмотр;
--   • событие `created` у новой вещи получателя пишет триггер 223 — подавить его
--     нечем, и оно честное: у Б карточка заведена в этот день;
--   • `audit_log` в обеих организациях пишет действие приложения (задача 6), как
--     у машины в 237.
--
-- `update … set organization_id` в этой миграции нет нигде (сторож 194 не
-- затронут, договорённость с «Локациями» п. 4.2); inventory_move_item_to_location
-- не переопределяется. Проверки перечислений пересозданы по 223 — последней
-- миграции, где они определены, — плюс новые значения.
--
-- Коды отказов (raise exception '<code>'): not_found, invalid_argument,
-- same_company, link_inactive, forbidden, item_missing, qty_invalid,
-- place_required, place_other_org, place_archived, target_item_invalid,
-- count_open, inventory_number_taken:<номер>, transfer_origin_forbidden,
-- transferred_record_locked:<фирма> (страж «как мяч» и inventory_restore_item).
--
-- Проверка после применения (облако):
--   select
--    pg_get_constraintdef((select oid from pg_constraint
--      where conname = 'inventory_items_disposal_reason_check')) like '%transferred%' as reason_ok,   -- true
--    pg_get_constraintdef((select oid from pg_constraint
--      where conname = 'inventory_events_kind_check')) like '%transferred_out%' as kind_ok,           -- true
--    has_function_privilege('authenticated',
--      'public.transfer_inventory_item_to_company(uuid,uuid,uuid,numeric,uuid,jsonb,uuid)', 'EXECUTE') as fn_open, -- true
--    has_function_privilege('anon',
--      'public.inventory_transfer_preview(uuid,uuid,uuid,numeric,uuid)', 'EXECUTE') as anon_preview, -- false
--    (select count(*) from pg_trigger where tgname = 'transfer_origin_guard') as origin_guards,      -- 2
--    exists (select 1 from information_schema.columns where table_schema = 'ai'
--      and table_name = 'inspections' and column_name = 'origin') as ai_origin_col,                 -- true
--    (select prosrc like '%company_transfers%' from pg_proc
--      where oid = 'public.inventory_resolve_item(uuid)'::regprocedure) as resolve_follows,         -- true
--    (select prosrc like '%p_reason = ''transferred''%' from pg_proc
--      where oid = 'public.inventory_dispose_item(uuid,text,date,text,numeric)'::regprocedure) as dispose_refuses, -- true
--    (select prosrc like '%disposal_reason = ''transferred''%' from pg_proc
--      where oid = 'public.inventory_restore_item(uuid,text,uuid)'::regprocedure) as restore_refuses, -- true
--    (select prosrc like '%? ''item_id''%' from pg_proc
--      where oid = 'public.inventory_resolve_code(text)'::regprocedure) as code_keeps_item,        -- true
--    (select count(*) from pg_trigger where tgname = 'company_transfer_lock'
--      and tgrelid in ('public.vehicles'::regclass, 'public.inventory_items'::regclass)) as ball_locks, -- 2
--    has_function_privilege('authenticated',
--      'public.transfer_lock_target(text,uuid)', 'EXECUTE') as lock_fn_open,                      -- false
--    (select prosrc like '%kepwise.company_transfer%' from pg_proc
--      where oid = 'public.transfer_vehicle_to_company(uuid,uuid,jsonb,uuid)'::regprocedure) as veh_flag, -- true
--    (select prosrc like '%transferred_record_locked%' from pg_proc
--      where oid = 'public.inventory_restore_item(uuid,text,uuid)'::regprocedure) as restore_locked;  -- true

begin;
set local lock_timeout = '5s';

-- ═══ Перечисления (перечни — из 223, последней редакции) ═════════════════════

alter table public.inventory_items drop constraint if exists inventory_items_disposal_reason_check;
alter table public.inventory_items add constraint inventory_items_disposal_reason_check
  check (disposal_reason is null or disposal_reason in ('sold', 'scrapped', 'defect', 'lost', 'stolen', 'donated', 'other', 'transferred'));

alter table public.inventory_events drop constraint if exists inventory_events_kind_check;
alter table public.inventory_events add constraint inventory_events_kind_check
  check (kind in ('created', 'edited', 'moved', 'relocated', 'booked_in', 'booked_out', 'corrected',
                  'counted', 'marked_missing', 'found', 'disposed', 'restored', 'transferred_out', 'transferred_in'));

-- ═══ Списание и восстановление: «переданную» — только функцией передачи ═══════
-- Тело — из 224 (последняя редакция), плюс отказ на причину `transferred`.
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
  -- 238: «передана в связанную фирму» ставит только передача (журнал передач).
  if p_reason = 'transferred' then
    raise exception 'forbidden' using errcode = '42501';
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

-- Тело — из 224 (последняя редакция), плюс отказ у переданной: вещь жива у
-- получателя, вернуть её можно только передачей обратно (возврат «как мяч»).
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
  -- 238: переданная оживает только возвратом из фирмы, где она сейчас. Код — тот же,
  -- что у стража company_transfer_lock ниже, с названием фирмы: человеку важно, откуда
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

-- ═══ Превью передачи вещи ════════════════════════════════════════════════════
--
-- Ответ:
-- { kind: 'piece'|'stock',
--   goes: { name, inventory_number, category, manufacturer, model, serial_number,
--           condition, unit, quantity, purchased_on, unit_cost_net, warranty_until,
--           has_photo, has_receipt },
--   stays: { events },
--   changes: { inventory_number_before, inventory_number_after, new_qr, place_after,
--              quantity_after_source, quantity_after_target },
--   blockers: ["<code>[:value]", …], is_return, target_org, target_item_id,
--   target_place_id, files_to_copy: [{slot, storage_path}] }
-- Без активной связки или без права в обеих организациях (в blockers есть
-- link_inactive/forbidden) данные получателя не считаются: is_return, target_org,
-- target_item_id, target_place_id, inventory_number_after, new_qr, place_after,
-- quantity_after_target — null, files_to_copy — [].
-- quantity_after_source / quantity_after_target — только у количества и только при
-- допустимом p_qty (иначе null, в blockers — qty_invalid); при count_open — тоже null
-- (слепой счёт: остаток вещи в открытой Inventur не раскрываем).
-- Исключением отвечает только то, что не про эту вещь и эту фирму: not_found
-- (вещи нет, она списана или вызывающий её не видит; организации нет),
-- same_company (это переезд по локациям), invalid_argument.
create or replace function public.inventory_transfer_preview(
  p_item uuid, p_target uuid, p_place uuid, p_qty numeric, p_target_item uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := public.verified_uid();
  v public.inventory_items%rowtype;
  v_tgt_company uuid;
  v_key uuid;
  v_ret public.inventory_items%rowtype;
  v_ti public.inventory_items%rowtype;
  v_is_return boolean := false;
  v_landing uuid;
  v_blockers text[] := '{}';
  v_linked boolean;
  v_allowed boolean;
  v_open boolean;
  v_ti_ok boolean := false;
  v_qty_ok boolean := false;
  v_count_open boolean := false;
  v_place_id uuid;
  v_place_name text;
  v_place_org uuid;
  v_place_archived timestamptz;
  v_number_after text;
  v_seq integer;
  v_guard integer := 0;
  v_files jsonb := '[]'::jsonb;
begin
  if p_item is null or p_target is null then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  select * into v from public.inventory_items where id = p_item;
  if not found or v.status = 'disposed' or v_me is null
     or not public.current_user_has_module(v.organization_id, 'inventory') then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  select coalesce(o.parent_id, o.id) into v_tgt_company
    from public.organizations o where o.id = p_target;
  if v_tgt_company is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_tgt_company = v.company_id then
    raise exception 'same_company' using errcode = '22023';
  end if;

  v_linked := v_tgt_company in (select public.linked_company_ids(v.organization_id));
  if not v_linked then
    v_blockers := v_blockers || 'link_inactive'::text;
  end if;

  -- Возврат (только штучная): списанная как переданная вещь фирмы-получателя
  -- с тем же ключом объекта. Ищем только в связанной фирме.
  v_key := public.transfer_object_key('inventory_item', p_item);
  if v.kind = 'piece' and v_linked and v_key is not null then
    select r.* into v_ret
      from public.inventory_items r
     where r.company_id = v_tgt_company
       and r.kind = 'piece'
       and r.status = 'disposed' and r.disposal_reason = 'transferred'
       and r.id in (select t.source_id from public.company_transfers t
                     where t.kind = 'inventory_item' and t.object_key = v_key
                    union
                    select t.target_id from public.company_transfers t
                     where t.kind = 'inventory_item' and t.object_key = v_key)
     order by r.disposed_on desc, r.updated_at desc
     limit 1;
    v_is_return := found;
  end if;
  v_landing := case when v_is_return then v_ret.organization_id else p_target end;

  v_allowed := public.transfer_can_edit(v.organization_id, 'inventory')
               and public.transfer_can_edit(v_landing, 'inventory');
  if not v_allowed then
    v_blockers := v_blockers || 'forbidden'::text;
  end if;
  -- Данные фирмы-получателя — только при активной связке и праве в обеих.
  v_open := v_linked and v_allowed;

  -- Источник: пропавшую не отдают; открытая Inventur держит вещь и её место.
  if v.status = 'missing' then
    v_blockers := v_blockers || 'item_missing'::text;
  end if;
  if public.inventory_item_lock_title(p_item) is not null
     or public.inventory_place_count_title(v.place_id) is not null then
    v_count_open := true;
  end if;

  if v.kind = 'piece' then
    if p_qty is not null and p_qty is distinct from 1::numeric then
      v_blockers := v_blockers || 'qty_invalid'::text;
    end if;
  elsif p_qty is null or p_qty = 'NaN'::numeric or p_qty <= 0 or p_qty > v.quantity
        or p_qty <> round(p_qty, 2) then
    v_blockers := v_blockers || 'qty_invalid'::text;
  else
    v_qty_ok := true;
  end if;

  if v_open then
    if p_target_item is not null then
      -- Приход в позицию Б: то же количество, та же единица, локация получателя.
      select * into v_ti from public.inventory_items where id = p_target_item;
      if not found or v.kind <> 'stock' or v_ti.kind <> 'stock' or v_ti.organization_id <> p_target
         or v_ti.status = 'disposed' or v_ti.unit <> v.unit
         or (p_place is not null and p_place <> v_ti.place_id) then
        v_blockers := v_blockers || 'target_item_invalid'::text;
      else
        v_ti_ok := true;
        v_place_id := v_ti.place_id;
        v_number_after := v_ti.inventory_number;
        if public.inventory_item_lock_title(v_ti.id) is not null then
          v_count_open := true;
        end if;
      end if;
    else
      -- Возврат — в прежнее место, если оно не в архиве.
      if v_is_return then
        select p.id into v_place_id
          from public.inventory_places p
         where p.id = v_ret.place_id and p.archived_at is null;
      end if;
      if v_place_id is null then
        if p_place is null then
          v_blockers := v_blockers || 'place_required'::text;
        else
          select p.organization_id, p.archived_at into v_place_org, v_place_archived
            from public.inventory_places p where p.id = p_place;
          if v_place_org is null or v_place_org <> v_landing then
            v_blockers := v_blockers || 'place_other_org'::text;
          elsif v_place_archived is not null then
            v_blockers := v_blockers || 'place_archived'::text;
          else
            v_place_id := p_place;
          end if;
        end if;
      end if;

      -- Номер: при возврате — свой; свой номер вещи — как есть; из счётчика А —
      -- из счётчика Б (тот же цикл, что inventory_next_number, без сдвига).
      if v_is_return then
        v_number_after := v_ret.inventory_number;
      elsif v.number_source = 'own' then
        v_number_after := v.inventory_number;
        if exists (select 1 from public.inventory_items i
                    where i.company_id = v_tgt_company
                      and lower(i.inventory_number) = lower(v.inventory_number)) then
          v_blockers := v_blockers || ('inventory_number_taken:' || v.inventory_number);
        end if;
      else
        select inventory_seq into v_seq from public.organizations where id = v_tgt_company;
        loop
          v_seq := coalesce(v_seq, 0) + 1;
          v_number_after := 'INV-' || lpad(v_seq::text, 5, '0');
          exit when not exists (select 1 from public.inventory_items i
                                 where i.company_id = v_tgt_company
                                   and lower(i.inventory_number) = lower(v_number_after));
          v_guard := v_guard + 1;
          exit when v_guard > 100000;
        end loop;
      end if;

      -- Файлы: новой вещи — что есть; при возврате — только пустой слот.
      select coalesce(jsonb_agg(jsonb_build_object('slot', f.slot, 'storage_path', f.path) order by f.slot),
                      '[]'::jsonb)
        into v_files
        from (values ('photo', v.photo_path, case when v_is_return then v_ret.photo_path end),
                     ('receipt', v.receipt_path, case when v_is_return then v_ret.receipt_path end))
             as f(slot, path, existing)
       where f.path is not null and f.existing is null;
    end if;

    if v_place_id is not null then
      select p.name into v_place_name from public.inventory_places p where p.id = v_place_id;
      if public.inventory_place_count_title(v_place_id) is not null then
        v_count_open := true;
      end if;
    end if;
  end if;

  if v_count_open then
    v_blockers := v_blockers || 'count_open'::text;
  end if;
  -- Номер — последним: остальные отказы важнее для того, кто передаёт.
  select coalesce(array_agg(b order by b like 'inventory_number_taken:%', ord), '{}')
    into v_blockers
    from unnest(v_blockers) with ordinality as x(b, ord);

  return jsonb_build_object(
    'kind', v.kind,
    'goes', jsonb_build_object(
      'name', v.name,
      'inventory_number', v.inventory_number,
      'category', v.category,
      'manufacturer', v.manufacturer,
      'model', v.model,
      'serial_number', v.serial_number,
      'condition', v.condition,
      'unit', v.unit,
      'quantity', case when v.kind = 'piece' then 1::numeric else p_qty end,
      'purchased_on', v.purchased_on,
      'unit_cost_net', v.unit_cost_net,
      'warranty_until', v.warranty_until,
      'has_photo', v.photo_path is not null,
      'has_receipt', v.receipt_path is not null),
    'stays', jsonb_build_object(
      'events', (select count(*) from public.inventory_events e where e.item_id = p_item)),
    'changes', jsonb_build_object(
      'inventory_number_before', v.inventory_number,
      'inventory_number_after', case when v_open then v_number_after end,
      'new_qr', case when v_open then not v_is_return and p_target_item is null end,
      'place_after', case when v_open then v_place_name end,
      -- Слепой счёт: пока вещь в открытой Inventur (count_open), остатков не показываем —
      -- иначе «у вас останется N» выдаёт то, что на странице вещи скрыто.
      'quantity_after_source', case when v.kind = 'stock' and v_qty_ok and not v_count_open then v.quantity - p_qty end,
      'quantity_after_target', case when v_open and v.kind = 'stock' and v_qty_ok and not v_count_open
                                    then case when v_ti_ok then v_ti.quantity else 0 end + p_qty end),
    'blockers', to_jsonb(v_blockers),
    'is_return', case when v_open then v_is_return end,
    'target_org', case when v_open then v_landing end,
    'target_item_id', case when v_open and v_is_return then v_ret.id
                           when v_open and v_ti_ok then v_ti.id end,
    'target_place_id', case when v_open then v_place_id end,
    'files_to_copy', v_files
  );
end;
$$;
revoke all on function public.inventory_transfer_preview(uuid, uuid, uuid, numeric, uuid) from public, anon;
grant execute on function public.inventory_transfer_preview(uuid, uuid, uuid, numeric, uuid) to authenticated;

-- ═══ Передача вещи ═══════════════════════════════════════════════════════════
--
-- p_copied — [{slot, storage_path}] по `files_to_copy` превью, копии уже лежат
-- под `<target_org>/inventory/<target_id>/`. p_new_item — id новой вещи (папка
-- копий); при возврате и приходе в позицию Б не нужен (если задан — обязан
-- совпасть с target_item_id).
-- Ответ: { transfer_id, target_id, target_org, is_return, inventory_number,
--          qr_code, manifest }.
create or replace function public.transfer_inventory_item_to_company(
  p_item uuid, p_target uuid, p_place uuid, p_qty numeric,
  p_target_item uuid default null, p_copied jsonb default '[]'::jsonb, p_new_item uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev text := coalesce(current_setting('kepwise.inventory_rpc', true), '');
  v_me uuid := public.verified_uid();
  v public.inventory_items%rowtype;
  v_before public.inventory_items%rowtype;
  v_preview jsonb;
  v_code text;
  v_is_return boolean;
  v_into boolean;
  v_landing uuid;
  v_dest uuid;
  v_place_id uuid;
  v_place_name text;
  v_tgt_company uuid;
  v_src_name text;
  v_tgt_name text;
  v_link uuid;
  v_key uuid;
  v_returns uuid;
  v_files jsonb := coalesce(p_copied, '[]'::jsonb);
  v_prefix text;
  v_photo text;
  v_receipt text;
  v_qty numeric;
  v_after numeric;
  v_changes jsonb;
  v_number text;
  v_qr text;
  v_transfer uuid;
  v_manifest jsonb;
  v_src_org uuid;
  v_ti_org uuid;
  v_constraint text;
  v_prev_flag text := coalesce(current_setting('kepwise.company_transfer', true), '');
begin
  if v_me is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- Права — ДО замков (ревью 238): без права вызывающий не держит чужие строки.
  -- Замок берётся на источник и на позицию Б — только там, где у вызывающего
  -- правка, — ОДНИМ запросом по порядку id: встречные передачи количества
  -- (А→позиция Б и Б→позиция А) иначе ловят друг друга в 40P01. Без права строки
  -- не запираются, и превью ниже отвечает тем же отказом, что без замка.
  -- Вторая вкладка ждёт и видит списанную (not_found) или новый остаток (qty_invalid).
  select i.organization_id into v_src_org from public.inventory_items i where i.id = p_item;
  if v_src_org is not null
     and public.current_user_has_module(v_src_org, 'inventory')
     and public.transfer_can_edit(v_src_org, 'inventory') then
    select i.organization_id into v_ti_org from public.inventory_items i where i.id = p_target_item;
    perform 1
      from public.inventory_items i
     where i.id = p_item
        or (i.id = p_target_item and v_ti_org is not null
            and public.transfer_can_edit(v_ti_org, 'inventory'))
     order by i.id
       for update;
  end if;

  v_preview := public.inventory_transfer_preview(p_item, p_target, p_place, p_qty, p_target_item);
  if jsonb_array_length(v_preview -> 'blockers') > 0 then
    v_code := v_preview -> 'blockers' ->> 0;
    raise exception '%', v_code
      using errcode = case split_part(v_code, ':', 1)
                        when 'forbidden' then '42501'
                        when 'inventory_number_taken' then '23505'
                        else 'P0001' end;
  end if;

  select * into v from public.inventory_items where id = p_item;
  v_is_return := (v_preview ->> 'is_return')::boolean;
  v_into := p_target_item is not null;
  v_landing := (v_preview ->> 'target_org')::uuid;
  v_place_id := (v_preview ->> 'target_place_id')::uuid;
  v_qty := case when v.kind = 'piece' then 1 else p_qty end;

  -- Куда кладём: прежняя карточка, позиция Б или новая вещь с id из вызова.
  if v_is_return or v_into then
    v_dest := (v_preview ->> 'target_item_id')::uuid;
    if p_new_item is not null and p_new_item <> v_dest then
      raise exception 'invalid_argument' using errcode = '22023';
    end if;
    perform 1 from public.inventory_items where id = v_dest for update;
  else
    v_dest := coalesce(p_new_item, gen_random_uuid());
    if exists (select 1 from public.inventory_items where id = v_dest) then
      raise exception 'invalid_argument' using errcode = '22023';
    end if;
  end if;

  -- Копии файлов: ровно слоты превью, каждая — одним именем в папке получателя.
  if jsonb_typeof(v_files) <> 'array' then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;
  v_prefix := v_landing::text || '/inventory/' || v_dest::text || '/';
  if (select coalesce(array_agg(x ->> 'slot' order by x ->> 'slot'), '{}') from jsonb_array_elements(v_files) x)
     is distinct from
     (select coalesce(array_agg(f ->> 'slot' order by f ->> 'slot'), '{}')
        from jsonb_array_elements(v_preview -> 'files_to_copy') f)
     or exists (
       select 1 from jsonb_array_elements(v_files) x
        where jsonb_typeof(x) <> 'object'
           or coalesce(x ->> 'storage_path', '') not like v_prefix || '_%'
           or position('/' in substr(x ->> 'storage_path', char_length(v_prefix) + 1)) > 0
           or position('..' in x ->> 'storage_path') > 0
           or position('//' in x ->> 'storage_path') > 0)
     or (select count(distinct x ->> 'storage_path') <> count(*) from jsonb_array_elements(v_files) x) then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;
  select x ->> 'storage_path' into v_photo from jsonb_array_elements(v_files) x where x ->> 'slot' = 'photo';
  select x ->> 'storage_path' into v_receipt from jsonb_array_elements(v_files) x where x ->> 'slot' = 'receipt';

  select coalesce(o.parent_id, o.id) into v_tgt_company from public.organizations o where o.id = v_landing;
  select name into v_src_name from public.organizations where id = v.company_id;
  select name into v_tgt_name from public.organizations where id = v_tgt_company;
  select l.id into v_link
    from public.company_links l
   where l.status = 'active'
     and l.company_a = least(v.company_id, v_tgt_company)
     and l.company_b = greatest(v.company_id, v_tgt_company);
  select p.name into v_place_name from public.inventory_places p where p.id = v_place_id;

  perform set_config('kepwise.inventory_rpc', 'on', true);
  -- Страж «как мяч» (company_transfer_lock ниже) пускает оживление прежней карточки
  -- только с этим флагом транзакции; снимается до выхода.
  perform set_config('kepwise.company_transfer', 'on', true);

  -- ── Запись у получателя ────────────────────────────────────────────────────
  if v_is_return then
    select * into v_before from public.inventory_items where id = v_dest;
    -- Номер, старая наклейка, QR и учёт покупки (поставщик, счёт, дата, цена, чек)
    -- — свои: это бухгалтерия фирмы этой карточки. Описание — от вещи-источника.
    update public.inventory_items d
       set status = 'active', disposed_on = null, disposal_reason = null,
           disposal_note = null, disposal_proceeds_net = null,
           place_id = v_place_id,
           place_detail = case when d.place_id = v_place_id then d.place_detail end,
           name = v.name, category = v.category, manufacturer = v.manufacturer, model = v.model,
           serial_number = v.serial_number, condition = v.condition,
           warranty_until = v.warranty_until, note = v.note,
           photo_path = coalesce(d.photo_path, v_photo), receipt_path = coalesce(d.receipt_path, v_receipt)
     where d.id = v_dest;
    select jsonb_object_agg(n.key, jsonb_build_object('from', o.value, 'to', n.value))
      into v_changes
      from jsonb_each((select to_jsonb(i) from public.inventory_items i where i.id = v_dest)) n
      join jsonb_each(to_jsonb(v_before)) o using (key)
     where n.key = any (array[
             'name', 'category', 'manufacturer', 'model', 'serial_number', 'place_detail', 'condition',
             'warranty_until', 'note', 'photo_path', 'receipt_path'])
       and n.value is distinct from o.value;
  elsif v_into then
    update public.inventory_items set quantity = quantity + v_qty where id = v_dest
    returning quantity into v_after;
  else
    -- Колонки перечислены явно (см. шапку): новая колонка inventory_items не
    -- уезжает сама. Номер: свой — как есть, из счётчика А — '' (счётчик Б, 223).
    -- QR, company_id, number_source, автора ставят триггеры 223/235.
    -- Старая наклейка: номер у Б другой — legacy_label = номер А (он напечатан на
    -- вещи, по нему её ищут); номер тот же — прежний legacy_label А.
    begin
      insert into public.inventory_items (
        id, organization_id, kind, inventory_number, legacy_label, name, category, manufacturer, model,
        serial_number, place_id, condition, unit, quantity, min_quantity, purchased_on, unit_cost_net,
        supplier, invoice_number, warranty_until, note, photo_path, receipt_path, created_by)
      values (
        v_dest, v_landing, v.kind, case when v.number_source = 'own' then v.inventory_number else '' end,
        case when v.number_source = 'own' then v.legacy_label else v.inventory_number end,
        v.name, v.category, v.manufacturer, v.model, v.serial_number, v_place_id,
        v.condition, v.unit, case when v.kind = 'piece' then 1 else 0 end, v.min_quantity, v.purchased_on,
        v.unit_cost_net, v.supplier, v.invoice_number, v.warranty_until, v.note, v_photo, v_receipt, v_me);
    exception
      -- Тот же свой номер вставила у Б параллельная транзакция: превью его не
      -- видело, индекс 223 (или проверка номера в триггере) — видит.
      when unique_violation then
        get stacked diagnostics v_constraint = constraint_name;
        if v_constraint = 'inventory_items_company_number_key' then
          raise exception '%', 'inventory_number_taken:' || v.inventory_number using errcode = '23505';
        end if;
        raise;
      when raise_exception then
        if sqlerrm in ('number_taken_here', 'number_taken_other_location') then
          raise exception '%', 'inventory_number_taken:' || v.inventory_number using errcode = '23505';
        end if;
        raise;
    end;
    -- Номер из счётчика Б совпал с номером А — наклейка А верна, прежний legacy_label.
    if v.number_source <> 'own' then
      update public.inventory_items set legacy_label = v.legacy_label
       where id = v_dest and lower(inventory_number) = lower(v.inventory_number);
    end if;
    -- Количество приходит событием, а не вставкой: `created` с нулём + приход.
    if v.kind = 'stock' then
      update public.inventory_items set quantity = v_qty where id = v_dest
      returning quantity into v_after;
    end if;
  end if;

  insert into public.inventory_events
    (organization_id, item_id, kind, qty_delta, qty_after, to_place_id, to_place_name,
     from_org_name, changes, occurred_on, created_by)
  values
    (v_landing, v_dest, 'transferred_in',
     case when v.kind = 'stock' then v_qty end, case when v.kind = 'stock' then v_after end,
     v_place_id, v_place_name, coalesce(v_src_name, ''), v_changes,
     public.inventory_today(v_landing), v_me);

  -- ── Источник ───────────────────────────────────────────────────────────────
  if v.kind = 'piece' then
    update public.inventory_items
       set status = 'disposed', disposed_on = public.inventory_today(v.organization_id),
           disposal_reason = 'transferred', disposal_note = null, disposal_proceeds_net = null
     where id = p_item;
    v_after := null;
  else
    update public.inventory_items set quantity = quantity - v_qty where id = p_item
    returning quantity into v_after;
  end if;
  insert into public.inventory_events
    (organization_id, item_id, kind, qty_delta, qty_after, from_place_id, from_place_name,
     to_org_name, occurred_on, created_by)
  values
    (v.organization_id, p_item, 'transferred_out',
     case when v.kind = 'stock' then -v_qty end, v_after,
     v.place_id, (select p.name from public.inventory_places p where p.id = v.place_id),
     coalesce(v_tgt_name, ''), public.inventory_today(v.organization_id), v_me);

  perform set_config('kepwise.company_transfer', v_prev_flag, true);
  perform set_config('kepwise.inventory_rpc', v_prev, true);

  -- ── Журнал ─────────────────────────────────────────────────────────────────
  -- Ключ цепочки — только у штучной (финальное ревью 08.10): у количества «как мяч»
  -- нет, позиция А после передачи жива, и общий ключ склеил бы приходы в разные
  -- позиции Б в одну «Прошлую историю» с хвостом «сейчас в Б» у живой позиции А.
  -- Каждая передача количества — свой ключ, своя строка журнала.
  v_key := case when v.kind = 'piece'
                then coalesce(public.transfer_object_key('inventory_item', p_item), gen_random_uuid())
                else gen_random_uuid() end;
  if v_is_return then
    select t.id into v_returns
      from public.company_transfers t
     where t.kind = 'inventory_item' and t.object_key = v_key
       and t.source_org in (select public.company_org_ids(v_tgt_company))
     order by t.transferred_at desc
     limit 1;
  end if;

  select inventory_number, qr_code into v_number, v_qr from public.inventory_items where id = v_dest;

  -- Манифест — превью на момент передачи, без путей файлов А и с фактическим номером.
  v_manifest := (v_preview - 'files_to_copy')
    || jsonb_build_object(
         'changes', (v_preview -> 'changes') || jsonb_build_object('inventory_number_after', v_number),
         'target_item_id', v_dest,
         'files_copied', jsonb_array_length(v_files));

  insert into public.company_transfers (link_id, kind, object_key, source_org, source_id, target_org,
                                        target_id, source_name, target_name, transferred_by,
                                        transferred_at, manifest, returns_transfer_id)
  values (v_link, 'inventory_item', v_key, v.organization_id, p_item, v_landing, v_dest,
          coalesce(v_src_name, ''), coalesce(v_tgt_name, ''), v_me,
          -- clock_timestamp: несколько передач одной транзакцией остаются упорядоченными.
          clock_timestamp(), v_manifest, v_returns)
  returning id into v_transfer;

  return jsonb_build_object(
    'transfer_id', v_transfer,
    'target_id', v_dest,
    'target_org', v_landing,
    'is_return', v_is_return,
    'inventory_number', v_number,
    'qr_code', v_qr,
    'manifest', v_manifest
  );
end;
$$;
revoke all on function public.transfer_inventory_item_to_company(uuid, uuid, uuid, numeric, uuid, jsonb, uuid) from public, anon;
grant execute on function public.transfer_inventory_item_to_company(uuid, uuid, uuid, numeric, uuid, jsonb, uuid) to authenticated;

-- ═══ Разрешение наклейки: переданная вещь ведёт к живой записи ═══════════════
-- Тело — из 224 (последняя редакция), плюс ветка «передана» (см. шапку).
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
  v_status text;
  v_reason text;
  v_cur uuid := p_item;
  v_hop_target uuid;
  v_hop_name text;
  v_live uuid;
  v_live_org uuid;
  v_live_status text;
  v_live_reason text;
  v_name text;
  v_guard integer := 0;
begin
  if p_item is null or public.verified_uid() is null then
    return null;
  end if;
  select i.organization_id, i.company_id, i.status, i.disposal_reason
    into v_org, v_company, v_status, v_reason
    from public.inventory_items i where i.id = p_item;
  if v_org is null then
    return null;
  end if;

  -- 238: передана в связанную фирму — по журналу передач к живой записи.
  if v_status = 'disposed' and v_reason = 'transferred' then
    loop
      select t.target_id, t.target_name into v_hop_target, v_hop_name
        from public.company_transfers t
       where t.kind = 'inventory_item' and t.source_id = v_cur
       order by t.transferred_at desc
       limit 1;
      exit when not found;
      v_name := v_hop_name;
      select i.id, i.organization_id, i.status, i.disposal_reason
        into v_live, v_live_org, v_live_status, v_live_reason
        from public.inventory_items i where i.id = v_hop_target;
      if v_live is null then
        exit;
      end if;
      exit when not (v_live_status = 'disposed' and v_live_reason = 'transferred');
      v_cur := v_live;
      v_live := null;
      v_guard := v_guard + 1;
      exit when v_guard > 50;
    end loop;

    if v_live is not null then
      select o.name into v_name
        from public.organizations o
       where o.id = (select coalesce(x.parent_id, x.id) from public.organizations x where x.id = v_live_org);
      if v_live_org in (select public.member_org_ids())
         and v_live_org in (select public.module_org_ids('inventory')) then
        return jsonb_build_object(
          'organization_id', v_live_org,
          'location_label', public.inventory_org_label(v_live_org),
          'can_open', true,
          'switch', true,
          'item_id', v_live,
          'company_name', v_name);
      end if;
    end if;
    if v_org in (select public.member_org_ids())
       and v_org in (select public.module_org_ids('inventory')) then
      return jsonb_build_object('transferred', true, 'company_name', coalesce(v_name, ''));
    end if;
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

-- Тело — из 235 (последняя редакция); item_id живой записи (238) не подменяется
-- id отсканированной вещи.
create or replace function public.inventory_resolve_code(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := upper(btrim(p_code));
  v_id uuid;
  v_res jsonb;
begin
  if v_code is null or v_code !~ '^[2-9A-HJ-NP-Z]{8}$' or public.verified_uid() is null then
    return null;
  end if;
  select i.id into v_id from public.inventory_items i where i.qr_code = v_code;
  if v_id is null then
    return null;
  end if;
  v_res := public.inventory_resolve_item(v_id);
  if coalesce((v_res ->> 'can_open')::boolean, false) and not (v_res ? 'item_id') then
    return v_res || jsonb_build_object('item_id', v_id);
  end if;
  return v_res;
end;
$$;

revoke all on function public.inventory_resolve_code(text) from public, anon;
grant execute on function public.inventory_resolve_code(text) to authenticated;

-- ═══ «Как мяч»: переданную запись не оживить и не удалить мимо передачи ═══════
-- Решение Z (финальное ревью 08.10). Архивная машина или «переданная» вещь у
-- отправителя — не просто архив: объект жив в другой фирме. «Вернуть в парк»,
-- удаление админом, откат импорта по снимку (select("*") со старым is_archived) или
-- служебный ключ оживили бы её здесь — объект оказался бы в двух фирмах сразу, а
-- «Прошлая история» и возврат перестали бы сходиться. Страж в базе держит все пути
-- разом, и для служебной роли тоже.
--
-- Заперта запись, которая была ИСТОЧНИКОМ передачи своего объекта и не является
-- получателем последней передачи цепочки (A→Б: заперта A; A→Б→В: заперты A и Б;
-- A→Б→A: заперта Б, а A — живой конец). Ответ — `transferred_record_locked:<фирма,
-- где объект сейчас>`: вернуть можно только обратной передачей оттуда.
--
-- Пускаются: функции передачи (флаг транзакции `kepwise.company_transfer` ставят
-- transfer_vehicle_to_company и transfer_inventory_item_to_company — это и есть
-- оживление «как мяч»), удаление фирмы целиком (флаг `kepwise.org_delete` 164/232
-- или каскад от уже удалённой организации, как inventory_items_delete_guard 223).
-- Флаг, а не владелец функции (как transfer_origin_guard): все функции «Инвентаря»
-- — definer того же владельца, и проверка по владельцу пустила бы
-- inventory_restore_item.

-- Название фирмы, где объект сейчас, если запись заперта; NULL — не заперта.
create or replace function public.transfer_lock_target(p_kind text, p_record uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(nullif(l.target_name, ''), '—')
    from (select t.object_key
            from public.company_transfers t
           where t.kind = p_kind and t.source_id = p_record
           order by t.transferred_at desc
           limit 1) k
    cross join lateral (
      select t.target_id, t.target_name
        from public.company_transfers t
       where t.object_key = k.object_key
       order by t.transferred_at desc, t.id desc
       limit 1) l
   where l.target_id is distinct from p_record;
$$;
revoke all on function public.transfer_lock_target(text, uuid) from public, anon, authenticated;

create or replace function public.company_transfer_lock_vehicle()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_where text;
begin
  if coalesce(current_setting('kepwise.company_transfer', true), '') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' then
    if not (old.is_archived and not new.is_archived) then
      return new;
    end if;
  elsif coalesce(current_setting('kepwise.org_delete', true), '') = 'on'
        or not exists (select 1 from public.organizations o where o.id = old.organization_id) then
    return old;
  end if;
  v_where := public.transfer_lock_target('vehicle', old.id);
  if v_where is not null then
    raise exception '%', 'transferred_record_locked:' || v_where using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.company_transfer_lock_vehicle() from public, anon, authenticated;

drop trigger if exists company_transfer_lock on public.vehicles;
create trigger company_transfer_lock
  before update of is_archived or delete on public.vehicles
  for each row execute function public.company_transfer_lock_vehicle();

-- Вещь: заперта только штучная «передана» (disposed + transferred). Имя триггера
-- раньше inventory_items_* по алфавиту: человек видит «передана в Б», а не общее
-- «у вещи есть история».
create or replace function public.company_transfer_lock_item()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_where text;
begin
  if coalesce(current_setting('kepwise.company_transfer', true), '') = 'on'
     or not (old.status = 'disposed' and old.disposal_reason = 'transferred') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' then
    if new.status = 'disposed' and new.disposal_reason = 'transferred' then
      return new;
    end if;
  elsif coalesce(current_setting('kepwise.org_delete', true), '') = 'on'
        or not exists (select 1 from public.organizations o where o.id = old.organization_id) then
    return old;
  end if;
  v_where := public.transfer_lock_target('inventory_item', old.id);
  if v_where is not null then
    raise exception '%', 'transferred_record_locked:' || v_where using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.company_transfer_lock_item() from public, anon, authenticated;

drop trigger if exists company_transfer_lock on public.inventory_items;
create trigger company_transfer_lock
  before update of status, disposal_reason or delete on public.inventory_items
  for each row execute function public.company_transfer_lock_item();

-- ═══ Пометка origin = 'transfer' — только функции передачи (решение N, a) ═════
-- Не definer: страж смотрит current_user. Список РАЗРЕШЁННЫХ (ревью 238): пометку
-- ставит только роль, от которой работают функции передачи (security definer —
-- current_user внутри них = их владелец). Любая другая роль — authenticated,
-- anon, service_role и всё, что появится, — отказ.
create or replace function public.transfer_origin_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if ((tg_op = 'INSERT' and new.origin = 'transfer')
      or (tg_op = 'UPDATE' and new.origin is distinct from old.origin))
     and not exists (
       select 1 from pg_catalog.pg_proc p
        where p.oid in (to_regprocedure('public.transfer_vehicle_to_company(uuid,uuid,jsonb,uuid)'),
                        to_regprocedure('public.transfer_inventory_item_to_company(uuid,uuid,uuid,numeric,uuid,jsonb,uuid)'))
          and pg_catalog.pg_get_userbyid(p.proowner) = current_user) then
    raise exception 'transfer_origin_forbidden' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.transfer_origin_guard() from public, anon, authenticated;

drop trigger if exists transfer_origin_guard on public.vehicle_inspections;
create trigger transfer_origin_guard
  before insert or update of origin on public.vehicle_inspections
  for each row execute function public.transfer_origin_guard();

drop trigger if exists transfer_origin_guard on public.vehicle_damage_inspections;
create trigger transfer_origin_guard
  before insert or update of origin on public.vehicle_damage_inspections
  for each row execute function public.transfer_origin_guard();

-- ═══ Витрина ассистента: пометка перенесённой строки (решение N, b, ред. 2) ═══
-- Тело — из 216 (последняя редакция), плюс колонка `origin` последней (новые
-- колонки — только в конец, как в 216). Строки не фильтруются: у только что
-- переданной машины перенесённая строка — единственное, откуда ассистент знает
-- срок огнетушителя; обходом её делает не витрина, а `origin = 'inspection'`.
create or replace view ai.inspections as
select
  v.plate_number,
  i.inspected_on,
  i.odometer,
  i.condition,
  p.full_name as inspected_by,
  i.fire_extinguisher_due,
  i.origin
from public.vehicle_inspections i
join public.vehicles v on v.id = i.vehicle_id
left join public.profiles p on p.id = i.inspected_by
where i.organization_id = ai.require_org('inspection')
  and i.voided_at is null;

grant select on ai.inspections to ai_reader;

commit;
