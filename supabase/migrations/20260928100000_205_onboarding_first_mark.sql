-- 205. Онбординг: время ПЕРВОЙ отметки пункта не теряется при снятии и повторной галочке;
-- восстановленный стандартный пункт сохраняет прежнюю дату появления; объединение своих
-- пунктов оставляет в журнале список людей, чьи отметки переехали.
--
-- Зачем (прогон 28.09 и решения владельца 28.09):
--
-- 1. ОСВОБОЖДЕНИЕ ПРОПАДАЛО ОТ ПОВТОРНОЙ ГАЛОЧКИ (дефект 3). Правило 204 «новые пункты —
--    только для новых приёмов» (`exemptItemKeys`) решает по времени отметок: человек
--    освобождён от пункта, появившегося в момент T, если все прежние пункты отмечены
--    раньше T. Время бралось из ТЕКУЩЕЙ отметки, а снятая и снова поставленная галочка
--    (или акт передачи, откатанный и подписанный заново) пишет отметку «сейчас» — и
--    оформленный год назад человек падал со 100 % до 60–70 %, в ленте появлялось
--    «не закрыто N».
--    Решение — отдельная колонка `employees.onboarding_first_marks` (ключ пункта → время
--    первой отметки, JSON null — отметка без даты, старше любого пункта). Её ведёт только
--    триггер: при любой правке `onboarding` он запоминает время отметки, которой ещё нет
--    в колонке — и из НОВОГО значения (поставили), и из СТАРОГО (сняли: иначе отметка,
--    стоявшая до 205, при снятии пропала бы без следа). Уже запомненное не перезаписывается.
--    Так покрыты все пути разом: галочка (`set_onboarding_mark`), акты машины и карты и их
--    откаты (204), объединение пунктов, импорт — без правки каждой функции.
--    Почему не «надгробие» в самом `onboarding`: его значения читают прогресс, карточка
--    («кто · когда» по всем ключам), лента, выгрузки, витрины ассистента — любое непустое
--    значение там считается «сделано». Отдельную колонку читает одно правило освобождения.
--    Время первой отметки учитывается, только пока пункт ОТМЕЧЕН сейчас: снятая галочка —
--    пункт не сделан, человек не оформлен (приложение, `exemptItemKeys`).
--    Обезличивание (ст. 17 DSGVO, `archive_reason = 'DSGVO Art. 17'`, см. erasure.ts)
--    очищает колонку вместе с `onboarding`.
--    Прошлое не пересчитываем: у отметок, которых с 205 никто не трогал, колонка пуста, и
--    приложение берёт время текущей отметки — для нетронутых это и есть первое время.
--
-- 2. ВОССТАНОВЛЕННЫЙ ПУНКТ — С ПРЕЖНЕЙ ДАТОЙ (решение владельца 28.09: «Сохранять прежнюю
--    дату»). Удалённый и возвращённый кнопкой «Обновить до стандартного списка» пункт
--    получал introduced_at = now() и считался НОВЫМ — ветераны, которые его так и не
--    прошли, освобождались от него. Теперь:
--      • удаление пункта пишет в `audit_log` (`onboarding_item_deleted`) его ключ, название,
--        колонку и introduced_at — триггером, какой бы путь ни удалял;
--      • при возврате стандартного пункта introduced_at берётся по порядку:
--          а) из последней записи об удалении этого ключа у фирмы;
--          б) ключ из набора 125 — пусто («был всегда, положен каждому»);
--          в) ключ, добавленный переходом 204, — время того перехода фирмы;
--          г) у кого-то из сотрудников фирмы есть отметка по ключу — пусто: пункт у фирмы
--             был ещё до 204, когда даты появления не велось;
--          д) фирма заведена после 172 (стандарт из 19 пунктов с рождения) — пусто: ключа нет,
--             значит, его удалили до 205, когда удаление не журналировалось (migration-guard);
--          е) иначе — now(): пункта у фирмы не было никогда, для людей он новый.
--      Функция `onboarding_restored_introduced_at`; её зовут переход (`apply_onboarding_
--      standard`) и старая обёртка `restore_default_onboarding_items`.
--
-- 3. ОБЪЕДИНЕНИЕ НЕОБРАТИМО — ОСТАВЛЯЕМ СЛЕД ДЛЯ РУЧНОЙ ПРАВКИ (дефект 10). Объединение
--    переносит отметки со своего ключа на стандартный и удаляет свой пункт; кнопки «назад»
--    нет. Запись `onboarding_upgraded_to_standard` теперь хранит в каждом объединении
--    `employee_ids` — у кого отметки переехали, чтобы ошибочное объединение можно было
--    исправить руками. Возврат функции — то же самое (приложение показывает пары
--    «свой → стандартный»).
--
-- Модуль доступа: без изменений (`onboarding` для настройки, hr|fleet для карточки).
-- Колонку `onboarding_first_marks` пишет только триггер: значение, присланное запросом,
-- отбрасывается (начинаем от старого значения строки).
--
-- ── Проверка ДО применения (облако) ────────────────────────────────────────────────────
--   select
--     (select count(*) from information_schema.columns where table_schema = 'public'
--        and table_name = 'employees' and column_name = 'onboarding_first_marks') as first_col,  -- 0
--     (select count(*) from public.audit_log where action = 'onboarding_upgraded_to_standard') as upgrades,
--     (select count(*) from public.onboarding_items where introduced_at is not null) as dated_items;
--
-- ── Проверка ПОСЛЕ применения ──────────────────────────────────────────────────────────
--   select
--     (select count(*) from information_schema.columns where table_schema = 'public'
--        and table_name = 'employees' and column_name = 'onboarding_first_marks') as first_col,  -- 1
--     (select count(*) from pg_trigger where tgname in ('employees_onboarding_first_marks',
--        'onboarding_items_log_delete')) as triggers,                                         -- 2
--     (select count(*) from pg_proc where proname in ('onboarding_restored_introduced_at',
--        'employees_onboarding_first_marks','onboarding_items_log_delete',
--        'onboarding_mark_first_value')) as fns,                                              -- 4
--     has_function_privilege('authenticated',
--        'public.onboarding_restored_introduced_at(uuid,text)', 'EXECUTE') as restored_open,   -- false
--     has_function_privilege('authenticated',
--        'public.onboarding_mark_first_value(jsonb)', 'EXECUTE') as first_value_open,          -- true
--     (select count(*) from public.employees
--       where onboarding_first_marks <> '{}'::jsonb) as with_first;                            -- 0 сразу после
--   Отметки ПОД ОБЫЧНЫМ КАДРОВИКОМ (не админом базы): снять и поставить галочку старому пункту у
--   оформленного человека — галочка сохраняется без ошибки, в
--   onboarding_first_marks появится ключ с прежним временем, процент в карточке — 100 %.

begin;
set local lock_timeout = '5s';

-- ═══ 1. Время первой отметки ═══════════════════════════════════════════════════════════
alter table public.employees
  add column if not exists onboarding_first_marks jsonb not null default '{}'::jsonb;
comment on column public.employees.onboarding_first_marks is
  'Ключ пункта приёма → время ПЕРВОЙ отметки (ISO; JSON null — отметка без даты). Ведёт только триггер employees_onboarding_first_marks (205); читает правило освобождения exemptItemKeys. Отметкой не является: сделано ли — решает onboarding.';

/*
 * Что запомнить из значения отметки: null (SQL) — пункт не сделан (ключа нет, null,
 * false, "", 0 — как `!value` в приложении); иначе jsonb — время отметки строкой или JSON
 * null для отметки без даты (`true`, объект без at).
 */
create or replace function public.onboarding_mark_first_value(v jsonb)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select case
    when v is null or v in ('null'::jsonb, 'false'::jsonb, '""'::jsonb, '0'::jsonb) then null
    when jsonb_typeof(v) = 'string' then v
    when jsonb_typeof(v) = 'object' and jsonb_typeof(v -> 'at') = 'string' then v -> 'at'
    else 'null'::jsonb
  end;
$$;
revoke all on function public.onboarding_mark_first_value(jsonb) from public, anon;
-- Триггер ниже работает с правами того, кто пишет строку (галочка идёт через security invoker
-- `set_onboarding_mark`), а право на вложенный вызов проверяется при каждом срабатывании:
-- без этого гранта любая галочка кадровика падала бы «permission denied» (migration-guard).
-- Функция чистая — данных не читает, межарендности в ней нет.
grant execute on function public.onboarding_mark_first_value(jsonb) to authenticated;

create or replace function public.employees_onboarding_first_marks()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_first jsonb;
  v_val jsonb;
  r record;
begin
  -- Обезличивание (erasure.ts, DSGVO_DELETED_REASON): следа отметок не остаётся.
  if new.archive_reason is not distinct from 'DSGVO Art. 17' then
    new.onboarding_first_marks := '{}'::jsonb;
    return new;
  end if;
  -- Колонку ведёт только триггер: присланное запросом значение не принимаем.
  v_first := case when tg_op = 'UPDATE' then coalesce(old.onboarding_first_marks, '{}'::jsonb)
                  else '{}'::jsonb end;
  if tg_op = 'UPDATE' and new.onboarding is not distinct from old.onboarding then
    new.onboarding_first_marks := v_first;
    return new;
  end if;
  -- Сначала старое значение (снятие галочки, откат акта), потом новое: у ключа, которого
  -- ещё нет в колонке, первым считается то, что стояло раньше.
  if tg_op = 'UPDATE' and jsonb_typeof(old.onboarding) = 'object' then
    for r in select key, value from jsonb_each(old.onboarding) loop
      v_val := public.onboarding_mark_first_value(r.value);
      if v_val is not null and not v_first ? r.key then
        v_first := v_first || jsonb_build_object(r.key, v_val);
      end if;
    end loop;
  end if;
  if jsonb_typeof(new.onboarding) = 'object' then
    for r in select key, value from jsonb_each(new.onboarding) loop
      v_val := public.onboarding_mark_first_value(r.value);
      if v_val is not null and not v_first ? r.key then
        v_first := v_first || jsonb_build_object(r.key, v_val);
      end if;
    end loop;
  end if;
  new.onboarding_first_marks := v_first;
  return new;
end;
$$;
revoke all on function public.employees_onboarding_first_marks() from public, anon, authenticated;

drop trigger if exists employees_onboarding_first_marks on public.employees;
create trigger employees_onboarding_first_marks
  before insert or update on public.employees
  for each row execute function public.employees_onboarding_first_marks();

-- ═══ 2. Удаление пункта — в журнал, с датой появления ══════════════════════════════════
create or replace function public.onboarding_items_log_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Удаление организации каскадом: писать в журнал фирмы, которой уже нет, нельзя (FK).
  if not exists (select 1 from public.organizations o where o.id = old.organization_id) then
    return null;
  end if;
  insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
  values (old.organization_id, 'onboarding_items', old.id, 'onboarding_item_deleted',
          public.verified_uid(),
          jsonb_build_object('key', old.key, 'title', old.title, 'is_default', old.is_default,
                             'item_group', old.item_group, 'introduced_at', old.introduced_at));
  return null;
end;
$$;
revoke all on function public.onboarding_items_log_delete() from public, anon, authenticated;

drop trigger if exists onboarding_items_log_delete on public.onboarding_items;
create trigger onboarding_items_log_delete
  after delete on public.onboarding_items
  for each row execute function public.onboarding_items_log_delete();

/*
 * Дата появления для стандартного пункта, который вставляется фирме (переход, возврат).
 * Порядок — в шапке (п. 2). Для ключа, который у фирмы уже есть, значение не нужно
 * (вставка идёт `on conflict do nothing`).
 */
create or replace function public.onboarding_restored_introduced_at(p_org uuid, p_key text)
returns timestamptz
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_payload jsonb;
  v_upgraded timestamptz;
begin
  -- а) Прежняя дата из записи об удалении.
  select a.payload into v_payload
    from public.audit_log a
   where a.organization_id = p_org and a.action = 'onboarding_item_deleted'
     and a.payload ->> 'key' = p_key and a.payload ? 'introduced_at'
   order by a.created_at desc
   limit 1;
  if found then
    return (v_payload ->> 'introduced_at')::timestamptz;
  end if;
  -- б) Набор 125 — был всегда.
  if exists (select 1 from public.onboarding_legacy_125_items() l where l.key = p_key) then
    return null;
  end if;
  -- в) Добавлен переходом 204 — время перехода фирмы.
  select min(a.created_at) into v_upgraded
    from public.audit_log a
   where a.organization_id = p_org and a.action = 'onboarding_upgraded_to_standard'
     and a.payload -> 'added' ? p_key;
  if v_upgraded is not null then
    return v_upgraded;
  end if;
  -- г) Отметки по ключу есть — пункт был у фирмы до 204.
  if exists (select 1 from public.employees e
              where e.organization_id = p_org and e.onboarding ? p_key) then
    return null;
  end if;
  -- д) Фирма заведена уже со стандартом 172 (все 19 пунктов с рождения): раз ключа у неё нет,
  --    его удалили до 205, когда удаление не журналировалось, — пункт был, дата пустая.
  if exists (select 1 from public.organizations o
              where o.id = p_org and o.created_at >= timestamptz '2026-09-22 13:00:00+02') then
    return null;
  end if;
  -- е) Пункта не было никогда.
  return now();
end;
$$;
comment on function public.onboarding_restored_introduced_at(uuid, text) is
  'Дата появления стандартного пункта при вставке фирме (205): прежняя из журнала удаления, пусто для набора 125, время перехода 204, пусто для пунктов с отметками и для фирм, заведённых со стандартом 172, иначе now(). СЛУЖЕБНАЯ.';
revoke all on function public.onboarding_restored_introduced_at(uuid, text) from public, anon, authenticated;

-- ═══ 2–3. Переход на стандарт: прежняя дата у возвращённых, люди в журнале объединения ══
create or replace function public.apply_onboarding_standard(p_org uuid, p_merges jsonb, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_merges jsonb := coalesce(p_merges, '[]'::jsonb);
  v_added text[];
  v_moved text[];
  v_merged jsonb := '[]'::jsonb;
  v_n integer;
  v_ids uuid[];
  v_own public.onboarding_items%rowtype;
  m record;
begin
  if p_org is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Две вкладки или двойное нажатие: второй переход ждёт первый и видит его результат
  -- (объединение с уже удалённым своим пунктом тогда честно откажет).
  perform pg_advisory_xact_lock(hashtext('onboarding:' || p_org::text));

  if jsonb_typeof(v_merges) <> 'array' then
    raise exception 'onboarding_merge_invalid' using errcode = '22023';
  end if;

  -- Проверка объединений ДО любых правок.
  for m in
    select x ->> 'from' as f, x ->> 'to' as t from jsonb_array_elements(v_merges) x
  loop
    if m.f is null or m.t is null
       or not exists (select 1 from public.onboarding_items i
                       where i.organization_id = p_org and i.key = m.f and not i.is_default)
       or not exists (select 1 from public.onboarding_standard_items() s where s.key = m.t)
       or exists (select 1 from public.onboarding_items i
                   where i.organization_id = p_org and i.key = m.t) then
      raise exception 'onboarding_merge_invalid' using errcode = '22023';
    end if;
  end loop;
  if (select count(distinct x ->> 'from') <> count(*) or count(distinct x ->> 'to') <> count(*)
        from jsonb_array_elements(v_merges) x) then
    raise exception 'onboarding_merge_invalid' using errcode = '22023';
  end if;

  -- Колонка стандарта у стандартных пунктов (название фирмы не трогаем).
  with moved as (
    update public.onboarding_items i
       set item_group = s.grp
      from public.onboarding_standard_items() s
     where i.organization_id = p_org and i.is_default and i.key = s.key and i.item_group <> s.grp
    returning i.key
  )
  select coalesce(array_agg(key), '{}') into v_moved from moved;

  -- Недостающие стандартные пункты. Дата появления (205): у возвращённого — прежняя,
  -- у пункта, которого у фирмы не было никогда, — сейчас (для оформленных это новый пункт).
  with added as (
    insert into public.onboarding_items (organization_id, key, sort_order, is_default, item_group, introduced_at)
    select p_org, s.key, s.ord, true, s.grp, public.onboarding_restored_introduced_at(p_org, s.key)
      from public.onboarding_standard_items() s
     where not exists (select 1 from public.onboarding_items i
                        where i.organization_id = p_org and i.key = s.key)
    on conflict (organization_id, key) do nothing
    returning key
  )
  select coalesce(array_agg(key), '{}') into v_added from added;

  -- Объединения: отметки со своего ключа — на стандартный, одним UPDATE на ключ. Уже
  -- стоящую отметку стандартного пункта (например, от удалённого когда-то пункта) не
  -- перетираем: она настоящая и старше; свою отметку тогда оставляем в jsonb как есть.
  -- Кнопки «назад» у объединения нет — в журнал идут id людей, чьи отметки переехали (205).
  for m in
    select x ->> 'from' as f, x ->> 'to' as t from jsonb_array_elements(v_merges) x
  loop
    select * into v_own from public.onboarding_items
     where organization_id = p_org and key = m.f and not is_default;
    with upd as (
      update public.employees e
         set onboarding = (e.onboarding - m.f) || jsonb_build_object(m.t, e.onboarding -> m.f)
       where e.organization_id = p_org and e.onboarding ? m.f
         and coalesce(e.onboarding -> m.t, 'null'::jsonb) in ('null'::jsonb, 'false'::jsonb, '""'::jsonb)
      returning e.id
    )
    select coalesce(array_agg(id order by id), '{}'), count(*) into v_ids, v_n from upd;
    -- Для людей это тот же лист: стандартный пункт наследует время появления своего.
    update public.onboarding_items t
       set introduced_at = v_own.introduced_at
     where t.organization_id = p_org and t.key = m.t;
    delete from public.onboarding_items where id = v_own.id;
    v_merged := v_merged || jsonb_build_array(jsonb_build_object(
      'from', m.f, 'to', m.t, 'employees', v_n, 'employee_ids', to_jsonb(v_ids),
      'title', v_own.title, 'item_group', v_own.item_group,
      'responsible_member_id', v_own.responsible_member_id, 'due_days', v_own.due_days,
      'introduced_at', v_own.introduced_at));
  end loop;

  -- Порядок: стандартные — по стандарту, свои — следом, в прежнем порядке между собой.
  update public.onboarding_items i
     set sort_order = s.ord
    from public.onboarding_standard_items() s
   where i.organization_id = p_org and i.is_default and i.key = s.key and i.sort_order <> s.ord;
  update public.onboarding_items i
     set sort_order = 100 + r.rn
    from (
      select id, row_number() over (order by sort_order, created_at, id) as rn
        from public.onboarding_items
       where organization_id = p_org and not is_default
    ) r
   where i.id = r.id and i.sort_order <> 100 + r.rn;

  insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
  values (p_org, 'onboarding_items', null, 'onboarding_upgraded_to_standard', p_actor,
          jsonb_build_object('added', to_jsonb(v_added), 'moved', to_jsonb(v_moved),
                             'merged', v_merged, 'auto', p_actor is null));

  return jsonb_build_object('added', to_jsonb(v_added), 'moved', to_jsonb(v_moved), 'merged', v_merged);
end;
$$;
comment on function public.apply_onboarding_standard(uuid, jsonb, uuid) is
  'Переход фирмы на стандартный список (204/205): колонки и порядок стандарта, недостающие пункты (возвращённые — с прежней датой появления), объединение своих пунктов с переносом отметок, запись в audit_log с id людей, чьи отметки переехали. СЛУЖЕБНАЯ — наружу через upgrade_onboarding_to_standard.';
revoke all on function public.apply_onboarding_standard(uuid, jsonb, uuid) from public, anon, authenticated;

-- Старая обёртка «Вернуть исходный набор» (149): интерфейс её больше не зовёт, но право на
-- вызов у неё есть — возвращённые пункты и здесь получают прежнюю дату, а не now().
create or replace function public.restore_default_onboarding_items(p_org uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_org is null or p_org not in (select public.admin_or_edit_org_ids('onboarding')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('onboarding:' || p_org::text));
  insert into public.onboarding_items (organization_id, key, sort_order, is_default, item_group, introduced_at)
  select p_org, s.key, s.ord, true, s.grp, public.onboarding_restored_introduced_at(p_org, s.key)
    from public.onboarding_standard_items() s
   where not exists (select 1 from public.onboarding_items i
                      where i.organization_id = p_org and i.key = s.key)
  on conflict (organization_id, key) do nothing;
end;
$$;
revoke all on function public.restore_default_onboarding_items(uuid) from public, anon;
grant execute on function public.restore_default_onboarding_items(uuid) to authenticated;

commit;
