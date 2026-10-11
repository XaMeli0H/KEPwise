# Выпуск «Мастерская — одна на фирму, ремонты в три шага» (246–249): порядок применения в облаке

Спек: `docs/superpowers/specs/2026-10-11-workshop-company-repairs-design.md`, план:
`docs/superpowers/plans/2026-10-11-workshop-company-repairs.md`. Облако сейчас «по 244»
(`supabase/CLOUD.md`).

Миграции применяешь ты сам — в Supabase Dashboard → SQL Editor, полным текстом файла. Файлов
четыре, и идут они строго по порядку: **246 → 247 → 248 → 249**.

## Главное правило этого выпуска

**Все четыре миграции — за один заход, и сразу после них пуш кода.** Не «сегодня миграции,
завтра код».

Почему так, а не как обычно («миграция заранее, код потом»):

- Код, который сейчас работает на проде, читает старые колонки. Как только применена 246,
  на проде перестают открываться «Склад» и «Оборудование»; после 247 — «Ремонты» и вкладка
  ремонтов в карточке машины. Чинит это только новый код.
- 246 и 247 **удаляют** данные мастерской (твоё решение 11.10): ремонты с запчастями, склад с
  движениями, оборудование с проверками. Отката нет.
- Между 246 и 247 старый код ещё умеет завести ремонт. Если кто-то успеет — 247 откажется
  применяться (`migration_247_repairs_not_empty`). Поэтому между файлами не делаем пауз.
- Ночной сброс демо (около 03:00 по Берлину) заводит демо-ремонты и склад. Ему нужны и новая
  схема (247), и вью ассистента (249), и новый код. Со старым кодом на новой схеме сброс упадёт.

Отсюда окно: **будний день, днём, не рядом с 03:00 по Берлину**, когда в мастерской никто не
работает. На всё вместе с проверками уходит 20–30 минут.

## До начала (за день или утром)

1. Ветка слита, проверки зелёные, заметка «Что нового» готова (черновик — в конце этого файла).
   Пуш должен быть делом одной команды: после 246 прод уже частично сломан.
2. Выполни два запроса ниже («Перед применением») и сохрани ответы. Первый показывает, что
   удалится. Второй — какие машины после чистки останутся в статусе «Сломана» / «На ремонте»
   без ремонта за спиной: их потом надо вернуть на базу руками.

## Порядок в день выпуска

1. **246** — `supabase/migrations/20261011100000_246_workshop_company_wide.sql` целиком → Run.
   Затем запрос «Проверка после 246».
2. **247** — `supabase/migrations/20261011101000_247_repair_stages_schema.sql` → Run.
   Затем «Проверка после 247».
3. **248** — `supabase/migrations/20261011102000_248_repair_functions.sql` → Run.
   Затем «Проверка после 248».
4. **249** — `supabase/migrations/20261011103000_249_repair_dependents.sql` → Run.
   Затем запрос из конца самого файла 249 (он там в комментарии, см. ниже) и запрос
   «Нет ли тёзок у встроенных функций».
5. **`npm run qa:cloud`** → запрос из буфера выполнить в SQL Editor → Export → Copy as Markdown →
   `pbpaste | npm run qa:cloud`. В `supabase/CLOUD.md` должно стать «Применено по:
   `20261011103000_249_repair_dependents.sql`». Пока там не 249 — пуш не пройдёт (хук и pre-push
   его остановят, и правильно).
6. **Пуш** — через `/ship` (заметка «Что нового» и версия — в этот момент), затем `/prod-check`.
7. **Машины из второго запроса** — вернуть на базу: карточка машины → «⋯» → «Изменить статус» →
   «На базе» (с комментарием «чистка мастерской 11.10»). Миграции статусы машин не трогают.
8. **Проход глазами** — список в разделе «Что посмотреть глазами».

Если какая-то проверка не совпала — **дальше не идти и не пушить**, ответ запроса прислать в чат.

### Что отвечает база, если что-то не так

Каждый файл идёт одной транзакцией: упал посередине — не применилось ничего, можно исправить
причину и запустить тот же файл снова.

| Сообщение | Что это значит | Что делать |
| --- | --- | --- |
| `migration_246_already_applied` | 246 уже применена (колонка `company_id` есть) | Не повторять, идти к 247 |
| `migration_247_already_applied` | 247 уже применена | Не повторять, идти к 248 |
| `migration_247_needs_246` | Сначала 246 | Применить 246 |
| `migration_247_repairs_not_empty` | Между 246 и 247 кто-то завёл ремонт старым экраном | Посмотреть `select id, description, occurred_on from public.repairs;` — если это тестовая запись, выполнить `delete from public.repair_parts; delete from public.repairs;` и запустить 247 снова |
| `migration_248_needs_247` | Сначала 247 | Применить 247 |
| `migration_249_needs_248` | Сначала 246, 247 и 248 | Применить недостающее |

**246 и 247 повторно не запускаются** — стражи в начале файлов не дадут (второй запуск удалил бы
уже новые данные). **248 не запускать повторно после 249**: 249 заменяет функцию `ai.run_query`
своей редакцией, а 248 вернула бы старую. 249 повторять можно.

## Перед применением (только чтение)

### 1. Что удалится

Одна строка на фирму (локации сложены в головную). Показываются только фирмы, у которых в
мастерской есть хоть что-то.

```sql
with org as (
  select o.id, coalesce(o.parent_id, o.id) as head_id from public.organizations o
),
n as (
  select org.head_id, 'repairs' as t, count(*) as c
    from public.repairs x join org on org.id = x.organization_id group by org.head_id
  union all
  select org.head_id, 'repair_parts', count(*)
    from public.repair_parts x join org on org.id = x.organization_id group by org.head_id
  union all
  select org.head_id, 'workshop_items', count(*)
    from public.workshop_items x join org on org.id = x.organization_id group by org.head_id
  union all
  select org.head_id, 'workshop_movements', count(*)
    from public.workshop_movements x join org on org.id = x.organization_id group by org.head_id
  union all
  select org.head_id, 'workshop_equipment', count(*)
    from public.workshop_equipment x join org on org.id = x.organization_id group by org.head_id
  union all
  select org.head_id, 'workshop_equipment_checks', count(*)
    from public.workshop_equipment_checks x join org on org.id = x.organization_id group by org.head_id
)
select
  h.name                                                              as "фирма",
  coalesce(h.is_demo, false)                                          as "демо",
  coalesce(sum(n.c) filter (where n.t = 'repairs'), 0)                as "ремонтов",
  coalesce(sum(n.c) filter (where n.t = 'repair_parts'), 0)           as "запчастей в ремонтах",
  coalesce(sum(n.c) filter (where n.t = 'workshop_items'), 0)         as "позиций склада",
  coalesce(sum(n.c) filter (where n.t = 'workshop_movements'), 0)     as "движений склада",
  coalesce(sum(n.c) filter (where n.t = 'workshop_equipment'), 0)     as "единиц оборудования",
  coalesce(sum(n.c) filter (where n.t = 'workshop_equipment_checks'), 0) as "проверок UVV"
from public.organizations h
join n on n.head_id = h.id
where h.parent_id is null
group by h.id, h.name, h.is_demo
order by coalesce(h.is_demo, false), h.name;
```

Как читать:

- **Пустой ответ** — в мастерской ни у кого ничего нет, удалять нечего.
- Строки с «демо» = true можно не смотреть: демо пересоздаётся ночным сбросом.
- Строки настоящих фирм — посмотри числа и реши, что там нечего хранить. Если есть что-то
  нужное (например, реальный склад), **не применяй 246** и напиши в чат: перенос данных в
  этот выпуск не входит.
- Ошибка `column x.organization_id does not exist` — 246 уже применена, запрос опоздал.

### 2. Машины, которые останутся «Сломана» / «На ремонте»

Одна строка на машину. После чистки за их статусом не стоит ни один ремонт, и сам он не сменится.

```sql
select
  h.name                             as "фирма",
  o.name                             as "локация",
  v.fleet_number                     as "номер парка",
  v.plate_number                     as "госномер",
  v.status                           as "статус",
  (select count(*) from public.repairs r where r.vehicle_id = v.id) as "ремонтов у машины"
from public.vehicles v
join public.organizations o on o.id = v.organization_id
join public.organizations h on h.id = coalesce(o.parent_id, o.id)
where v.status in ('out_of_service', 'in_maintenance')
  and not v.is_archived
  and not coalesce(h.is_demo, false)
order by h.name, o.name, v.fleet_number;
```

`out_of_service` — «Сломана», `in_maintenance` — «На ремонте». **Пустой ответ** — возвращать
нечего. Иначе сохрани список: это шаг 7 после пуша. Переданные в связанную фирму и выведенные из
парка машины в список не попадают (они в архиве). Запрос работает и до, и после миграций.

## Проверка после 246

Одна строка.

```sql
select
  (select count(*) from information_schema.columns
    where table_schema = 'public' and column_name = 'company_id'
      and table_name in ('workshop_items', 'workshop_movements', 'workshop_equipment', 'workshop_equipment_checks'))
                                                                                    as company_cols,       -- 4
  (select count(*) from information_schema.columns
    where table_schema = 'public' and column_name = 'organization_id'
      and table_name in ('workshop_items', 'workshop_movements', 'workshop_equipment', 'workshop_equipment_checks'))
                                                                                    as old_org_cols,       -- 0
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'workshop_movements'
      and column_name in ('repair_part_id', 'reason'))                              as movement_new_cols,  -- 2
  not exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'workshop_movements'
      and column_name = 'vehicle_id')                                               as movement_vehicle_gone, -- true
  exists (select 1 from pg_constraint
    where conname = 'workshop_movements_free_out_reason_check')                     as free_out_needs_reason, -- true
  (select count(*) from pg_trigger
    where tgname = 'workshop_company_integrity' and not tgisinternal)               as integrity_triggers, -- 4
  (select count(*) from pg_trigger t
    where t.tgname = 'zzz_org_change_guard' and not t.tgisinternal
      and t.tgrelid in ('public.workshop_items'::regclass, 'public.workshop_movements'::regclass,
                        'public.workshop_equipment'::regclass, 'public.workshop_equipment_checks'::regclass))
                                                                                    as old_guards,         -- 0
  not has_function_privilege('authenticated', 'public.workshop_company_integrity()', 'EXECUTE')
                                                                                    as integrity_closed,   -- true
  (select count(*) from pg_policy p
    where p.polrelid in ('public.workshop_items'::regclass, 'public.workshop_movements'::regclass,
                         'public.workshop_equipment'::regclass, 'public.workshop_equipment_checks'::regclass))
                                                                                    as policies,           -- 10
  (select count(*) from pg_policy p
    where p.polrelid in ('public.workshop_items'::regclass, 'public.workshop_movements'::regclass,
                         'public.workshop_equipment'::regclass, 'public.workshop_equipment_checks'::regclass)
      and (coalesce(pg_get_expr(p.polqual, p.polrelid), '') like '%company_ids%'
        or coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') like '%company_ids%'))
                                                                                    as policies_by_company, -- 10
  (select count(*) from pg_views where schemaname = 'ai' and viewname in ('stock', 'equipment'))
                                                                                    as ai_views_left,      -- 0 (вернёт 249)
  (select count(*) from public.repairs) + (select count(*) from public.repair_parts)
  + (select count(*) from public.workshop_items) + (select count(*) from public.workshop_movements)
  + (select count(*) from public.workshop_equipment) + (select count(*) from public.workshop_equipment_checks)
                                                                                    as rows_left;          -- 0
```

Ожидается: `company_cols` 4, `old_org_cols` 0, `movement_new_cols` 2, `movement_vehicle_gone`
true, `free_out_needs_reason` true, `integrity_triggers` 4, `old_guards` 0, `integrity_closed`
true, `policies` 10, `policies_by_company` 10, `ai_views_left` 0, `rows_left` 0.

## Проверка после 247

Одна строка.

```sql
select
  (select count(*) from pg_enum e join pg_type t on t.oid = e.enumtypid
    where t.typname = 'repair_stage' and t.typnamespace = 'public'::regnamespace)   as stage_values,       -- 4
  (select count(*) from pg_type
    where typnamespace = 'public'::regnamespace
      and typname in ('repair_status', 'repair_severity'))                          as old_types,          -- 0
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'repairs'
      and column_name in ('status', 'company_id', 'kind', 'cause', 'started_at', 'finished_at',
                          'finished_odometer', 'cancelled_at', 'cancel_reason', 'vehicle_status_before',
                          'odometer_entry_id', 'counter_before'))                   as repairs_new_cols,   -- 12
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'repairs'
      and column_name in ('severity', 'is_service', 'service_item_id', 'service_point_before'))
                                                                                    as repairs_old_cols,   -- 0
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'repair_parts'
      and column_name in ('source', 'item_id', 'price_known', 'removed_at', 'company_id'))
                                                                                    as parts_new_cols,     -- 5
  (select count(*) from information_schema.tables
    where table_schema = 'public'
      and table_name in ('repair_stage_events', 'repair_service_resets'))           as new_tables,         -- 2
  (select count(*) from pg_trigger
    where not tgisinternal
      and tgname in ('repairs_company_sync', 'repair_parts_company_sync', 'workshop_movement_part_integrity'))
                                                                                    as new_triggers,       -- 3
  exists (select 1 from pg_trigger
    where tgname = 'zzz_org_change_guard' and not tgisinternal
      and tgrelid = 'public.repair_parts'::regclass)                                as parts_org_guard,    -- true
  exists (select 1 from pg_constraint
    where conname = 'workshop_movements_repair_part_id_fkey')                       as movement_part_fk,   -- true
  (select count(*) from pg_policy p
    where p.polrelid in ('public.repairs'::regclass, 'public.repair_parts'::regclass,
                         'public.repair_stage_events'::regclass, 'public.repair_service_resets'::regclass))
                                                                                    as repair_policies,    -- 4
  (select count(*) from pg_policy p
    where p.polrelid in ('public.repairs'::regclass, 'public.repair_parts'::regclass,
                         'public.repair_stage_events'::regclass, 'public.repair_service_resets'::regclass)
      and p.polcmd = 'r')                                                           as repair_read_policies, -- 4
  (select coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') like '%repair_part_id IS NULL%'
     from pg_policy p
    where p.polrelid = 'public.workshop_movements'::regclass
      and p.polname = 'maintenance can insert workshop movements')                  as client_free_moves_only, -- true
  has_table_privilege('authenticated', 'public.repairs', 'SELECT')
    and has_table_privilege('authenticated', 'public.repair_parts', 'SELECT')
    and has_table_privilege('authenticated', 'public.repair_stage_events', 'SELECT')
    and has_table_privilege('authenticated', 'public.repair_service_resets', 'SELECT')
                                                                                    as client_reads,       -- true
  has_table_privilege('authenticated', 'public.repairs', 'INSERT')
    or has_table_privilege('authenticated', 'public.repairs', 'UPDATE')
    or has_table_privilege('authenticated', 'public.repairs', 'DELETE')
    or has_table_privilege('authenticated', 'public.repair_parts', 'INSERT')
    or has_table_privilege('authenticated', 'public.repair_stage_events', 'INSERT')
    or has_table_privilege('authenticated', 'public.repair_service_resets', 'INSERT')
                                                                                    as client_writes,      -- false
  has_table_privilege('authenticated', 'public.workshop_movements', 'UPDATE')
    or has_table_privilege('authenticated', 'public.workshop_movements', 'DELETE')
    or has_table_privilege('authenticated', 'public.workshop_equipment_checks', 'UPDATE')
    or has_table_privilege('authenticated', 'public.workshop_equipment_checks', 'DELETE')
    or has_table_privilege('authenticated', 'public.workshop_items', 'DELETE')
    or has_table_privilege('authenticated', 'public.workshop_equipment', 'DELETE')
                                                                                    as journals_editable,  -- false
  (select pg_get_constraintdef(c.oid) like '%repair%' from pg_constraint c
    where c.conname = 'vehicle_odometer_entries_source_check')                      as odometer_source_repair, -- true
  (select count(*) from pg_views where schemaname = 'ai' and viewname = 'repairs')  as ai_repairs_left;    -- 0 (вернёт 249)
```

Ожидается: `stage_values` 4, `old_types` 0, `repairs_new_cols` 12, `repairs_old_cols` 0,
`parts_new_cols` 5, `new_tables` 2, `new_triggers` 3, `parts_org_guard` true,
`movement_part_fk` true, `repair_policies` 4, `repair_read_policies` 4,
`client_free_moves_only` true, `client_reads` true, `client_writes` false,
`journals_editable` false, `odometer_source_repair` true, `ai_repairs_left` 0.

## Проверка после 248

Одна строка.

```sql
select
  (select count(*) from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname like 'repair\_%')   as repair_functions,   -- 41
  (select count(*) from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname like 'repair\_%'
      and has_function_privilege('authenticated', p.oid, 'EXECUTE'))                as repair_fns_for_users, -- 11
  (select count(*) from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and (p.proname like 'repair\_%'
        or p.proname in ('vehicle_open_repairs', 'vehicle_repair_history', 'workshop_repair_vehicles',
                         'vehicles_repair_status_hold'))
      and has_function_privilege('anon', p.oid, 'EXECUTE'))                         as open_to_anon,       -- 0
  (select count(*) from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('vehicle_open_repairs', 'vehicle_repair_history', 'workshop_repair_vehicles')
      and has_function_privilege('authenticated', p.oid, 'EXECUTE'))                as readers_for_users,  -- 3
  not has_function_privilege('authenticated',
    'public.repair_sync_vehicle_status(uuid, text, public.vehicle_status)', 'EXECUTE') as status_sync_closed, -- true
  (select count(*) from pg_trigger
    where tgname = 'vehicles_repair_status_hold' and not tgisinternal
      and tgrelid = 'public.vehicles'::regclass)                                    as status_hold_trigger, -- 1
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'repairs'
      and column_name in ('odometer_before', 'finished_odometer_entry_id', 'finished_odometer_before'))
                                                                                    as odometer_floor_cols, -- 3
  (select p.prosrc like '%repair_has_stock_history%' from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = 'repair_delete')  as delete_keeps_stock_history, -- true
  (select p.prosrc like '%repair_vehicle_archived%' from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname = 'repair_create')  as archived_vehicle_refused, -- true
  (select p.prosrc like '%kepwise.repair_rpc%' from pg_proc p
    where p.pronamespace = 'ai'::regnamespace and p.proname = 'run_query')          as assistant_watches_flag; -- true
```

Ожидается: `repair_functions` 41, `repair_fns_for_users` 11, `open_to_anon` 0,
`readers_for_users` 3, `status_sync_closed` true, `status_hold_trigger` 1,
`odometer_floor_cols` 3, `delete_keeps_stock_history` true, `archived_vehicle_refused` true,
`assistant_watches_flag` true.

Что значат числа: всего функций ремонта 41 (30 служебных, включая стража из 247, и 11 для
вошедшего пользователя — создать, записать работу, править, этап, отмена, возврат, удаление,
четыре про запчасти). Если `repair_fns_for_users` больше 11 — какая-то служебная функция открыта
клиенту; это надо чинить до пуша.

## Проверка после 249

Запрос лежит в самом конце файла `20261011103000_249_repair_dependents.sql`, в комментарии
«Проверка после применения»: скопируй его оттуда, сними `-- ` в начале строк и выполни. Одна
строка, **все семь значений true**: `views_back`, `reader_reads`, `client_closed`, `barrier_on`,
`depot_guard`, `transfer_stages`, `run_query_quiet`.

Брать именно из файла, а не из этого документа: функция `ai.run_query` в 249 ещё на проверке, и
последняя строка запроса (`run_query_quiet`) может измениться вместе с ней.

### Нет ли тёзок у встроенных функций

249 запрещает запросу ассистента вызывать любую функцию наших схем по имени. Если бы наша
функция называлась так же, как встроенная (`count`, `lower`, `to_char` …), ассистент молча
разучился бы ею пользоваться. Одна строка:

```sql
select not exists (
  select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('ai', 'public')
     and p.proname ~ '^[a-z_0-9]+$'
     and exists (
       select 1
         from pg_proc b
         join pg_namespace bn on bn.oid = b.pronamespace
        where bn.nspname = 'pg_catalog' and b.proname = p.proname)
) as no_builtin_shadow;
```

Ожидается: `no_builtin_shadow` true. Если false — не пушить, прислать в чат (нужно узнать, какая
функция совпала именем).

## Проверка сидов (локально, не в облаке)

Нужна, когда миграции 246–249 лежат на локальной базе. В облако сиды не запускаются.

Первый прогон:

1. `npm run db:reset`, затем перезапустить Kong (скилл `local-stack`).
2. `npx tsx scripts/seed-pilot.ts`. В выводе: `Workshop stock: +N items, +M movements; equipment
   +6, checks +3`; последняя строка про ремонты:
   `Workshop repairs: created [new, in_progress, second open on the same van, done, cancelled,
   recorded work, under warranty + valid work warranty, work warranty expired, second location
   (Depot Süd)]`. Слова `WARNING` быть не должно.
3. Запрос:
   ```sql
   select v.fleet_number, v.status, v.assigned_employee_id, r.status as stage, r.kind,
          r.under_warranty, r.work_warranty_until
     from repairs r join vehicles v on v.id = r.vehicle_id
    order by r.recorded_at;
   ```
   Пять машин головной фирмы с номерами B-16 и выше и одна машина депо (S-…), у всех
   `assigned_employee_id` пустой у головных. Статусы: Transit — `out_of_service`; Sprinter №1 —
   `in_maintenance` (два открытых ремонта); Sprinter №2 и Crafter — вернулись к прежнему
   статусу; Ducato и машина депо — без изменений. Среди завершённых: одна с `under_warranty`
   = true и сроком в будущем, одна со сроком в прошлом (истёкшая гарантия).
   Заодно убедиться, что прежние блоки сида отработали:
   `select count(*) from vehicle_odometer_entries where source = 'monthly_round';` — больше нуля.
4. Минус и «цена неизвестна»:
   ```sql
   select item_id, sum(case kind when 'in' then quantity else -quantity end) as balance
     from workshop_movements group by 1
   having sum(case kind when 'in' then quantity else -quantity end) < 0;
   ```
   — одна позиция, Kupplungssatz (−1);
   `select name from repair_parts where not price_known;` — Dichtmasse Motor.
5. `npx tsx scripts/seed-demo.ts` (после сброса или на отдельной базе): `Seeded 6 recorded works
   and 1 repair in progress`; ремонт на Ducato — с запчастью KS-DUC.
6. `npm run qa:demo`: нет `demo seed: repairs skipped`, нет предупреждения `demo repairs: not
   seeded`; `repairs` и `repair_parts` не пустые; ремонт «В работе» — на B-DT 2004, завершённый —
   на B-DT 2001 с BB-SPR-V и с действующей гарантией на работу.
7. `npm run qa:routes`.

Повторный прогон: `npx tsx scripts/seed-pilot.ts` → `Workshop stock: +0 items, +0 movements;
equipment +0, checks +0` и `Workshop repairs: created [nothing]`. Если ремонт двигали руками:
`Workshop repairs WARNING: ремонт <id> «…» уже существует в этапе … — не трогаю` — это не ошибка.

После 247 (в ней `revoke`) — ещё `npm run qa:grants`: отзыв права не ломает ни сборку, ни тесты,
он проявляется отказом у живого человека.

## Что посмотреть глазами

Основной проход — **под обычным сотрудником**, не под владельцем: под мастером с правом
«Мастерская» только в одной локации и под диспетчером с одним «Автопарком». И в трёх моментах:
ещё ничего нет, человек ошибся, прошло время.

Список ремонтов и регламент:

1. Пустая мастерская (сразу после выпуска так и будет): список ремонтов, склад, оборудование —
   понятные пустые состояния, кнопки добавления на месте.
2. Список ремонтов: вкладки, фильтры по этапу, машине и локации; короткие названия месяцев в
   графике; кнопки на телефоне.
3. У фирмы только отменённые ремонты — фильтры видны, есть строка «Отменённые · N».
4. «Показать все (N)» — N равно числу завершённых; год при переходе сохраняется.
5. Вкладка «Регламент» под «Все локации» и под мастером из другого депо: поля активны и
   сохраняются; список машин — весь парк фирмы.

Карточка ремонта:

6. Индикатор этапов; диалог «Шаг назад» с длинным текстом (переносы строк).
7. Шторка «Добавить со склада» на телефоне: клавиатура, прокрутка, шторка не закрывается, пока
   идёт запись.
8. Форма «Записать выполненную работу»: строки запчастей на узком экране.
9. Отмена записанной работы: подсказка не обещает «можно вернуть»; отменённую запись без
   складских запчастей можно удалить.
10. «Пункт не откатился» после шага назад, отмены и удаления — список остаётся на экране.
11. Гарантия на работу: действующая — «Гарантия на работу до …», истёкшая — «истекла …»
    приглушённо; «по гарантии» — отдельная отметка. Фильтр «на гарантии» — только действующие.
12. Ремонт на архивной или переданной машине: «Шаг назад» и «Вернуть из отмены» не
    предлагаются, есть пометка «Машина в архиве — ремонт можно только закрыть».

Карточка машины:

13. Открытый ремонт: блок под шапкой (телефон и компьютер), два открытых ремонта сразу,
    «Изменить статус» выключен с объяснением, в форме «Изменить» статус неактивен.
14. Шторки «Добавить ремонт» и «Записать выполненную работу» на телефоне; предупреждение
    «уже есть открытый ремонт».
15. Под диспетчером с одним «Автопарком»: «Добавить ремонт» есть, «Записать выполненную работу»
    нет; свой пустой ремонт удаляется, чужой или с запчастями — с понятной причиной.
16. Под мастером с одной «Мастерской»: ссылка «Открыть в Мастерской» и ссылки в истории машины.
17. Архивная машина: пунктов про ремонт нет; старые ссылки `?tab=repairs` и `?breakdown=1`
    ведут на карточку.
18. Возврат машины актом при открытом ремонте: акт проходит, статус не меняется, карточка это
    объясняет.

Склад и оборудование:

19. Строка позиции с отметкой «ниже минимума» и «в минусе»; поля годов выпуска на узком экране.
20. Вкладка «Списать без ремонта» (длинная немецкая подпись), причина обязательна.
21. Фильтр по модели не сбрасывает «архив».
22. Проверка UVV с датой в будущем: поле не даёт выбрать, сообщение понятное, экран не падает.
23. Под человеком «только чтение» (подписка): плашка «только чтение» на складе и оборудовании,
    как на ремонтах.
24. Колокольчик: отрицательный остаток — число с запятой по-немецки и по-русски («-0,5»).

Ассистент:

25. «Сколько потратили на ремонт KEP-12?» — сумма совпадает со списком ремонтов и с досье
    машины (все неотменённые ремонты), открытые названы отдельно.
26. Вопрос, на который он пишет свой запрос («расходы на ремонт по месяцам») — отвечает, а не
    сдаётся после трёх попыток: в запросах больше нельзя двойные кавычки и знак `$`.
27. «Заверши ремонт KEP-12, пробег 100» при пробеге ремонта выше — переспрашивает пробег, а не
    показывает карточку, которая не запишется.

## «Что нового» — черновик (без версии)

Версию и окончательный текст — скиллом `whats-new` в момент `/ship`.

- Мастерская теперь одна на всю фирму: склад, оборудование и ремонты видны под любой локацией.
- Ремонт идёт в три шага: Новый → В работе → Завершён.
- Завёл ремонт — машина сама становится «Сломана», начал работу — «На ремонте», завершил —
  возвращается на базу; пока ремонт открыт, статус вручную не меняется.
- Запчасть добавляешь прямо в ремонт со склада — она списывается сразу; купил деталь на
  стороне — добавь разовой покупкой.
- Ошибся — есть путь назад: шаг назад, «Убрать» у запчасти, отмена ремонта с причиной.
- «Записать выполненную работу» — для того, что уже сделано: долили масло, пришёл счёт от
  сервиса; машина не снимается с линии.
- Ремонты переехали из карточки машины в «Мастерскую»; в карточке остались «⋯ → Добавить
  ремонт», блок «Открытый ремонт» и строка в истории; регламент — вкладка внутри «Ремонтов».
- Прежние записи мастерской (ремонты, склад, оборудование) очищены — заведи их заново.

## Что осталось на потом (решать тебе)

1. **`security_barrier` на каждой вью `ai.*`** — отдельной миграцией. Сейчас он стоит только на
   трёх вью мастерской. Пока его нет на остальных, у запроса ассистента остаётся узкий канал
   узнать что-то о чужих строках по коду ошибки и времени ответа.
2. **Таймаут 4 секунды в `ai.run_query`** не ограничивает сам вызов, в котором выставлен:
   действует таймаут роли. Было и до этой работы.
3. **Право по активной локации против права по фирме.** Страницы и действия «Мастерской»
   решают по фирме целиком, а вкладка «Мастерская» в нижней навигации, плитка в «Инструментах»,
   карточка в центре отчётов и набор инструментов ассистента — по активной локации. Мастер с
   правом в другом депо зайдёт по ссылке, но вкладки не увидит.
4. **Карточка машины** открывается по правам активной локации — та же история.
5. **Журнал пробега в аудите топлива** (`src/lib/fuel-audit/odometer-journal.ts`): у источника
   «ремонт» нет подписи, точка показывается кодом.
6. **Ошибочную проверку UVV нельзя отменить** — было и раньше, не из этого выпуска.
7. **Удаление фирмы без депо** раньше зависело от порядка системных триггеров — исправлено в 249.
8. **Коммит `8d0f3904`** смешал две задачи (два агента писали в один индекс git). Перед
   слиянием его можно разделить, если хочется чистую историю; на код это не влияет.
9. **«Последняя цена» в вью `ai.stock`** берёт любой приход с ценой, включая возврат запчасти из
   ремонта; экран склада и списание в ремонт берут последнюю ЗАКУПКУ. Расхождение редкое
   (нужен возврат запчасти по другой цене), чинится в миграции — 249 в этой волне не трогали.
10. **Ключ словаря `workshopWarranty`** после удаления плитки гарантий нигде не показывается;
    его держит только сторож глоссария (`src/lib/i18n/glossary.ts`). Сторожа стоит перевесить на
    живой ключ (`wsWarrantyWorks`) и удалить мёртвый.
