-- 243. «Инвентарь» один на фирму: передача вещи в связанную фирму — по МЕСТАМ, журнал
-- передач и цепочка — по видимости вещи; снимки импорта вещей и мест — тоже.
--
-- Зачем (спек docs/superpowers/specs/2026-10-08-inventory-company-wide-design.md, § 7
-- «Передача в связанную фирму (238)», § 3.3 таблица видимости; спек передач —
-- docs/superpowers/specs/2026-10-07-linked-companies-design.md). После 240 все строки
-- «Инвентаря» лежат на головной организации, а видит и правит их тот, кто состоит в
-- локации МЕСТА. Функции передачи 238 этого не знали: вещь клали в ВЫБРАННУЮ локацию
-- получателя (триггер «только голова» 240 отказывал — inventory_head_only), право
-- спрашивали членством в организации строки (`transfer_can_edit`), а член одной локации
-- Б (не головной) не мог принять вещь в комнату своей локации и не видел истории.
--
-- Тела — от 238 (последняя редакция обеих функций; 240–242 их не переопределяли),
-- подписи прежние. Договорённость с «Локациями» (coordination 2026-10-07, п. 4.7) —
-- следующая правка этих функций начинается с 243.
--
-- Решения:
--   1. КУДА. `p_target` — любая организация фирмы-получателя; вещь ложится на её ГОЛОВУ
--      (`target_org` превью и ответа — голова). Возврат — тоже на голову: прежняя
--      карточка после 240 там и лежит.
--   2. ПРАВО ПО МЕСТУ, «как transfer_can_edit, но по месту» —
--      `inventory_transfer_can_edit(place)`: место-локация и комната — правка «Инвентаря»
--      ЧЛЕНСТВОМ в локации места; общее место — членством в любой организации его фирмы.
--      Это `inventory_editable_place_ids()` (241) без сеанса поддержки и без платформы:
--      передачу, как в 237/238, делает только человек фирмы. Источник — место вещи
--      правится (иначе forbidden; не видно вовсе — not_found). Получатель — хотя бы одна
--      организация фирмы с правкой членством (`inventory_transfer_company_can_edit`),
--      иначе forbidden; выбранное место — правится, иначе НОВЫЙ код `place_no_right`
--      (раньше чужая локация давала бы place_other_org — «не та фирма», что неправда).
--   3. ВОЗВРАТ в прежнее место, если оно не в архиве И правится передающему. Не правится
--      (комната локации, где он не состоит) — превью просит место: place_required, как у
--      места в архиве (экран 238 уже показывает поле места на возврате по этим кодам).
--      Иначе вещь легла бы туда, куда человек не может даже посмотреть.
--   4. ПОЗИЦИЯ Б по количеству — только в месте, которое передающий правит, иначе
--      target_item_invalid (её и нет в списке выбора).
--   5. СНИМКИ МЕСТ в журнале (`to_place_name` у получателя, `from_place_name` у
--      источника) и `place_after` превью — полная подпись `inventory_place_label`
--      («Beta Nord · Nordlager»; у фирмы с одной локацией — просто «Lager»; место-локация
--      — подпись локации без переведённого «Основная», правило 224). Слов-переводов в
--      снимке нет: он застывает навсегда.
--   6. ФАЙЛЫ — под `<голова получателя>/inventory/<id вещи>/` (политика файлов 241); копию
--      под папкой локации функция не примет (invalid_argument).
--   7. ЗАМОК ФИРМЫ (как перемещение 242): разделяемый 'inventory_counts:'||голова на обе
--      фирмы, по порядку id, после проверки прав и до замков строк — передача не
--      проскочит в место между сканом и вставкой снимка параллельного старта пересчёта.
--      Отказ count_open превью остаётся первым ответом; триггер `inventory_items_count_lock`
--      (242) — второй замок.
--   8. ЖУРНАЛ ПЕРЕДАЧ (`company_transfers`) по вещам читает тот, кто видит ВЕЩЬ одной из
--      сторон (её место), а не член организации стороны с правом модуля: после 240
--      сторона — голова, и член одной локации (не головной) иначе не видел бы приход в
--      свою комнату, а член головной видел бы передачи из комнат чужих локаций. Строки
--      машин — как в 237. `transfer_chain` (тело 237) — то же правило: доступ — видна вещь
--      хотя бы одной строки цепочки; id стороны вещи — только если видна её вещь (чужие
--      стороны — названием и датой). Разрешение наклейки (241) уже идёт по видимости.
--   9. R16 (ревью задачи 8): снимки загрузки (`import_row_snapshots`) лежат на организации
--      загрузки (активная локация загружающего), а политика 106 открывала их любому члену
--      этой организации с правом на лист — член депо D читал через PostgREST строки
--      вещей локации Y, где он не состоит. Теперь у снимков `inventory_items` и
--      `inventory_places` к прежнему условию добавлено «запись видна»: место — `id in
--      inventory_visible_place_ids()`; вещь — её ТЕКУЩЕЕ место видно; вещи уже нет
--      (`import_snapshot_item_gone`) — место из снимка (`before ->> 'place_id'`) видно, а
--      снимка нет (вещь завёл импорт) — не показываем. Проверка — множествами (видимые
--      места считаются раз на запрос), а не функцией на строку. Снимки прочих таблиц —
--      как были.
--  10. Откат загрузки (import-archive.ts) читает снимки клиентом человека. Невидимый ему
--      снимок ЖИВОЙ записи выпал бы из плана молча, а заявка на откат одноразовая —
--      эти строки никто больше не откатил бы. Поэтому `import_run_hidden_snapshots(run)`
--      считает такие снимки (запись есть, человеку не видна); больше нуля — откат
--      закрыт «нет прав» до заявки, загрузку откатит тот, кто видит все её места.
--      Снимки исчезнувших записей не считаются: откатывать там нечего.
--
-- Сознательно оставлено:
--   • `transfer_can_edit` (237) не меняется — его зовёт передача машины;
--   • строки журнала передач ДО 243 с `target_org` = локация (238 клал вещь в депо)
--     остаются как есть: видимость считается по вещи, а вещи 240 перенёс на голову;
--   • номер, QR, учёт покупки, «как мяч», флаги `kepwise.inventory_rpc` и
--     `kepwise.company_transfer`, ключ цепочки у количества — без изменений (238).
--
-- Новые коды: place_no_right (блокер превью и отказ передачи).
--
-- Модуль доступа: 'inventory'. Новых таблиц и колонок нет.
--
-- Проверка после применения (облако):
--   select
--     (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--       where n.nspname = 'public' and p.proname in (
--         'inventory_transfer_can_edit', 'inventory_transfer_company_can_edit',
--         'import_snapshot_item_gone', 'import_run_hidden_snapshots')) as fns,                            -- 4
--     (select prosrc like '%inventory_transfer_can_edit%' and prosrc like '%place_no_right%' from pg_proc
--       where oid = 'public.inventory_transfer_preview(uuid,uuid,uuid,numeric,uuid)'::regprocedure) as preview_243, -- true
--     (select prosrc like '%inventory_counts:%' from pg_proc
--       where oid = 'public.transfer_inventory_item_to_company(uuid,uuid,uuid,numeric,uuid,jsonb,uuid)'::regprocedure) as transfer_lock, -- true
--     (select prosrc like '%inventory_visible_place_ids%' from pg_proc
--       where oid = 'public.transfer_chain(uuid)'::regprocedure) as chain_243,                         -- true
--     (select pg_get_expr(polqual, polrelid) like '%inventory_visible_place_ids%' from pg_policy
--       where polrelid = 'public.company_transfers'::regclass
--         and polname = 'members with module read company transfers') as transfers_read,              -- true
--     (select pg_get_expr(polqual, polrelid) like '%import_snapshot_item_gone%' from pg_policy
--       where polrelid = 'public.import_row_snapshots'::regclass
--         and polname = 'import_row_snapshots read') as snapshots_read,                               -- true
--     has_function_privilege('authenticated', 'public.import_run_hidden_snapshots(uuid)', 'EXECUTE') as hidden_fn, -- true
--     has_function_privilege('anon', 'public.import_run_hidden_snapshots(uuid)', 'EXECUTE') as hidden_anon,       -- false
--     has_function_privilege('authenticated', 'public.inventory_transfer_can_edit(uuid)', 'EXECUTE') as can_edit_open, -- false
--     has_function_privilege('anon', 'public.inventory_transfer_preview(uuid,uuid,uuid,numeric,uuid)', 'EXECUTE') as anon_preview; -- false

begin;
set local lock_timeout = '5s';

-- ═══ 1. Право передачи по месту (решение 2) ═══════════════════════════════════
-- Место правится ЧЛЕНСТВОМ: место-локация и комната — в локации места, общее — в любой
-- организации его фирмы. Без сеанса поддержки и платформы (как transfer_can_edit, 237).
create or replace function public.inventory_transfer_can_edit(p_place uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.inventory_places p
     where p.id = p_place
       and case when p.location_org_id is not null
                then public.transfer_can_edit(p.location_org_id, 'inventory')
                else exists (select 1 from public.organizations o
                              where (o.id = p.organization_id or o.parent_id = p.organization_id)
                                and public.transfer_can_edit(o.id, 'inventory'))
           end
  );
$$;

revoke all on function public.inventory_transfer_can_edit(uuid) from public, anon, authenticated;

-- Фирма (голова), где человек правит «Инвентарь» членством хотя бы в одной организации.
create or replace function public.inventory_transfer_company_can_edit(p_company uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.organizations o
     where (o.id = p_company or o.parent_id = p_company)
       and public.transfer_can_edit(o.id, 'inventory')
  );
$$;

revoke all on function public.inventory_transfer_company_can_edit(uuid) from public, anon, authenticated;

-- ═══ 2. Превью передачи вещи ═════════════════════════════════════════════════
-- Тело 238; 243: видимость и права по месту, вещь — на голову получателя, подписи
-- мест — полные, place_no_right, возврат в место без правки — place_required.
--
-- Ответ (как 238):
-- { kind: 'piece'|'stock',
--   goes: { name, inventory_number, category, manufacturer, model, serial_number,
--           condition, unit, quantity, purchased_on, unit_cost_net, warranty_until,
--           has_photo, has_receipt },
--   stays: { events },
--   changes: { inventory_number_before, inventory_number_after, new_qr, place_after,
--              quantity_after_source, quantity_after_target },
--   blockers: ["<code>[:value]", …], is_return, target_org, target_item_id,
--   target_place_id, files_to_copy: [{slot, storage_path}] }
-- target_org — ГОЛОВА фирмы-получателя. Без активной связки или без права (в blockers
-- есть link_inactive/forbidden) данные получателя не считаются: is_return, target_org,
-- target_item_id, target_place_id, inventory_number_after, new_qr, place_after,
-- quantity_after_target — null, files_to_copy — [].
-- Исключением — not_found (вещи нет, она списана или её место вызывающему не видно;
-- организации нет), same_company (это перемещение внутри фирмы), invalid_argument.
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
  v_place public.inventory_places%rowtype;
  v_number_after text;
  v_seq integer;
  v_guard integer := 0;
  v_files jsonb := '[]'::jsonb;
begin
  if p_item is null or p_target is null then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  -- 243: вещь видна, если видно её место (240/241), а не по членству в организации строки.
  select * into v from public.inventory_items where id = p_item;
  if not found or v.status = 'disposed' or v_me is null
     or not coalesce(v.place_id in (select public.inventory_visible_place_ids()), false) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  -- p_target — любая организация фирмы-получателя; вещь ляжет на её голову.
  v_tgt_company := public.inventory_company_of(p_target);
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
  -- 243: всё на голове (240) — и новая вещь, и оживающая карточка.
  v_landing := v_tgt_company;

  -- Право: место вещи правится членством; у получателя — правка членством хотя бы в
  -- одной организации фирмы (место проверяется ниже, своим кодом).
  v_allowed := public.inventory_transfer_can_edit(v.place_id)
               and public.inventory_transfer_company_can_edit(v_tgt_company);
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
      -- Приход в позицию Б: то же количество, та же единица, фирма получателя, место
      -- позиции правится передающему (243).
      select * into v_ti from public.inventory_items where id = p_target_item;
      if not found or v.kind <> 'stock' or v_ti.kind <> 'stock' or v_ti.organization_id <> v_landing
         or v_ti.status = 'disposed' or v_ti.unit <> v.unit
         or (p_place is not null and p_place <> v_ti.place_id)
         or not public.inventory_transfer_can_edit(v_ti.place_id) then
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
      -- Возврат — в прежнее место, если оно не в архиве и правится передающему (243);
      -- иначе место выбирают, как у новой вещи.
      if v_is_return then
        select p.id into v_place_id
          from public.inventory_places p
         where p.id = v_ret.place_id and p.archived_at is null
           and public.inventory_transfer_can_edit(p.id);
      end if;
      if v_place_id is null then
        if p_place is null then
          v_blockers := v_blockers || 'place_required'::text;
        else
          select * into v_place from public.inventory_places p where p.id = p_place;
          if v_place.id is null or v_place.organization_id <> v_landing then
            v_blockers := v_blockers || 'place_other_org'::text;
          elsif not public.inventory_transfer_can_edit(v_place.id) then
            v_blockers := v_blockers || 'place_no_right'::text;
          elsif v_place.archived_at is not null then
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
      -- Полная подпись места (243): «Beta Nord · Nordlager».
      v_place_name := public.inventory_place_label(v_place_id);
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

-- ═══ 3. Передача вещи ════════════════════════════════════════════════════════
-- Тело 238; 243: права по месту до замков, замок фирмы на обе головы, вещь на голову
-- получателя, снимки мест — полные подписи.
--
-- p_copied — [{slot, storage_path}] по `files_to_copy` превью, копии уже лежат под
-- `<голова получателя>/inventory/<target_id>/`. p_new_item — id новой вещи (папка
-- копий); при возврате и приходе в позицию Б не нужен (если задан — обязан совпасть с
-- target_item_id).
-- Ответ: { transfer_id, target_id, target_org, is_return, inventory_number, qr_code,
--          manifest }; target_org — голова получателя.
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
  v_src_place uuid;
  v_ti_place uuid;
  v_head uuid;
  v_constraint text;
  v_prev_flag text := coalesce(current_setting('kepwise.company_transfer', true), '');
begin
  if v_me is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- Права — ДО замков (ревью 238): без права вызывающий не держит чужие строки.
  -- 243: право — по МЕСТУ вещи (inventory_transfer_can_edit), а не членством в
  -- организации строки. Затем замок фирмы (разделяемый, как перемещение 242) на обе
  -- головы по порядку id — старт пересчёта ждёт передачу, передачи друг другу не мешают.
  -- Строки источника и позиции Б — ОДНИМ запросом по порядку id: встречные передачи
  -- количества (А→позиция Б и Б→позиция А) иначе ловят друг друга в 40P01. Без права
  -- строки не запираются, и превью ниже отвечает тем же отказом, что без замка.
  -- Вторая вкладка ждёт и видит списанную (not_found) или новый остаток (qty_invalid).
  select i.organization_id, i.place_id into v_src_org, v_src_place
    from public.inventory_items i where i.id = p_item;
  v_tgt_company := public.inventory_company_of(p_target);
  if v_src_org is not null
     and coalesce(v_src_place in (select public.inventory_visible_place_ids()), false)
     and public.inventory_transfer_can_edit(v_src_place) then
    for v_head in
      select distinct h
        from unnest(array[v_src_org,
                          case when v_tgt_company is not null
                                    and public.inventory_transfer_company_can_edit(v_tgt_company)
                               then v_tgt_company end]) as h
       where h is not null
       order by h
    loop
      perform pg_advisory_xact_lock_shared(hashtextextended('inventory_counts:' || v_head::text, 0));
    end loop;
    select i.place_id into v_ti_place from public.inventory_items i where i.id = p_target_item;
    perform 1
      from public.inventory_items i
     where i.id = p_item
        or (i.id = p_target_item and v_ti_place is not null
            and public.inventory_transfer_can_edit(v_ti_place))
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

  -- Копии файлов: ровно слоты превью, каждая — одним именем в папке получателя
  -- (243: под его ГОЛОВОЙ — так их пускает политика файлов 241).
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

  v_tgt_company := v_landing;
  select name into v_src_name from public.organizations where id = v.company_id;
  select name into v_tgt_name from public.organizations where id = v_tgt_company;
  select l.id into v_link
    from public.company_links l
   where l.status = 'active'
     and l.company_a = least(v.company_id, v_tgt_company)
     and l.company_b = greatest(v.company_id, v_tgt_company);
  -- Снимок места — полная подпись (243).
  v_place_name := public.inventory_place_label(v_place_id);

  perform set_config('kepwise.inventory_rpc', 'on', true);
  -- Страж «как мяч» (company_transfer_lock, 238) пускает оживление прежней карточки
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
    -- Колонки перечислены явно (см. шапку 238): новая колонка inventory_items не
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
     v.place_id, public.inventory_place_label(v.place_id),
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

-- ═══ 4. Журнал передач: вещи — по видимости вещи (решение 8) ═════════════════
-- Машины — как 237 (член стороны с правом «Автопарка»). Вещи — видна вещь одной из
-- сторон (её место в inventory_visible_place_ids(); RLS вещей действует и в подзапросе).
drop policy if exists "members with module read company transfers" on public.company_transfers;
create policy "members with module read company transfers"
  on public.company_transfers for select to authenticated
  using (
    case kind
      when 'vehicle' then
        (source_org is not null and public.current_user_has_module(source_org, 'fleet'))
        or (target_org is not null and public.current_user_has_module(target_org, 'fleet'))
      else exists (
        select 1 from public.inventory_items i
         where i.id in (company_transfers.source_id, company_transfers.target_id)
           and i.place_id in (select public.inventory_visible_place_ids()))
    end
  );

-- Цепочка для «Прошлой истории» (тело 237): у вещей доступ и id сторон — по видимости
-- вещи стороны, у машин — как было.
create or replace function public.transfer_chain(p_object_key uuid)
returns table (
  id uuid,
  kind text,
  object_key uuid,
  source_org uuid,
  source_id uuid,
  target_org uuid,
  target_id uuid,
  source_name text,
  target_name text,
  transferred_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_mine uuid[];
  v_places uuid[];
begin
  if p_object_key is null or public.verified_uid() is null then
    return;
  end if;
  select coalesce(array_agg(m), '{}'::uuid[]) into v_mine from public.member_org_ids_direct() m;
  select coalesce(array_agg(p), '{}'::uuid[]) into v_places from public.inventory_visible_place_ids() p;
  if not exists (
    select 1 from public.company_transfers t
     where t.object_key = p_object_key
       and case t.kind
             when 'vehicle' then
               (t.source_org is not null and public.current_user_has_module(t.source_org, 'fleet'))
               or (t.target_org is not null and public.current_user_has_module(t.target_org, 'fleet'))
             else exists (select 1 from public.inventory_items i
                           where i.id in (t.source_id, t.target_id) and i.place_id = any (v_places))
           end) then
    return;
  end if;
  return query
    select t.id, t.kind, t.object_key,
           case when s_ok then t.source_org end,
           case when s_ok then t.source_id end,
           case when t_ok then t.target_org end,
           case when t_ok then t.target_id end,
           t.source_name, t.target_name, t.transferred_at
      from public.company_transfers t
      cross join lateral (
        select
          case t.kind
            when 'vehicle' then
              t.source_org is not null and (t.source_org = any (v_mine)
                or public.current_user_has_module(t.source_org, 'fleet'))
            else exists (select 1 from public.inventory_items i
                          where i.id = t.source_id and i.place_id = any (v_places))
          end as s_ok,
          case t.kind
            when 'vehicle' then
              t.target_org is not null and (t.target_org = any (v_mine)
                or public.current_user_has_module(t.target_org, 'fleet'))
            else exists (select 1 from public.inventory_items i
                          where i.id = t.target_id and i.place_id = any (v_places))
          end as t_ok
      ) side
     where t.object_key = p_object_key
     order by t.transferred_at, t.id;
end;
$$;
revoke all on function public.transfer_chain(uuid) from public, anon;
grant execute on function public.transfer_chain(uuid) to authenticated;

-- ═══ 5. Снимки импорта: строки «Инвентаря» — по видимости записи (R16) ═══════
-- Снимок можно показать: место видно; вещь — её текущее место видно, а если вещи уже
-- нет — место из снимка. Проверка — множествами, а не функцией на каждую строку:
-- `inventory_visible_place_ids()` считается один раз на запрос (некоррелированный
-- подзапрос), иначе откат загрузки на 12 тыс. строк упирался в тайм-аут.
-- Вещи нет — спрашиваем служебной функцией: под RLS невидимая живая вещь выглядела бы
-- исчезнувшей, и снимок открылся бы по месту из снимка.
create or replace function public.import_snapshot_item_gone(p_record uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (select 1 from public.inventory_items i where i.id = p_record);
$$;

revoke all on function public.import_snapshot_item_gone(uuid) from public, anon;
grant execute on function public.import_snapshot_item_gone(uuid) to authenticated;

-- Тело 106 + условие по записи для двух таблиц «Инвентаря».
drop policy if exists "import_row_snapshots read" on public.import_row_snapshots;
create policy "import_row_snapshots read" on public.import_row_snapshots
  for select to authenticated
  using (
    exists (
      select 1 from public.import_runs r
       where r.id = run_id
         and public.current_user_is_active_member(r.organization_id)
         and public.can_use_import_sheet(r.organization_id, r.sheet))
    and case table_name
          when 'inventory_places' then
            record_id in (select public.inventory_visible_place_ids())
          when 'inventory_items' then
            record_id in (select i.id from public.inventory_items i
                           where i.place_id in (select public.inventory_visible_place_ids()))
            or ((before ->> 'place_id') in (select v::text from public.inventory_visible_place_ids() v)
                and public.import_snapshot_item_gone(record_id))
          else true
        end
  );

-- Сколько снимков загрузки человек не видит, хотя запись жива (решение 10). NULL —
-- саму загрузку ему не видно (правило политики import_runs read). Живая вещь скрыта,
-- если её место не видно; живое место — если его нет среди видимых.
create or replace function public.import_run_hidden_snapshots(p_run uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if public.verified_uid() is null or not exists (
    select 1 from public.import_runs r
     where r.id = p_run
       and r.organization_id in (select public.member_org_ids())
       and public.can_use_import_sheet(r.organization_id, r.sheet)) then
    return null;
  end if;
  return (
    with visible as materialized (
      select v as id from public.inventory_visible_place_ids() v
    )
    select (
      select count(*)
        from public.import_row_snapshots s
        join public.inventory_items i on i.id = s.record_id
       where s.run_id = p_run
         and s.table_name = 'inventory_items'
         and not exists (select 1 from visible where visible.id = i.place_id))
      + (
      select count(*)
        from public.import_row_snapshots s
        join public.inventory_places p on p.id = s.record_id
       where s.run_id = p_run
         and s.table_name = 'inventory_places'
         and not exists (select 1 from visible where visible.id = p.id))
  )::integer;
end;
$$;

revoke all on function public.import_run_hidden_snapshots(uuid) from public, anon;
grant execute on function public.import_run_hidden_snapshots(uuid) to authenticated;

commit;
