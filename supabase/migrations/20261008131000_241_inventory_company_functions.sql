-- 241. «Инвентарь» один на фирму: права функций вещи — по её МЕСТУ, «Изменить, где
-- место», перемещение между локациями — обычное перемещение, файлы вещи — под головой.
--
-- Зачем (спек docs/superpowers/specs/2026-10-08-inventory-company-wide-design.md, § 3.3,
-- § 4 «Изменить, где место», § 5). После 240 все вещи и места лежат на головной
-- организации, а функции 224/238 по-прежнему спрашивали право «в локации вещи»
-- (`inventory_require(organization_id)`): депо-руководитель (не член головы) не мог ни
-- переместить, ни оприходовать вещь своей локации, а член головы — мог чужую. Право
-- теперь берётся у места вещи: `inventory_editable_place_ids()` / `visible`.
--
-- Решения:
--   1. Видимость — по праву в ЛОКАЦИИ места, а не где-нибудь в фирме (решение
--      контролёра R8, ревью 240). Место-локацию и комнату видит тот, у кого локация
--      места в `member_org_ids()` И в `module_org_ids('inventory')`; правит — если ещё и
--      в `edit_org_ids('inventory')`. Общее место — по праву фирмы, как в 240
--      (`inventory_read/edit_company_ids()`, 235). Иначе человек с «Автопарком» в
--      головной и просмотром «Инвентаря» в депо видел бы комнаты головной: право фирмы
--      он получал через депо, членство — через голову. Политики мест — тем же условием
--      по колонкам строки (240: хелпер в политике ломал INSERT … RETURNING); сторож
--      `immutability.guard.test.ts` сверяет, что хелперы и политики говорят одно.
--   2. `inventory_require_place(place, level)` (служебная) — как `inventory_require` 224,
--      но по месту: 'view' — место видно, иначе not_found; 'edit' — правится, иначе
--      no_right; 'direct' — ещё и действующий член хотя бы одной локации фирмы (не
--      сеанс поддержки), иначе support_session_forbidden. Возвращает голову.
--      `inventory_item_for_write` проверяет место вещи — через неё права меняют
--      приход/расход, «пропала», списание и удаление (их тела 224/238 не меняются и
--      здесь не переписаны).
--   3. Перемещение (`inventory_move_item`, подпись 224): оба места правятся; место
--      другой фирмы — place_other_company (раньше place_other_location: все места
--      теперь на голове, «другая локация» больше не ошибка). Снимки мест — полная
--      подпись `inventory_place_label` («Локация · Комната»). Меняется локация — ещё
--      from_org_id/to_org_id с подписями (`inventory_org_label`, без переведённого
--      «Основная»); общее место — «без локации» (null): из комнаты в общее место —
--      смена, из общего в общее — нет. Журнал показывает «из Potsdam в Berlin».
--   4. «Перенести в другую локацию» как отдельное действие исчезает (решение 12):
--      `inventory_move_item_to_location` удаляется. Старые события `relocated` в
--      журнале остаются.
--   5. «Изменить, где место» (`inventory_relocate_place(place, kind, location_org)`):
--      комната → общее место, общее → комната выбранной локации, комната → комната
--      другой локации. Место-локацию не переложить (place_is_location). Место правится
--      до, место-локация цели — после (no_right). Отказ place_in_count (DETAIL —
--      пересчёт), если место, любая его вещь или место-локация цели в открытом
--      пересчёте: иначе вещь окажется вне снимка, который её считает. Имя занято в
--      новом родителе (или среди общих мест) — place_name_taken, до уникального
--      индекса, чтобы человек получил причину, а не 23505. Каждой НЕ списанной вещи
--      места — событие moved (место прежнее, снимки подписи и локации до/после):
--      списанная уже нигде не лежит, событие после списания читалось бы как движение.
--   6. Восстановление списанной — в место с правкой (раньше «того же организации»).
--      Снимки и локации — как у перемещения.
--   7. Разрешение наклейки (`inventory_resolve_item`, тело 238): can_open — место вещи
--      видно; organization_id — голова; подпись локации (`location_label`) — только
--      когда вещь НЕ видна, а человек действующий член какой-то локации фирмы («вещь
--      в локации, где ты не состоишь»); у общего места подписи нет. Нет права
--      «Инвентаря» в фирме вовсе — ещё `no_right: true`. Ветка переданной вещи (238)
--      смотрит видимость места живой записи. `inventory_resolve_code` не меняется.
--   8. Номера импорта (`inventory_import_numbers`, тело 225): занятые в фирме в
--      местах, которых человек НЕ видит, — подпись места всегда null (номер занят в
--      фирме, где — не говорим). Видимые вещи импорт обновляет сам.
--   9. Файлы вещи — `documents/<голова>/inventory/<вещь>/<имя>`: своя разрешающая
--      политика на вставку и удаление (образец pq, 209), если вещь есть, её
--      organization_id — голова из пути и место вещи правится
--      (`inventory_item_file_editable`, definer: в подзапросе политики `name` иначе
--      спутался бы с inventory_items.name). Ограничительная 223 принимает это правило
--      ИЛИ прежнее, но прежнее — только для путей под ДЕПО (код до перехода пишет
--      `<локация>/inventory/…`): под головой прежнее «правка в головной» пустило бы
--      члена головы в папку вещи комнаты депо, которую он не видит. Чтение — как было:
--      подписанной ссылкой после проверки видимости вещи (папка исключена из общего
--      чтения 223), поэтому клиентское DELETE … WHERE строк не найдёт — удаляет сервер.
--  10. Хвосты 240 (R8): стражи мест и журнала вещи берут автора через
--      `verified_uid()`, а не `auth.uid()`; служебный перенос 240 отозван и у
--      service_role.
--
-- Пересчёт (`inventory_start_count` и всё о нём) здесь НЕ переписан — 242; передачи в
-- связанную фирму — 243.
--
-- Новые коды: place_in_count, place_name_taken, place_kind_invalid.
--
-- Проверка после применения (облако) — запрос в конце файла.
--
-- Повторно применять только до 242–243. После них 241 (как и 240) не применять никогда:
-- 242/243 переопределяют часть его функций, повтор тихо вернул бы старые тела.

begin;
set local lock_timeout = '5s';

-- ═══ 1. Видимость и правка — по праву в локации места (R8) ═══════════════════
create or replace function public.inventory_visible_place_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select p.id
    from public.inventory_places p
   where p.organization_id in (select public.inventory_read_company_ids())
     and (p.location_org_id is null
          or (p.location_org_id in (select public.member_org_ids())
              and p.location_org_id in (select public.module_org_ids('inventory'))));
$$;

create or replace function public.inventory_editable_place_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select p.id
    from public.inventory_places p
   where p.organization_id in (select public.inventory_edit_company_ids())
     and (p.location_org_id is null
          or (p.location_org_id in (select public.member_org_ids())
              and p.location_org_id in (select public.edit_org_ids('inventory'))));
$$;

revoke all on function public.inventory_visible_place_ids() from public, anon, authenticated;
revoke all on function public.inventory_editable_place_ids() from public, anon, authenticated;
grant execute on function public.inventory_visible_place_ids() to authenticated;
grant execute on function public.inventory_editable_place_ids() to authenticated;

-- Политики мест — то же условие по колонкам строки (см. 240 § 10: INSERT … RETURNING).
drop policy if exists "inventory can read places" on public.inventory_places;
create policy "inventory can read places"
  on public.inventory_places for select to authenticated
  using (organization_id in (select public.inventory_read_company_ids())
     and (location_org_id is null
          or (location_org_id in (select public.member_org_ids())
              and location_org_id in (select public.module_org_ids('inventory')))));

drop policy if exists "inventory can insert places" on public.inventory_places;
create policy "inventory can insert places"
  on public.inventory_places for insert to authenticated
  with check (kind in ('room', 'shared')
     and organization_id in (select public.inventory_edit_company_ids())
     and (kind = 'shared'
          or (location_org_id in (select public.member_org_ids())
              and location_org_id in (select public.edit_org_ids('inventory')))));

drop policy if exists "inventory can update places" on public.inventory_places;
create policy "inventory can update places"
  on public.inventory_places for update to authenticated
  using (organization_id in (select public.inventory_edit_company_ids())
     and (location_org_id is null
          or (location_org_id in (select public.member_org_ids())
              and location_org_id in (select public.edit_org_ids('inventory')))))
  with check (organization_id in (select public.inventory_edit_company_ids())
     and (location_org_id is null
          or (location_org_id in (select public.member_org_ids())
              and location_org_id in (select public.edit_org_ids('inventory')))));

drop policy if exists "inventory can delete places" on public.inventory_places;
create policy "inventory can delete places"
  on public.inventory_places for delete to authenticated
  using (organization_id in (select public.inventory_edit_company_ids())
     and (location_org_id is null
          or (location_org_id in (select public.member_org_ids())
              and location_org_id in (select public.edit_org_ids('inventory')))));

-- ═══ 2. Стражи 240: автор — verified_uid() (R8) ══════════════════════════════
-- Тело 240, кроме автора вставки.
create or replace function public.inventory_places_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rpc boolean := coalesce(current_setting('kepwise.inventory_rpc', true), '') = 'on';
  v_org_delete boolean := coalesce(current_setting('kepwise.org_delete', true), '') = 'on';
  v_parent public.inventory_places;
  v_company uuid;
begin
  if tg_op = 'DELETE' then
    -- Место-локацию удаляет только удаление её локации (delete_organization_cascade под
    -- флагом) или каскад от удалённой фирмы.
    if old.kind = 'location' and not v_org_delete
       and exists (select 1 from public.organizations o where o.id = old.organization_id)
       and exists (select 1 from public.organizations o where o.id = old.location_org_id) then
      raise exception 'place_is_location' using errcode = 'P0001';
    end if;
    return old;
  end if;

  new.name := btrim(new.name);

  if tg_op = 'INSERT' then
    -- Автор — тот, кто вошёл (внутри definer current_user = владелец, поэтому по
    -- JWT); служебный ключ без субъекта оставляет переданное.
    new.created_by := coalesce(public.verified_uid(), new.created_by);
  else
    if new.created_at is distinct from old.created_at
       or (new.created_by is distinct from old.created_by and new.created_by is not null) then
      raise exception 'place_immutable' using errcode = 'P0001';
    end if;
    -- Вид, родитель и локация — только функции базы («Изменить, где место»).
    if not v_rpc
       and (new.kind, new.location_org_id, new.parent_place_id)
           is distinct from (old.kind, old.location_org_id, old.parent_place_id) then
      raise exception 'place_immutable' using errcode = 'P0001';
    end if;
    -- Место-локация: подпись из локации, руками не переименовать, не в архив, не
    -- переложить (решение 11). Заметку править можно.
    if (old.kind = 'location' or new.kind = 'location') and not v_org_delete
       and (new.kind, new.location_org_id, new.parent_place_id, new.name, new.archived_at, new.organization_id)
           is distinct from
           (old.kind, old.location_org_id, old.parent_place_id, old.name, old.archived_at, old.organization_id) then
      raise exception 'place_is_location' using errcode = 'P0001';
    end if;
    -- В архив — только пустое место (списанные вещи не держат).
    if old.archived_at is null and new.archived_at is not null
       and exists (select 1 from public.inventory_items i
                    where i.place_id = new.id and i.status <> 'disposed') then
      raise exception 'place_not_empty' using errcode = 'P0001';
    end if;
  end if;

  -- Комната: родитель — место-локация той же фирмы, локация комнаты — его.
  if new.kind = 'room'
     and (tg_op = 'INSERT'
          or (new.kind, new.parent_place_id, new.location_org_id, new.organization_id)
             is distinct from (old.kind, old.parent_place_id, old.location_org_id, old.organization_id)) then
    select * into v_parent from public.inventory_places where id = new.parent_place_id;
    if v_parent.id is null or v_parent.kind <> 'location' or v_parent.organization_id <> new.organization_id then
      raise exception 'place_parent_invalid' using errcode = 'P0001';
    end if;
    new.location_org_id := v_parent.location_org_id;
  end if;

  -- Локация места — организация той же фирмы, что строка (голова).
  if new.location_org_id is not null
     and (tg_op = 'INSERT'
          or (new.location_org_id, new.organization_id) is distinct from (old.location_org_id, old.organization_id)) then
    select coalesce(o.parent_id, o.id) into v_company
      from public.organizations o where o.id = new.location_org_id;
    if v_company is distinct from new.organization_id then
      raise exception 'place_other_company' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.inventory_places_guard() from public, anon, authenticated;

-- Тело 240, кроме автора события «изменено».
create or replace function public.inventory_items_journal()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date;
  v_changes jsonb;
begin
  if coalesce(current_setting('kepwise.org_delete', true), '') = 'on' then
    return null;
  end if;

  select (now() at time zone coalesce(o.timezone, 'Europe/Berlin'))::date into v_today
    from public.organizations o where o.id = new.organization_id;

  if tg_op = 'INSERT' then
    insert into public.inventory_events
      (organization_id, item_id, kind, qty_delta, qty_after, to_place_id, to_place_name,
       count_id, occurred_on, created_by)
    values
      (new.organization_id, new.id, 'created', new.quantity, new.quantity, new.place_id,
       public.inventory_place_label(new.place_id),
       nullif(current_setting('kepwise.inventory_count_id', true), '')::uuid,
       v_today, new.created_by);
    return null;
  end if;

  -- Функции 224/241 журналируют свои изменения сами.
  if coalesce(current_setting('kepwise.inventory_rpc', true), '') = 'on' then
    return null;
  end if;

  select jsonb_object_agg(n.key, jsonb_build_object('from', o.value, 'to', n.value))
    into v_changes
    from jsonb_each(to_jsonb(new)) n
    join jsonb_each(to_jsonb(old)) o using (key)
   where n.key = any (array[
           'inventory_number', 'legacy_label', 'name', 'category', 'manufacturer', 'model',
           'serial_number', 'place_detail', 'condition', 'unit', 'min_quantity', 'purchased_on',
           'unit_cost_net', 'supplier', 'invoice_number', 'warranty_until', 'note',
           'photo_path', 'receipt_path', 'label_applied_at'])
     and n.value is distinct from o.value;

  if v_changes is not null then
    insert into public.inventory_events
      (organization_id, item_id, kind, changes, occurred_on, created_by)
    values
      (new.organization_id, new.id, 'edited', v_changes, v_today, public.verified_uid());
  end if;
  return null;
end;
$$;

revoke all on function public.inventory_items_journal() from public, anon, authenticated;

-- Служебный перенос 240 — никому, и служебному ключу (выдаётся ему по умолчанию).
revoke execute on function public.inventory_240_move_org_data(uuid) from service_role;

-- ═══ 3. Право по месту ═══════════════════════════════════════════════════════
create or replace function public.inventory_require_place(p_place uuid, p_level text)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_head uuid;
begin
  select p.organization_id into v_head
    from public.inventory_places p
   where p.id = p_place
     and p.id in (select public.inventory_visible_place_ids());
  if v_head is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if p_level in ('edit', 'direct')
     and not (p_place in (select public.inventory_editable_place_ids())) then
    raise exception 'no_right' using errcode = 'P0001';
  end if;
  if p_level = 'direct'
     and not exists (select 1 from public.organizations o
                      where (o.id = v_head or o.parent_id = v_head)
                        and o.id in (select public.member_org_ids_direct())) then
    raise exception 'support_session_forbidden' using errcode = 'P0001';
  end if;
  return v_head;
end;
$$;

revoke all on function public.inventory_require_place(uuid, text) from public, anon, authenticated;

-- Вещь под запись: строка под замком, правка МЕСТА вещи (тело 224, право — 241).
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
  perform public.inventory_require_place(v.place_id, 'edit');
  return v;
end;
$$;

revoke all on function public.inventory_item_for_write(uuid) from public, anon, authenticated;

-- ═══ 4. Вещи ═════════════════════════════════════════════════════════════════
-- Перемещение в любое место с правкой (тело 224): снимки — полная подпись места,
-- смена локации — from_org/to_org с подписями.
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
  v_from_loc uuid;
  v_loc_changed boolean;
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

-- «Передать в другую локацию» больше не отдельное действие (решение 12).
drop function if exists public.inventory_move_item_to_location(uuid, uuid, uuid, text);

-- Восстановление списанной (тело 238): место — с правкой; снимки и локации — как у
-- перемещения.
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
  v_from_loc uuid;
  v_loc_changed boolean;
begin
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

-- ═══ 5. «Изменить, где место» ════════════════════════════════════════════════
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

-- ═══ 6. Наклейка и номера импорта ════════════════════════════════════════════
-- Тело 238 (ветка «передана» — та же), видимость — по месту вещи.
create or replace function public.inventory_resolve_item(p_item uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_head uuid;
  v_place uuid;
  v_status text;
  v_reason text;
  v_cur uuid := p_item;
  v_hop_target uuid;
  v_hop_name text;
  v_live uuid;
  v_live_org uuid;
  v_live_place uuid;
  v_live_status text;
  v_live_reason text;
  v_name text;
  v_guard integer := 0;
  v_res jsonb;
begin
  if p_item is null or public.verified_uid() is null then
    return null;
  end if;
  select i.organization_id, i.place_id, i.status, i.disposal_reason
    into v_head, v_place, v_status, v_reason
    from public.inventory_items i where i.id = p_item;
  if v_head is null then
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
      select i.id, i.organization_id, i.place_id, i.status, i.disposal_reason
        into v_live, v_live_org, v_live_place, v_live_status, v_live_reason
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
      if v_live_place in (select public.inventory_visible_place_ids()) then
        return jsonb_build_object(
          'organization_id', v_live_org,
          'location_label', public.inventory_org_label(v_live_org),
          'can_open', true,
          'switch', true,
          'item_id', v_live,
          'company_name', v_name);
      end if;
    end if;
    if v_place in (select public.inventory_visible_place_ids()) then
      return jsonb_build_object('transferred', true, 'company_name', coalesce(v_name, ''));
    end if;
  end if;

  if v_place in (select public.inventory_visible_place_ids()) then
    return jsonb_build_object('organization_id', v_head, 'location_label', null, 'can_open', true);
  end if;
  -- Не видна, но человек в фирме: «вещь в локации, где ты не состоишь» — без данных
  -- вещи; у общего места подписи нет. Без права «Инвентаря» в фирме — ещё no_right.
  if exists (select 1 from public.organizations o
              where (o.id = v_head or o.parent_id = v_head)
                and o.id in (select public.member_org_ids_direct())) then
    v_res := jsonb_build_object(
      'organization_id', v_head,
      'location_label', (select public.inventory_org_label(p.location_org_id)
                           from public.inventory_places p where p.id = v_place),
      'can_open', false);
    if not (v_head in (select public.inventory_read_company_ids())) then
      v_res := v_res || jsonb_build_object('no_right', true);
    end if;
    return v_res;
  end if;
  return null;
end;
$$;

revoke all on function public.inventory_resolve_item(uuid) from public, anon;
grant execute on function public.inventory_resolve_item(uuid) to authenticated;

-- Тело 225: номера файла, занятые в фирме в местах, которых человек не видит.
create or replace function public.inventory_import_numbers(p_org uuid, p_numbers text[])
returns table (number_key text, location_label text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_company uuid := public.inventory_company_of(p_org);
begin
  if v_company is null or not (v_company in (select public.inventory_read_company_ids())) then
    raise exception 'not_found' using errcode = 'P0001';
  end if;
  if not (v_company in (select public.inventory_edit_company_ids())) then
    raise exception 'no_right' using errcode = 'P0001';
  end if;
  if coalesce(cardinality(p_numbers), 0) = 0 then
    return;
  end if;
  -- Предел против выкачивания номеров фирмы перебором: книга больше 20 000
  -- строк — это уже не импорт инвентаря.
  if cardinality(p_numbers) > 20000 then
    raise exception 'no_right' using errcode = 'P0001';
  end if;

  return query
    select distinct lower(i.inventory_number), null::text
      from public.inventory_items i
     where i.company_id = v_company
       and not exists (select 1 from public.inventory_visible_place_ids() v where v = i.place_id)
       and lower(i.inventory_number) in (
         select lower(btrim(n)) from unnest(p_numbers) as n where btrim(coalesce(n, '')) <> '');
end;
$$;

revoke all on function public.inventory_import_numbers(uuid, text[]) from public, anon;
grant execute on function public.inventory_import_numbers(uuid, text[]) to authenticated;

comment on function public.inventory_import_numbers(uuid, text[]) is
  '241: какие номера из файла импорта заняты в фирме в местах, которых человек не видит; где — не говорим (location_label всегда null).';

-- ═══ 7. Файлы вещи под головой ═══════════════════════════════════════════════
-- documents/<голова>/inventory/<вещь>/<имя>: вещь есть, её организация — голова из
-- пути, место правится. Definer: в подзапросе политики `name` спутался бы с
-- inventory_items.name.
create or replace function public.inventory_item_file_editable(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(cardinality(storage.foldername(p_name)) = 3, false)
     and (storage.foldername(p_name))[2] = 'inventory'
     and exists (select 1 from public.inventory_items i
                  where i.id = public.try_cast_uuid((storage.foldername(p_name))[3])
                    and i.organization_id = public.try_cast_uuid((storage.foldername(p_name))[1])
                    and i.place_id in (select public.inventory_editable_place_ids()));
$$;

revoke all on function public.inventory_item_file_editable(text) from public, anon, authenticated;
grant execute on function public.inventory_item_file_editable(text) to authenticated;

drop policy if exists "inventory uploads item files" on storage.objects;
create policy "inventory uploads item files" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and public.inventory_item_file_editable(name));

drop policy if exists "inventory deletes item files" on storage.objects;
create policy "inventory deletes item files" on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and public.inventory_item_file_editable(name));

-- Ограничительная 223: новое правило ИЛИ прежнее — только для путей под депо.
drop policy if exists "documents inventory uploads need inventory edit" on storage.objects;
create policy "documents inventory uploads need inventory edit" on storage.objects
  as restrictive
  for insert to authenticated
  with check (
    bucket_id <> 'documents'
    or (storage.foldername(name))[2] is distinct from 'inventory'
    or public.inventory_item_file_editable(name)
    -- `name` — только вне подзапросов: внутри него это было бы organizations.name.
    or (public.try_cast_uuid((storage.foldername(name))[1]) in (select public.edit_org_ids('inventory'))
        and public.try_cast_uuid((storage.foldername(name))[1]) in
            (select o.id from public.organizations o where o.parent_id is not null))
  );

commit;

-- Проверка (после применения):
-- select
--   to_regprocedure('public.inventory_move_item_to_location(uuid,uuid,uuid,text)') is null as old_gone,          -- true
--   has_function_privilege('authenticated', 'public.inventory_relocate_place(uuid,text,uuid)', 'EXECUTE') as reloc, -- true
--   has_function_privilege('anon', 'public.inventory_relocate_place(uuid,text,uuid)', 'EXECUTE') as reloc_anon,     -- false
--   has_function_privilege('authenticated', 'public.inventory_require_place(uuid,text)', 'EXECUTE') as req_auth,    -- false
--   has_function_privilege('service_role', 'public.inventory_240_move_org_data(uuid)', 'EXECUTE') as mv_service,    -- false
--   (select prosrc like '%inventory_require_place%' from pg_proc
--     where oid = 'public.inventory_item_for_write(uuid)'::regprocedure) as write_by_place,                         -- true
--   (select prosrc like '%edit_org_ids(''inventory'')%' from pg_proc
--     where oid = 'public.inventory_editable_place_ids()'::regprocedure) as per_location,                           -- true
--   (select count(*) from pg_policy where polrelid = 'storage.objects'::regclass
--     and polname in ('inventory uploads item files', 'inventory deletes item files')) as file_policies,          -- 2
--   (select pg_get_expr(polwithcheck, polrelid) like '%inventory_item_file_editable%' from pg_policy
--     where polrelid = 'storage.objects'::regclass
--       and polname = 'documents inventory uploads need inventory edit') as restrictive_new,                       -- true
--   (select pg_get_expr(polqual, polrelid) like '%module_org_ids%' from pg_policy
--     where polrelid = 'public.inventory_places'::regclass and polname = 'inventory can read places') as places_r8; -- true
