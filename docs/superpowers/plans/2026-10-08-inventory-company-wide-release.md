# Выпуск «Инвентарь — один на фирму» (240–243): порядок применения в облаке

Спек: `docs/superpowers/specs/2026-10-08-inventory-company-wide-design.md`, план:
`docs/superpowers/plans/2026-10-08-inventory-company-wide.md`. Облако сейчас «по 233»
(`supabase/CLOUD.md`, v0.64.0 «Рабочее время: только часы»).

Миграции применяет владелец сам — в Supabase Dashboard → SQL Editor, полным текстом файла.
Код ветки зависит от всех четырёх файлов: пушить в `main` только после того, как применены
все четыре и `npm run qa:cloud` записал это в `supabase/CLOUD.md` (иначе pre-push и хук
пуш не пустят — и правильно: между 240 и 243 приложение на проде сломано).

## Окно

- **Одно дневное окно** на все четыре файла подряд и пуш сразу после. Между файлами
  приложение работает частично (после 240 функции 224 отказывают на депо, после 241 —
  пересчёт и передачи ещё старые), поэтому не растягивать на несколько дней.
- **Не рядом с 03:00 по Берлину**: в это время ночной сброс демо (`/api/platform/demo-reset`,
  крон 01:00 и 02:00 UTC) удаляет и заново заводит демо-фирмы — с новыми триггерами мест и
  удалением депо он должен встретиться уже с готовой схемой и новым кодом.
- Лучше в будни днём, когда никто не ведёт пересчёт: 240 аннулирует открытые пересчёты.

## Порядок

1. **Предпроверка (только чтение)** — запрос ниже, ДО 240. Ответ сохранить: из него берётся
   число открытых пересчётов, которые 240 аннулирует, и список депо, которые потом нельзя
   будет удалить. Если первая колонка «240 уже применена?» = true — запрос опоздал, дальше
   не идти, разобраться.
2. **240** — `supabase/migrations/20261008130000_240_inventory_company_wide.sql` целиком.
   Сразу — запрос «Проверка (после применения)» из конца файла: `cols` 4, `head_only` 8,
   `org_trg` true, `orgs_without_place` 0, `depot_rows` 0, `open_counts` 0,
   `annulled_logged` = сумма «открыто (240 аннулирует)» из предпроверки, `vis` true, `mv`
   false, `loc_ins` false, `kind_upd` false, `del_args` `p_org uuid`, `del_inv` true.
3. **241** — `20261008131000_241_inventory_company_functions.sql`; проверка из конца файла
   (`old_gone` true, `reloc` true, `reloc_anon` false, `req_auth` false, `mv_service` false,
   `write_by_place` true, `per_location` true, `file_policies` 2, `restrictive_new` true,
   `places_r8` true).
4. **242** — `20261008132000_242_inventory_company_counts.sql`; проверка из конца файла
   (`fns` 8, `leader` true, `leader_anon` false, `req` false, `start_wide` true,
   `start_places` true, `relocate_lock` true, `count_trgs` 3, `restore_lock` true,
   `sig_policies` 4, `sig_read` true).
5. **243** — `20261008133000_243_inventory_company_transfers.sql`; проверка из шапки файла
   (`fns` 4, `preview_243` true, `transfer_lock` true, `chain_243` true, `transfers_read`
   true, `snapshots_read` true, `hidden_fn` true, `hidden_anon` false, `can_edit_open` false,
   `anon_preview` false).
6. **Общая проверка после всех четырёх** — запрос ниже; ожидаемые значения в комментариях.
7. **`npm run qa:cloud`** → выполнить запрос из буфера в SQL Editor → `pbpaste | npm run
   qa:cloud`: `supabase/CLOUD.md` должен сказать «по 243».
8. **Пуш** (через `/ship`: заметка «Что нового» и версия выбираются в момент слияния, R17),
   затем `/prod-check`.

**Никогда не применять 240 или 241 повторно после более поздних файлов.** Они переопределяют
функции и политики, которые 242–243 уже заменили своими, и тихо вернули бы старые тела.
Повтор 240 безопасен только пока 241–243 не применены (шаг аннулирования трогает лишь
старые пересчёты, `company_wide = false`). Если файл упал посередине — транзакция
откатилась целиком: исправить причину и применить тот же файл ещё раз.

## Предпроверка (до 240, только чтение)

```sql
-- Прод ДО миграции 240 «Инвентарь — один на фирму» (спек 2026-10-08, § 8 «Выпуск»).
-- Только чтение. Выполнить в Supabase Dashboard → SQL Editor ДО применения 240,
-- ответ (таблицу) прислать в чат. Ничего не меняет.
--
-- Одна строка на фирму (головная организация) + её депо. Что смотрим:
--   локаций            — головная + депо;
--   вещей ...          — всего / действующих / пропавших / списанных; сколько из них в депо
--                        (240 переносит их на голову; place_id не меняется);
--   мест ...           — всего / в архиве; сколько в депо (станут комнатами своей локации);
--   одинаковые имена   — имена мест, повторяющиеся в разных локациях одной фирмы
--                        («Склад» в Potsdam и Berlin): после 240 это нормально, это просто подсказка,
--                        что в выборе мест появится приставка локации;
--   открытые пересчёты — 240 их АННУЛИРУЕТ (решение 7) — список: локация, №, название, статус;
--   закрытых в депо    — старые пересчёты остаются на своей локации (не переносятся);
--   депо с инвентарём  — депо, которые после 240 нельзя будет удалить (depot_has_inventory):
--                        имя депо: вещей / пересчётов / файлов;
--   файлов в депо      — фото/чеки вещей (documents/<депо>/inventory/…) и подписи пересчётов
--                        (signatures/<депо>/inventur/…) — остаются на месте;
--   импортов за 30 дн. — загрузки инвентаря, которые ещё можно откатить (после 240 откат ищет по фирме).
-- Первая колонка «240 уже применена?» — если true, запрос опоздал (колонка kind уже есть).

with
org as (
  select o.id, o.name, o.is_demo, coalesce(o.parent_id, o.id) as head_id, o.parent_id is not null as is_depot
  from public.organizations o
),
items as (
  select org.head_id,
         count(*)                                              as items_total,
         count(*) filter (where i.status = 'active')           as items_active,
         count(*) filter (where i.status = 'missing')          as items_missing,
         count(*) filter (where i.status = 'disposed')         as items_disposed,
         count(*) filter (where org.is_depot)                  as items_in_depots
  from public.inventory_items i
  join org on org.id = i.organization_id
  group by org.head_id
),
places as (
  select org.head_id,
         count(*)                                              as places_total,
         count(*) filter (where p.archived_at is not null)     as places_archived,
         count(*) filter (where org.is_depot)                  as places_in_depots
  from public.inventory_places p
  join org on org.id = p.organization_id
  group by org.head_id
),
dup_names as (
  select head_id, string_agg(distinct nm, ', ' order by nm) as same_names
  from (
    select org.head_id, lower(btrim(p.name)) as nm
    from public.inventory_places p
    join org on org.id = p.organization_id
    where p.archived_at is null
    group by org.head_id, lower(btrim(p.name))
    having count(distinct p.organization_id) > 1
  ) d
  group by head_id
),
counts as (
  select org.head_id,
         count(*) filter (where c.status in ('counting', 'review'))                 as counts_open,
         string_agg(format('%s №%s «%s» (%s)', org.name, c.count_no, c.title, c.status), '; '
                    order by c.count_no) filter (where c.status in ('counting', 'review')) as open_list,
         count(*) filter (where c.status = 'closed')                                as counts_closed,
         count(*) filter (where c.status = 'closed' and org.is_depot)               as counts_closed_in_depots,
         count(*) filter (where c.status = 'annulled')                              as counts_annulled
  from public.inventory_counts c
  join org on org.id = c.organization_id
  group by org.head_id
),
files as (
  select org.head_id,
         count(*) filter (where s.bucket_id = 'documents' and (storage.foldername(s.name))[2] = 'inventory') as item_files,
         count(*) filter (where s.bucket_id = 'documents' and (storage.foldername(s.name))[2] = 'inventory' and org.is_depot) as item_files_in_depots,
         count(*) filter (where s.bucket_id = 'signatures' and (storage.foldername(s.name))[2] = 'inventur') as count_signature_files,
         count(*) filter (where s.bucket_id = 'signatures' and (storage.foldername(s.name))[2] = 'inventur' and org.is_depot) as count_signature_files_in_depots
  from storage.objects s
  join org on org.id::text = (storage.foldername(s.name))[1]
  where s.bucket_id in ('documents', 'signatures')
  group by org.head_id
),
depot_traces as (
  select d.head_id,
         string_agg(format('%s: вещей %s / пересчётов %s / файлов %s', d.name, d.n_items, d.n_counts, d.n_files), '; '
                    order by d.name) as depots_with_inventory
  from (
    select org.head_id, org.name,
           (select count(*) from public.inventory_items i where i.organization_id = org.id) as n_items,
           (select count(*) from public.inventory_counts c where c.organization_id = org.id) as n_counts,
           (select count(*) from storage.objects s
             where s.bucket_id in ('documents', 'signatures')
               and (storage.foldername(s.name))[1] = org.id::text
               and (storage.foldername(s.name))[2] in ('inventory', 'inventur')) as n_files
    from org
    where org.is_depot
  ) d
  where d.n_items + d.n_counts + d.n_files > 0
  group by d.head_id
),
imports as (
  select org.head_id,
         count(*) as inventory_imports_30d_not_rolled_back
  from public.import_runs r
  join org on org.id = r.organization_id
  where r.sheet = 'inventory'
    and r.rolled_back_at is null
    and r.created_at > now() - interval '30 days'
  group by org.head_id
),
locations as (
  select head_id, count(*) as locations
  from org
  group by head_id
)
select
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'inventory_places' and column_name = 'kind')
                                                   as "240 уже применена?",
  h.name                                           as "фирма",
  h.is_demo                                        as "демо",
  l.locations                                      as "локаций",
  coalesce(i.items_total, 0)                       as "вещей",
  coalesce(i.items_active, 0)                      as "действ.",
  coalesce(i.items_missing, 0)                     as "пропало",
  coalesce(i.items_disposed, 0)                    as "списано",
  coalesce(i.items_in_depots, 0)                   as "вещей в депо",
  coalesce(p.places_total, 0)                      as "мест",
  coalesce(p.places_archived, 0)                   as "мест в архиве",
  coalesce(p.places_in_depots, 0)                  as "мест в депо",
  dn.same_names                                    as "одинаковые имена мест",
  coalesce(c.counts_open, 0)                       as "открыто (240 аннулирует)",
  c.open_list                                      as "какие открыты",
  coalesce(c.counts_closed, 0)                     as "закрытых",
  coalesce(c.counts_closed_in_depots, 0)           as "закрытых в депо",
  coalesce(c.counts_annulled, 0)                   as "аннулированных",
  coalesce(f.item_files, 0)                        as "файлов вещей",
  coalesce(f.item_files_in_depots, 0)              as "файлов вещей в депо",
  coalesce(f.count_signature_files, 0)             as "подписей пересчётов",
  coalesce(f.count_signature_files_in_depots, 0)   as "подписей в депо",
  dt.depots_with_inventory                         as "депо со следами (не удалить)",
  coalesce(im.inventory_imports_30d_not_rolled_back, 0) as "импортов инвентаря за 30 дн."
from org h
join locations l on l.head_id = h.id
left join items i         on i.head_id = h.id
left join places p        on p.head_id = h.id
left join dup_names dn    on dn.head_id = h.id
left join counts c        on c.head_id = h.id
left join files f         on f.head_id = h.id
left join depot_traces dt on dt.head_id = h.id
left join imports im      on im.head_id = h.id
where not h.is_depot
  and (coalesce(i.items_total, 0) + coalesce(p.places_total, 0) + coalesce(c.counts_open, 0)
       + coalesce(c.counts_closed, 0) + coalesce(c.counts_annulled, 0) + coalesce(f.item_files, 0)) > 0
order by h.is_demo, h.name;
```

## Общая проверка (после 243)

Сразу после применения `open_now` = 0 (240 аннулировал всё открытое); позже это число
растёт само — пересчёты снова начинают. `annulled_logged` и `annulled_counts` — оба равны
сумме колонки «открыто (240 аннулирует)» из предпроверки.

```sql
select
  (select count(*) from public.inventory_places p join public.organizations o on o.id = p.organization_id
    where o.parent_id is not null)
  + (select count(*) from public.inventory_items i join public.organizations o on o.id = i.organization_id
    where o.parent_id is not null)
  + (select count(*) from public.inventory_events e join public.organizations o on o.id = e.organization_id
    where o.parent_id is not null)
  + (select count(*) from public.inventory_counts c join public.organizations o on o.id = c.organization_id
    where o.parent_id is not null and c.company_wide)                                       as depot_rows,         -- 0
  (select count(*) from public.organizations o where not exists (
     select 1 from public.inventory_places p
      where p.kind = 'location' and p.location_org_id = o.id))                              as orgs_without_place, -- 0
  (select count(*) from public.audit_log where action = 'count_annulled_company_move')       as annulled_logged,    -- = «открыто» из предпроверки
  (select count(*) from public.inventory_counts
    where annul_reason = 'Umstellung auf firmenweites Inventar (240)')                       as annulled_counts,    -- то же число
  (select count(*) from public.inventory_counts where status in ('counting', 'review'))      as open_now,           -- 0
  (select count(*) from pg_trigger where tgname = 'inventory_data_head_only')                as head_only,          -- 8
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'inventory_visible_place_ids', 'inventory_editable_place_ids', 'inventory_place_label',
      'inventory_relocate_place', 'inventory_count_full_view', 'inventory_count_leader',
      'inventory_count_counter', 'inventory_items_count_lock', 'inventory_transfer_can_edit',
      'import_snapshot_item_gone', 'import_run_hidden_snapshots'))                           as fns,                -- 11
  (select prosrc not like '%place_ids &&%' and prosrc like '%o.parent_id = p_org%'
     from pg_proc where proname = 'delete_organization_cascade')                             as delete_r19,         -- true
  (select prosrc like '%pg_advisory_xact_lock_shared%'
     from pg_proc where proname = 'inventory_items_count_lock')                              as insert_lock,        -- true
  (select pg_get_expr(polqual, polrelid) like '%module_org_ids%' from pg_policy
    where polrelid = 'public.inventory_places'::regclass
      and polname = 'inventory can read places')                                             as places_policy,      -- true
  (select pg_get_expr(polqual, polrelid) like '%inventory_count_full_view%' from pg_policy
    where polrelid = 'public.inventory_count_signatures'::regclass
      and polname = 'inventory can read count signatures')                                   as signatures_policy,  -- true
  (select pg_get_expr(polqual, polrelid) like '%import_snapshot_item_gone%' from pg_policy
    where polrelid = 'public.import_row_snapshots'::regclass
      and polname = 'import_row_snapshots read')                                             as snapshots_policy,   -- true
  has_function_privilege('authenticated', 'public.inventory_240_move_org_data(uuid)', 'EXECUTE') as move_closed,   -- false
  has_function_privilege('anon', 'public.import_run_hidden_snapshots(uuid)', 'EXECUTE')      as hidden_anon;        -- false
```

Если хоть одно значение не совпало — не пушить, прислать ответ в чат.
