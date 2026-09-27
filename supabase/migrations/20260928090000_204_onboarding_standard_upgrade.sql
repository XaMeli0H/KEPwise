-- 204. Онбординг: колонки на место, переход фирм на стандартный список 172, новые пункты —
-- только для новых приёмов, отметка «машина»/«карта» из акта передачи, атомарная галочка.
--
-- Зачем (решения владельца 28.09):
--
-- 1. КОЛОНКИ ПЕРЕПУТАНЫ У СТАРЫХ ФИРМ. 13.09 (a30078e5) подписи колонок поменялись местами:
--    `field` стал «Административные», `office` — «Операционные». Пункты фирм, заведённых
--    до 172, так и остались в раскладке 125 — Ausweis, сканер и тур видны под
--    «Административными», договоры под «Операционными».
--    ЧИНИМ ТОЛЬКО НЕТРОНУТУЮ РАСКЛАДКУ (migration-guard, B1). С 12.09 фирма сама переносит
--    пункт между колонками (moveOnboardingItem), а с 22.09 колонка решает, КОМУ пункт
--    положен (onboarding_group_roles). Поэтому миграция двигает стандартные пункты фирмы,
--    только если:
--      • каждый её стандартный пункт из набора 125 стоит ровно в колонке 125 (фирма
--        колонки не трогала — значит, ошибка наша, а не её выбор);
--      • у фирмы не настроены должности колонок (иначе перенос молча меняет, кому пункт
--        положен: договоры ушли бы из колонки «только водителям» ко всем или наоборот).
--    Всем остальным — кнопка с предпросмотром (п. 2), где видно, что и куда переедет.
--    Свои пункты фирмы и её названия миграция не трогает никогда.
--
-- 2. ПЕРЕХОД НА СТАНДАРТ 172. 172 сознательно не тронула существующие фирмы (дубли своих
--    пунктов). Теперь:
--    • фирма, у которой список ровно набор 125 — 13 стандартных пунктов в колонках И
--      порядке 125, без своих пунктов, переименований и должностей колонок (З1), —
--      переводится сразу: колонки и порядок стандарта плюс шесть недостающих пунктов;
--    • все остальные переходят кнопкой «Обновить до стандартного списка» в настройках — с
--      предпросмотром и объединением своих пунктов, похожих на новые стандартные
--      (`upgrade_onboarding_to_standard`). Объединение переносит отметки сотрудников со
--      своего ключа на стандартный в той же транзакции; уже стоящую отметку стандартного
--      пункта не перетирает (З3); след — в `audit_log` вместе с названием, ответственным и
--      сроком удалённого своего пункта (З4). Параллельные нажатия (две вкладки)
--      выстраиваются в очередь блокировкой по фирме (З2).
--    Стандарт живёт ОДНОЙ функцией `onboarding_standard_items()`: её читают и эталон новой
--    фирмы, и переход. Зеркало для предпросмотра — `src/lib/personnel/onboarding-standard.ts`,
--    сторож `onboarding-standard.test.ts` сверяет их по тексту этой миграции. Раскладка 125
--    — функция `onboarding_legacy_125_items()`.
--
-- 3. НОВЫЕ ПУНКТЫ — ТОЛЬКО ДЛЯ НОВЫХ ПРИЁМОВ. `onboarding_items.introduced_at` — когда пункт
--    появился в списке фирмы. У пунктов, заведённых до 204, пусто: «был всегда, положен
--    каждому» — прошлое не пересчитываем. У новых строк — now() по умолчанию (переход,
--    восстановление, свой пункт). Правило «кто освобождён» считает приложение
--    (`exemptItemKeys` в onboarding-config.ts): человек, у которого к моменту появления
--    пункта были отмечены ВСЕ прежние положенные ему пункты (отметкой строго раньше),
--    новый пункт не получает — остаётся 100 %, без напоминаний. Фальшивых отметок в
--    `employees.onboarding` не пишем. При объединении стандартный пункт наследует
--    `introduced_at` своего пункта фирмы: для людей это тот же лист, не новый.
--
-- 4. «МАШИНА» И «КАРТА» ИЗ АКТА. Подписанный акт передачи машины сотруднику
--    (`vehicle_handovers.status` → submitted, `to_employee_id`) ставит ему `vehicle`, выдача
--    топливной карты с обеими подписями (`fuel_card_handovers`, issued, подпись водителя и
--    фирмы) — `card`. Значение `{at, by, source:'handover', ref}`:
--      • at — момент акта ISO-временем (З7): у машины `submitted_at`; у карты есть только
--        день (`occurred_on`), и он пишется как 12:00 В ПОЯСЕ ФИРМЫ — полдень держит ту же
--        дату при показе в любом поясе Европы, а при сравнении с появлением пункта день
--        передачи честно считается «серединой дня», а не его первой секундой;
--      • by — кто оформил: у машины `coalesce(verified_uid(), created_by)` (З6), у карты
--        `recorded_by` (его пишет сама сессия);
--      • ref — id строки журнала.
--    Только если пункт ещё не отмечен: ручную отметку кадровика не перетираем. Триггером, а
--    не из действия: путей подписи несколько (передача, замена, возврат с новой выдачей), а
--    у оформившего может не быть права на карточку сотрудника — факт передачи от этого не
--    перестаёт быть фактом.
--    ОТМЕНА (198, у карт) и возврат акта машины в черновик трогают отметку, ТОЛЬКО если её
--    поставила эта же строка (ref совпадает). Тогда отметка переезжает на последнюю
--    неотменённую подписанную передачу этому же человеку, а если такой нет — снимается
--    (З5). Ручную отметку или отметку от другой передачи отмена чужой строки не трогает.
--    Прошлые акты задним числом не размечаем: решение — «при подписании».
--
-- 5. АТОМАРНАЯ ГАЛОЧКА. `setOnboardingItem` читал jsonb, менял ключ в JS и писал целиком —
--    две быстрые галочки подряд затирали друг друга (жалоба владельца 28.09). Теперь
--    `set_onboarding_mark` меняет ОДИН ключ одним UPDATE (`||` / `-`) под блокировкой строки
--    и только если такой пункт есть и включён у фирмы — в том же операторе (З2).
--    security invoker: право на запись — та же политика «employees write», что и раньше.
--
-- Модуль доступа: 'onboarding' (настройка списка, 145) и прежние права карточки (hr|fleet).
--
-- ── Проверка ДО применения (облако): что сделает миграция с каждой фирмой ──────────────
--   verdict: AUTO — переведёт на стандарт сама; FIX_COLUMNS — только поправит колонки
--   (moves — что именно); BUTTON — не тронет, нужна кнопка; STANDARD — уже на стандарте.
--   with l(key, ord, grp) as (values ('id',1,'field'),('scanner',2,'field'),('tour',3,'field'),
--       ('docs',4,'office'),('internship_contract',5,'office'),('training',6,'office'),
--       ('contract',7,'office'),('sublease',8,'office'),('vehicle',9,'office'),('card',10,'office'),
--       ('equipment_instructions',11,'office'),('clothing',12,'office'),('timesheet',13,'office')),
--     s(key, grp) as (values ('internship_contract','field'),('internship_contract_change','field'),
--       ('contract','field'),('contract_change','field'),('personnel_questionnaire','field'),
--       ('briefings','field'),('accommodation_docs','field'),('parenthood_proof','field'),
--       ('id','office'),('scanner','office'),('tour','office'),('docs','office'),('training','office'),
--       ('sublease','office'),('vehicle','office'),('card','office'),('equipment_instructions','office'),
--       ('clothing','office'),('timesheet','office')),
--     o as (
--       select org.id, org.name,
--         (select count(*) from public.onboarding_items i where i.organization_id = org.id) as items,
--         (select count(*) from public.onboarding_items i where i.organization_id = org.id and not i.is_default) as own_items,
--         (select count(*) from public.onboarding_items i where i.organization_id = org.id and i.is_default and i.title <> '') as renamed,
--         (select count(*) from public.onboarding_items i join l on l.key = i.key
--           where i.organization_id = org.id and i.is_default and i.item_group = l.grp and i.sort_order = l.ord) as exact_125,
--         not exists (select 1 from public.onboarding_items i join l on l.key = i.key
--           where i.organization_id = org.id and i.is_default and i.item_group <> l.grp) as layout_125,
--         exists (select 1 from public.onboarding_group_roles g
--           where g.organization_id = org.id and cardinality(g.roles) > 0) as group_roles,
--         (select count(*) from s where not exists (select 1 from public.onboarding_items i
--           where i.organization_id = org.id and i.key = s.key)) as standard_missing,
--         (select string_agg(i.key || ' ' || i.item_group || '→' || s.grp, ', ' order by i.sort_order)
--            from public.onboarding_items i join s on s.key = i.key
--           where i.organization_id = org.id and i.is_default and i.item_group <> s.grp) as moves
--       from public.organizations org)
--   select name, items, own_items, renamed, exact_125, layout_125, group_roles, standard_missing,
--     case
--       when items = 13 and own_items = 0 and renamed = 0 and exact_125 = 13 and not group_roles then 'AUTO'
--       when layout_125 and not group_roles and moves is not null then 'FIX_COLUMNS'
--       when standard_missing = 0 and moves is null then 'STANDARD'
--       else 'BUTTON'
--     end as verdict,
--     moves
--   from o order by verdict, name;
--
-- ── Проверка ПОСЛЕ применения ──────────────────────────────────────────────────────────
--   select
--     (select count(*) from information_schema.columns where table_name = 'onboarding_items'
--        and column_name = 'introduced_at') as introduced_col,                                  -- 1
--     (select count(*) from public.onboarding_standard_items()) as standard_items,              -- 19
--     (select count(*) from public.onboarding_legacy_125_items()) as legacy_items,              -- 13
--     (select count(*) from pg_proc where proname in ('apply_onboarding_standard',
--        'upgrade_onboarding_to_standard','set_onboarding_mark','onboarding_org_untouched_125',
--        'vehicle_handover_onboarding_mark','fuel_card_handover_onboarding_mark')) as fns,      -- 6
--     (select count(*) from pg_trigger where tgname in ('vehicle_handovers_onboarding_mark',
--        'fuel_card_handovers_onboarding_mark')) as triggers,                                   -- 2
--     has_function_privilege('authenticated', 'public.apply_onboarding_standard(uuid,jsonb,uuid)',
--        'EXECUTE') as apply_open,                                                              -- false
--     has_function_privilege('anon', 'public.upgrade_onboarding_to_standard(uuid,jsonb)',
--        'EXECUTE') as anon_upgrade,                                                            -- false
--     has_function_privilege('authenticated', 'public.set_onboarding_mark(uuid,uuid,text,jsonb)',
--        'EXECUTE') as mark_open,                                                               -- true
--     (select count(*) from public.audit_log
--       where action = 'onboarding_upgraded_to_standard') as auto_upgraded,                     -- = числу AUTO
--     (select count(*) from public.audit_log
--       where action = 'onboarding_columns_fixed') as columns_fixed;                            -- = числу FIX_COLUMNS
--   И повторить запрос «ДО»: AUTO и FIX_COLUMNS должны исчезнуть (стать STANDARD / BUTTON).

begin;
set local lock_timeout = '5s';

-- ═══ 3. Когда пункт появился ═══════════════════════════════════════════════════════════
-- Колонка без умолчания при добавлении: у существующих строк остаётся пусто («был всегда»).
-- Умолчание ставим ПОСЛЕ — его получают только новые строки.
alter table public.onboarding_items add column if not exists introduced_at timestamptz;
alter table public.onboarding_items alter column introduced_at set default now();
comment on column public.onboarding_items.introduced_at is
  'Когда пункт появился в списке фирмы (204). Пусто — был до 204, положен каждому. Человек, полностью оформленный к этому моменту (все прежние пункты отмечены раньше), пункт не получает — правило exemptItemKeys в приложении.';

-- ═══ 2. Стандарт и раскладка 125 — функциями ═══════════════════════════════════════════
create or replace function public.onboarding_standard_items()
returns table (key text, ord integer, grp text)
language sql
immutable
set search_path = public
as $$
  values
    -- Административные (field): договоры и кадровые бумаги.
    ('internship_contract', 1, 'field'),
    ('internship_contract_change', 2, 'field'),
    ('contract', 3, 'field'),
    ('contract_change', 4, 'field'),
    ('personnel_questionnaire', 5, 'field'),
    ('briefings', 6, 'field'),
    ('accommodation_docs', 7, 'field'),
    ('parenthood_proof', 8, 'field'),
    -- Операционные (office): пропуск, снаряжение, машина, карта, учёт времени.
    ('id', 9, 'office'),
    ('scanner', 10, 'office'),
    ('tour', 11, 'office'),
    ('docs', 12, 'office'),
    ('training', 13, 'office'),
    ('sublease', 14, 'office'),
    ('vehicle', 15, 'office'),
    ('card', 16, 'office'),
    ('equipment_instructions', 17, 'office'),
    ('clothing', 18, 'office'),
    ('timesheet', 19, 'office')
$$;
comment on function public.onboarding_standard_items() is
  'Стандартный список приёма (172, 19 пунктов): ключ, порядок, колонка. Единственный источник для seed_default_onboarding_items и apply_onboarding_standard (204).';
revoke all on function public.onboarding_standard_items() from public, anon, authenticated;

-- Раскладка набора 125 (колонки — в значениях ДО переворота подписей 13.09).
create or replace function public.onboarding_legacy_125_items()
returns table (key text, ord integer, grp text)
language sql
immutable
set search_path = public
as $$
  values
    ('id', 1, 'field'), ('scanner', 2, 'field'), ('tour', 3, 'field'),
    ('docs', 4, 'office'), ('internship_contract', 5, 'office'),
    ('training', 6, 'office'), ('contract', 7, 'office'),
    ('sublease', 8, 'office'), ('vehicle', 9, 'office'), ('card', 10, 'office'),
    ('equipment_instructions', 11, 'office'), ('clothing', 12, 'office'),
    ('timesheet', 13, 'office')
$$;
comment on function public.onboarding_legacy_125_items() is
  'Раскладка набора 125 (13 пунктов) — по ней 204 узнаёт фирмы, которые колонки не трогали.';
revoke all on function public.onboarding_legacy_125_items() from public, anon, authenticated;

/*
 * Фирма колонки не трогала: каждый её стандартный пункт из набора 125 стоит в колонке 125,
 * и должности колонок не настроены. Только такой фирме миграция вправе чинить колонки сама.
 */
create or replace function public.onboarding_org_untouched_125(p_org uuid)
returns boolean
language sql
stable
set search_path = public
as $$
  select not exists (
           select 1 from public.onboarding_items i
             join public.onboarding_legacy_125_items() l on l.key = i.key
            where i.organization_id = p_org and i.is_default and i.item_group <> l.grp)
     and not exists (
           select 1 from public.onboarding_group_roles g
            where g.organization_id = p_org and cardinality(g.roles) > 0);
$$;
revoke all on function public.onboarding_org_untouched_125(uuid) from public, anon, authenticated;

create or replace function public.seed_default_onboarding_items(p_org uuid)
returns void
language sql
security definer
set search_path to 'public'
as $$
  insert into public.onboarding_items (organization_id, key, sort_order, is_default, item_group)
  select p_org, s.key, s.ord, true, s.grp
    from public.onboarding_standard_items() s
  on conflict (organization_id, key) do nothing;
$$;
comment on function public.seed_default_onboarding_items(uuid) is
  'Эталонный набор — onboarding_standard_items() (172/204). СЛУЖЕБНАЯ: вызывается триггером создания организации и обёрткой restore_default_onboarding_items(). Наружу не открывать — параметр-организация делает её межарендной.';
revoke all on function public.seed_default_onboarding_items(uuid) from public, anon, authenticated;

-- ═══ 2. Переход на стандарт (служебная) ════════════════════════════════════════════════
/*
 * p_merges — [{"from": "<свой ключ>", "to": "<стандартный ключ, которого у фирмы нет>"}].
 * Всё или ничего: неверное объединение отказывает целиком (onboarding_merge_invalid), а не
 * применяет половину. Возвращает, что сделано: added, moved, merged [{from, to, employees}].
 */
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

  -- Недостающие стандартные пункты. introduced_at = now() по умолчанию: для людей,
  -- оформленных полностью, это новый пункт.
  with added as (
    insert into public.onboarding_items (organization_id, key, sort_order, is_default, item_group)
    select p_org, s.key, s.ord, true, s.grp
      from public.onboarding_standard_items() s
    on conflict (organization_id, key) do nothing
    returning key
  )
  select coalesce(array_agg(key), '{}') into v_added from added;

  -- Объединения: отметки со своего ключа — на стандартный, одним UPDATE на ключ. Уже
  -- стоящую отметку стандартного пункта (например, от удалённого когда-то пункта) не
  -- перетираем: она настоящая и старше; свою отметку тогда оставляем в jsonb как есть.
  for m in
    select x ->> 'from' as f, x ->> 'to' as t from jsonb_array_elements(v_merges) x
  loop
    select * into v_own from public.onboarding_items
     where organization_id = p_org and key = m.f and not is_default;
    update public.employees e
       set onboarding = (e.onboarding - m.f) || jsonb_build_object(m.t, e.onboarding -> m.f)
     where e.organization_id = p_org and e.onboarding ? m.f
       and coalesce(e.onboarding -> m.t, 'null'::jsonb) in ('null'::jsonb, 'false'::jsonb, '""'::jsonb);
    get diagnostics v_n = row_count;
    -- Для людей это тот же лист: стандартный пункт наследует время появления своего.
    update public.onboarding_items t
       set introduced_at = v_own.introduced_at
     where t.organization_id = p_org and t.key = m.t;
    delete from public.onboarding_items where id = v_own.id;
    v_merged := v_merged || jsonb_build_array(jsonb_build_object(
      'from', m.f, 'to', m.t, 'employees', v_n,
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
  'Переход фирмы на стандартный список (204): колонки и порядок стандарта, недостающие пункты, объединение своих пунктов с переносом отметок, запись в audit_log. СЛУЖЕБНАЯ — наружу через upgrade_onboarding_to_standard.';
revoke all on function public.apply_onboarding_standard(uuid, jsonb, uuid) from public, anon, authenticated;

-- Кнопка в настройках: право «Чек-лист приёма: изменять» или админ (как 149).
-- `p_org is null` проверяем отдельно: `null not in (…)` даёт null, и без этого отказ не сработал бы.
create or replace function public.upgrade_onboarding_to_standard(p_org uuid, p_merges jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  -- verified_uid(), а не auth.uid(): правило 197 для всех проверок прав.
  if p_org is null or public.verified_uid() is null
     or p_org not in (select public.admin_or_edit_org_ids('onboarding')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return public.apply_onboarding_standard(p_org, p_merges, public.verified_uid());
end;
$$;
revoke all on function public.upgrade_onboarding_to_standard(uuid, jsonb) from public, anon;
grant execute on function public.upgrade_onboarding_to_standard(uuid, jsonb) to authenticated;

-- ═══ 2. Фирмы ровно на наборе 125 — сразу ══════════════════════════════════════════════
-- Ровно 13 строк, все стандартные, без названий, каждая в колонке И на месте 125, без
-- должностей колонок (З1). Идёт ДО починки колонок: после неё раскладка уже не 125.
do $$
declare
  o record;
begin
  for o in
    select org.id
      from public.organizations org
     where (select count(*) from public.onboarding_items i where i.organization_id = org.id) = 13
       and (select count(*) from public.onboarding_items i
              join public.onboarding_legacy_125_items() l
                on l.key = i.key and l.grp = i.item_group and l.ord = i.sort_order
             where i.organization_id = org.id and i.is_default and i.title = '') = 13
       and public.onboarding_org_untouched_125(org.id)
  loop
    perform public.apply_onboarding_standard(o.id, '[]'::jsonb, null);
  end loop;
end $$;

-- ═══ 1. Колонки на место — где раскладку 125 никто не трогал (B1) ══════════════════════
do $$
declare
  o record;
  v_moved text[];
begin
  for o in
    select org.id from public.organizations org
     where public.onboarding_org_untouched_125(org.id)
       and exists (select 1 from public.onboarding_items i
                     join public.onboarding_standard_items() s on s.key = i.key
                    where i.organization_id = org.id and i.is_default and i.item_group <> s.grp)
  loop
    with moved as (
      update public.onboarding_items i
         set item_group = s.grp
        from public.onboarding_standard_items() s
       where i.organization_id = o.id and i.is_default and i.key = s.key and i.item_group <> s.grp
      returning i.key
    )
    select coalesce(array_agg(key), '{}') into v_moved from moved;
    insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
    values (o.id, 'onboarding_items', null, 'onboarding_columns_fixed', null,
            jsonb_build_object('moved', to_jsonb(v_moved), 'auto', true));
  end loop;
end $$;

-- ═══ 5. Одна галочка — один ключ ═══════════════════════════════════════════════════════
create or replace function public.set_onboarding_mark(p_org uuid, p_employee uuid, p_key text, p_mark jsonb)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid;
begin
  update public.employees e
     set onboarding = case
           when p_mark is null or p_mark = 'null'::jsonb then coalesce(e.onboarding, '{}'::jsonb) - p_key
           else coalesce(e.onboarding, '{}'::jsonb) || jsonb_build_object(p_key, p_mark)
         end
   where e.id = p_employee and e.organization_id = p_org
     -- Пункт есть и включён у фирмы — в том же операторе, что и запись: удалённый между
     -- проверкой в действии и записью пункт не оставит в jsonb висячий ключ.
     and exists (select 1 from public.onboarding_items i
                  where i.organization_id = p_org and i.key = p_key and i.is_active)
  returning e.id into v_id;
  -- Ноль строк — отказ политики, чужой сотрудник или пункта нет: приложение скажет «нет прав».
  return v_id is not null;
end;
$$;
comment on function public.set_onboarding_mark(uuid, uuid, text, jsonb) is
  'Отметка пункта приёма: меняет ОДИН ключ employees.onboarding одним UPDATE (204) — быстрые галочки подряд больше не затирают друг друга. security invoker: право — политика employees write. Только по включённому пункту фирмы. null снимает отметку.';
revoke all on function public.set_onboarding_mark(uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.set_onboarding_mark(uuid, uuid, text, jsonb) to authenticated;

-- ═══ 4. Отметка из акта передачи ═══════════════════════════════════════════════════════
create or replace function public.vehicle_handover_onboarding_mark()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev record;
begin
  if new.to_employee_id is not null and new.status = 'submitted'
     and (tg_op = 'INSERT' or old.status is distinct from 'submitted') then
    update public.employees e
       set onboarding = coalesce(e.onboarding, '{}'::jsonb) || jsonb_build_object('vehicle',
             jsonb_build_object('at', coalesce(new.submitted_at, now()),
                                'by', coalesce(public.verified_uid(), new.created_by),
                                'source', 'handover', 'ref', new.id))
     where e.id = new.to_employee_id and e.organization_id = new.organization_id
       and coalesce(e.onboarding -> 'vehicle', 'null'::jsonb) in ('null'::jsonb, 'false'::jsonb, '""'::jsonb);
  elsif tg_op = 'UPDATE' and old.status = 'submitted' and new.status is distinct from 'submitted'
        and old.to_employee_id is not null then
    -- Акт вернулся в черновик (откат ноги замены). Отметка этого акта переезжает на
    -- последний другой подписанный акт этому же человеку, а если его нет — снимается.
    select h.id, h.submitted_at, h.created_by into v_prev
      from public.vehicle_handovers h
     where h.organization_id = old.organization_id and h.to_employee_id = old.to_employee_id
       and h.status = 'submitted' and h.id <> old.id
     order by h.submitted_at desc nulls last, h.created_at desc
     limit 1;
    update public.employees e
       set onboarding = case when v_prev.id is null then e.onboarding - 'vehicle'
             else e.onboarding || jsonb_build_object('vehicle',
               jsonb_build_object('at', v_prev.submitted_at, 'by', v_prev.created_by,
                                  'source', 'handover', 'ref', v_prev.id)) end
     where e.id = old.to_employee_id and e.organization_id = old.organization_id
       and e.onboarding -> 'vehicle' ->> 'source' = 'handover'
       and e.onboarding -> 'vehicle' ->> 'ref' = old.id::text;
  end if;
  return null;
end;
$$;
revoke all on function public.vehicle_handover_onboarding_mark() from public, anon, authenticated;

drop trigger if exists vehicle_handovers_onboarding_mark on public.vehicle_handovers;
create trigger vehicle_handovers_onboarding_mark
  after insert or update of status on public.vehicle_handovers
  for each row execute function public.vehicle_handover_onboarding_mark();

create or replace function public.fuel_card_handover_onboarding_mark()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tz text;
  v_prev record;
begin
  select coalesce(nullif(o.timezone, ''), 'Europe/Berlin') into v_tz
    from public.organizations o where o.id = new.organization_id;
  v_tz := coalesce(v_tz, 'Europe/Berlin');
  if tg_op = 'INSERT' then
    -- Выдача под обе подписи. Системные строки (заведение карты с держателем) без подписей
    -- — не акт, отметку не ставят.
    if new.action = 'issued' and new.employee_id is not null and new.voided_at is null
       and new.signature_path is not null and new.company_signature_path is not null then
      update public.employees e
         set onboarding = coalesce(e.onboarding, '{}'::jsonb) || jsonb_build_object('card',
               jsonb_build_object('at', (new.occurred_on + time '12:00') at time zone v_tz,
                                  'by', new.recorded_by, 'source', 'handover', 'ref', new.id))
       where e.id = new.employee_id and e.organization_id = new.organization_id
         and coalesce(e.onboarding -> 'card', 'null'::jsonb) in ('null'::jsonb, 'false'::jsonb, '""'::jsonb);
    end if;
  elsif old.voided_at is null and new.voided_at is not null and new.action = 'issued'
        and new.employee_id is not null then
    -- Отмена (198): отметка ЭТОЙ передачи переезжает на последнюю неотменённую подписанную
    -- выдачу этому же человеку, а если её нет — снимается. Чужие отметки не трогаем.
    select h.id, h.occurred_on, h.recorded_by into v_prev
      from public.fuel_card_handovers h
     where h.organization_id = new.organization_id and h.employee_id = new.employee_id
       and h.action = 'issued' and h.voided_at is null and h.id <> new.id
       and h.signature_path is not null and h.company_signature_path is not null
     order by h.occurred_on desc, h.created_at desc
     limit 1;
    update public.employees e
       set onboarding = case when v_prev.id is null then e.onboarding - 'card'
             else e.onboarding || jsonb_build_object('card',
               jsonb_build_object('at', (v_prev.occurred_on + time '12:00') at time zone v_tz,
                                  'by', v_prev.recorded_by, 'source', 'handover', 'ref', v_prev.id)) end
     where e.id = new.employee_id and e.organization_id = new.organization_id
       and e.onboarding -> 'card' ->> 'source' = 'handover'
       and e.onboarding -> 'card' ->> 'ref' = new.id::text;
  end if;
  return null;
end;
$$;
revoke all on function public.fuel_card_handover_onboarding_mark() from public, anon, authenticated;

drop trigger if exists fuel_card_handovers_onboarding_mark on public.fuel_card_handovers;
create trigger fuel_card_handovers_onboarding_mark
  after insert or update of voided_at on public.fuel_card_handovers
  for each row execute function public.fuel_card_handover_onboarding_mark();

commit;
