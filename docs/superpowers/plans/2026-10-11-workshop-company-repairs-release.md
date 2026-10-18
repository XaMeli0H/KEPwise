# Выпуск v0.69.0 «Мастерская — одна на фирму: ремонты в три шага, закупки, акт ремонта» (246–249, 252, 253): порядок применения в облаке

Спеки: `docs/superpowers/specs/2026-10-11-workshop-company-repairs-design.md` и
`docs/superpowers/specs/2026-10-11-workshop-purchases-design.md`, план:
`docs/superpowers/plans/2026-10-11-workshop-company-repairs.md`. Облако сейчас «по 251»
(`supabase/CLOUD.md`: 245 «Курьеры» и 250–251 «Топливо» уже применены и выпущены, main слит
в эту ветку).

Миграции применяешь ты сам — в Supabase Dashboard → SQL Editor, полным текстом файла. Файлов
шесть, и идут они строго по порядку: **246 → 247 → 248 → 249 → 252 → 253**. Номера 250, 251
— чужие и уже в облаке; 254 — у сессии KEPgeo, выйдет позже. Метки времени в именах файлов
— `20261012101000 … 106000`: они позже «Применено по», поэтому сверка видит все шесть.

**252 и 253 не удаляют данных** и старый код не ломают, но новый код без них не работает
(приход на склад пишет поставщика и вид прихода; завершённый ремонт должен быть закрыт).
Поэтому пуш — только после всех шести.

## Главное правило этого выпуска

**Все шесть миграций — за один заход, и сразу после них пуш кода.** Не «сегодня миграции,
завтра код».

**После 246 дорога только вперёд.** 246 удаляет данные мастерской и меняет таблицы так, что
старый код на проде перестаёт с ними работать. Вернуть прежнее состояние нечем: ни данные, ни
старую схему миграции назад не отдают. Начал — доводишь все шесть файлов и выкатываешь новый код.
Поэтому всё, что может остановить выпуск, проверяется **до** 246, а не после.

Почему так, а не как обычно («миграция заранее, код потом»):

- Код, который сейчас работает на проде, читает старые колонки. Как только применена 246,
  на проде перестают открываться «Склад» и «Оборудование»; после 247 — «Ремонты» и вкладка
  ремонтов в карточке машины. Чинит это только новый код. Полная таблица — ниже.
- **Данные удаляет только 246** (твоё решение 11.10): ремонты с запчастями, склад с движениями,
  оборудование с проверками. 247 ничего не удаляет — наоборот, отказывается применяться, если в
  ремонтах что-то появилось. Отката нет.
- Между 246 и 247 старый код ещё умеет завести ремонт. Если кто-то успеет — 247 откажется
  применяться (`migration_247_repairs_not_empty`). Поэтому между файлами не делаем пауз.
- Ночной сброс демо (около 03:00 по Берлину) заводит демо-ремонты и склад. Ему нужны и новая
  схема (247), и вью ассистента (249), и новый код. Со старым кодом на новой схеме сброс упадёт.

Отсюда окно: **будний день, днём, не рядом с 03:00 по Берлину**, когда в мастерской никто не
работает. На всё вместе с проверками уходит 20–30 минут.

### После какого файла что не работает на проде (пока там старый код)

| Применён файл | Что перестаёт работать | Что с данными |
| --- | --- | --- |
| **246** | «Склад» и «Оборудование» в мастерской не открываются; напоминания «ниже минимума» и срока UVV пропадают из колокольчика; ассистент не отвечает на вопросы о складе и оборудовании | Ремонты, склад, оборудование и их журналы **удалены** |
| **247** | Плюс к этому: «Ремонты» и вкладка ремонтов в карточке машины не открываются; кнопка «Машина сломалась» поломку **не записывает**; кузовной ремонт проводится, но его стоимость в расходы **не попадает** (молча); ассистент не отвечает о ремонтах; выгрузка ремонтов и раздел ремонтов в досье машины не работают | Новых потерь нет |
| **248** | Ничего нового не ломается и ничего не чинится: функции ремонта появились, но старый код их не зовёт | — |
| **249** | Ассистенту возвращены данные мастерской, но всё перечисленное выше остаётся сломанным, **пока не выкатится новый код** | — |
| **252**, **253** | Ничего нового не ломают. Но без них НОВЫЙ код не работает: приход на склад не записывается (нет колонок поставщика и вида прихода), завершённый ремонт не закрыт | — |

Остальное приложение (автопарк, топливо, люди, отпуска, обход) всё это время работает как обычно.
Ничего из сломанного не чинится ожиданием — только пушем нового кода после 249.

## До начала (за день или утром)

Каждый пункт — условие. Не выполнен хоть один — **246 не запускать**.

1. **Заметка «Что нового», CHANGELOG и версия плашки готовы и закоммичены локально** — скиллом
   `whats-new` (черновик текста — в конце этого файла). Без заметки `npm run test:run` и пуш не
   пройдут; писать её в те минуты, когда прод частично не работает, нельзя. После миграций
   остаётся только отправить готовое.
2. **Ветка слита локально, и на том самом коммите, который пойдёт в прод, всё зелёное, включая
   сборку.** Проверять именно после коммита из п. 1 — иначе проверен будет не тот коммит:
   `npm run lint`, `npm run test:run`, `npx tsc --noEmit` и **`npm run build`**.
   Сборка — отдельное условие: миграции удаляют данные и ломают старый код, а чинит прод только
   новый. Если сборка упадёт уже после миграций, выкатывать будет нечего, а назад пути нет.
3. **Чужие миграции.** 245, 250 и 251 уже в облаке, main с ними слит в эту ветку; наши файлы
   их объектов не трогают, а они — наших (сверено по текстам 11.10). Миграция 254 сессии
   KEPgeo выйдет после нас. Если к дню выпуска в main появилось что-то новое — сначала
   `git fetch origin main`, слить, и пункт 2 заново.
4. **Пять запросов «Перед применением»** ниже — выполнить и сохранить ответы. Первый показывает,
   что удалится. Второй — какие машины после чистки останутся в статусе «Сломана» / «На ремонте»
   без ремонта за спиной: их потом надо вернуть на базу руками. Третий, четвёртый и пятый —
   стоп-условия: база должна быть в том состоянии, под которое написаны файлы.

## Порядок в день выпуска

1. **246** — `supabase/migrations/20261012101000_246_workshop_company_wide.sql` целиком → Run.
   Затем запрос «Проверка после 246».
2. **247** — `supabase/migrations/20261012102000_247_repair_stages_schema.sql` → Run.
   Затем «Проверка после 247» и «Сразу после 247: права служебной роли».
3. **248** — `supabase/migrations/20261012103000_248_repair_functions.sql` → Run.
   Затем «Проверка после 248».
4. **249** — `supabase/migrations/20261012104000_249_repair_dependents.sql` → Run.
   Затем «Проверка после 249».
5. **252** — `supabase/migrations/20261012105000_252_workshop_purchases.sql` → Run.
   Затем «Проверка после 252».
6. **253** — `supabase/migrations/20261012106000_253_repair_done_closed.sql` → Run.
   Затем «Проверка после 253».
7. **`npm run qa:cloud`** → запрос из буфера выполнить в SQL Editor → Export → Copy as Markdown →
   `pbpaste | npm run qa:cloud`. В `supabase/CLOUD.md` должно стать «Применено по:
   `20261012106000_253_repair_done_closed.sql`». Пока там не 253 — пуш не пройдёт (хук и pre-push
   его остановят, и правильно).
8. **Пуш — только пуш.** Код, заметка «Что нового» и версия уже закоммичены на шаге «До начала».
   Единственное новое в этот момент — обновлённый `supabase/CLOUD.md`: закоммитить его и отправить
   (`/ship` или `git push`), затем `/prod-check`. Ничего не дописывать и не править в эти минуты.
9. **Машины из второго запроса** — вернуть на базу: карточка машины → «⋯» → «Изменить статус» →
   «На базе» (с комментарием «чистка мастерской 11.10»). Миграции статусы машин не трогают.
10. **Проход глазами** — список в разделе «Что посмотреть глазами».

Что скажет сам SQL Editor:

- Перед запуском он может спросить подтверждение разрушительной операции (в файлах есть
  `delete` и `drop`) — это ожидаемо, подтверждай.
- Он может предупредить, что создаются таблицы без RLS, и предложить включить её или выполнить
  как есть. Любой ответ безвреден: файлы включают RLS на своих таблицах сами.
- Публичное демо после выпуска покажет **пустую мастерскую до ближайшего ночного сброса** (около
  03:00): 246 удаляет и демо-данные, а заводит их заново только сброс. Это не поломка.

### Если что-то пошло не так: два разных случая

**Случай 1. Файл выдал ошибку (красное сообщение вместо «Success»).** Каждый файл идёт одной
транзакцией: упал — **из этого файла не применилось ничего**. Предыдущие файлы остаются
применёнными. Причину исправляем и запускаем **тот же файл** снова.

| Сообщение | Что это значит | Что делать |
| --- | --- | --- |
| `migration_246_already_applied` | 246 уже применена (колонка `company_id` есть) | Не повторять, идти к 247 |
| `migration_247_already_applied` | 247 уже применена | Не повторять, идти к 248 |
| `migration_247_needs_246` | Сначала 246 | Применить 246 |
| `migration_247_repairs_not_empty` | Между 246 и 247 кто-то завёл ремонт старым экраном | Посмотреть, что это: `select id, description, occurred_on from public.repairs;`. Затем выполнить `delete from public.repair_parts; delete from public.repairs;` и запустить 247 снова. Человеку сказать, что запись надо завести заново после выпуска |
| `migration_248_needs_247` | Сначала 247 | Применить 247 |
| `migration_249_needs_248` | Сначала 246, 247 и 248 | Применить недостающее |
| `migration_252_needs_249` | Сначала 246–249 | Применить недостающее |
| `migration_253_needs_248` | Сначала 248 | Применить недостающее |
| Любое другое сообщение | Причина неизвестна | Текст ошибки — в чат. Следующий файл не запускать. Прод остаётся в состоянии строки последнего применённого файла из таблицы выше; чиним причину и продолжаем с этого же файла |

**246 и 247 повторно не запускаются** — стражи в начале файлов не дадут (второй запуск удалил бы
уже новые данные). **248 не запускать повторно после 249**: 249 заменяет функцию `ai.run_query`
своей редакцией, а 248 вернула бы прежнюю — и проверка «после 248» этого не покажет. 249 повторять
можно — но только до 252 (см. ниже). Если 248 всё-таки запустили после 249 — сразу применить 249 ещё раз и выполнить «Проверку
после 249».

**После 252 и 253 ни 248, ни 249 повторно не запускать.** 252 и 253 переопределяют функции
из 248 и вью `ai.stock` из 249; повтор 248 или 249 молча вернул бы прежние редакции —
завершённый ремонт снова правился бы на месте, а ассистент называл бы ценой отменённый приход.
Ошибки при этом не будет. Если так всё же случилось — сразу применить 252 и 253 ещё раз (обе
повторять можно) и выполнить их проверки.

**Случай 2. Файл применился («Success»), но проверка после него не сошлась.** Файл уже в базе;
повторять его не нужно и нельзя. Отката нет, поэтому правило такое:

- **Известные безобидные расхождения — идём дальше:** `rows_left` не 0 после 246 (кто-то успел
  завести ремонт старым экраном — см. строку про отказ 247 выше) и `false` в проверке прав
  служебной роли после 247 (страдает только публичное демо).
- **Любое другое расхождение — остановиться на этом файле:** ответ запроса целиком прислать в чат
  и подождать. Следующий файл не запускать и не пушить. Исправление будет дополнительным запросом
  вперёд, не откатом; после него — та же проверка ещё раз, и только потом следующий файл.
- Окно SQL Editor не закрывать, пока не дошли до пуша: по ответам проверок видно, где мы стоим.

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
нечего. Иначе сохрани список: это шаг 9 после пуша. Переданные в связанную фирму и выведенные из
парка машины в список не попадают (они в архиве). Запрос работает и до, и после миграций.

### 3. Нет ли у наших функций тёзок среди встроенных

249 запрещает запросу ассистента вызывать любую функцию наших схем по имени. Если бы наша
функция называлась так же, как встроенная (`count`, `lower`, `to_char` …), ассистент после
выпуска молча разучился бы пользоваться встроенной. Проверяем это **до** 246, а не после: после
удаления данных остановиться уже нельзя. Запрос называет совпавшие функции поимённо:

```sql
select
  n.nspname                       as "схема",
  p.proname                       as "функция",
  coalesce(e.extname, '— (наша)') as "чьё расширение"
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
left join pg_depend d
  on d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e'
left join pg_extension e on e.oid = d.refobjid
where n.nspname in ('ai', 'public')
  and exists (
    select 1
      from pg_proc b
      join pg_namespace bn on bn.oid = b.pronamespace
     where bn.nspname = 'pg_catalog' and b.proname = p.proname)
group by n.nspname, p.proname, e.extname
order by 1, 2;
```

Ожидается: **ни одной строки**. Есть строки — **не начинать**, прислать ответ в чат: по имени и
расширению решим, переименовать нашу функцию или исключить имя из запрета. Функции, которые
добавляют сами файлы 246–249 (`repair_*`, `workshop_*`, `vehicle_open_repairs` …), со встроенными
не совпадают: так показала проверка на копии локальной базы со всеми четырьмя миграциями. Сам
этот запрос в таком виде ни разу не выполнялся — первый его запуск будет твоим.

### 4. Политики на шести таблицах мастерской

246 и 247 снимают прежние политики по именам и ставят новые. Если в облаке политика называется
иначе, чем ждёт файл, она переживёт миграцию и останется рядом с новой — доступ окажется шире
задуманного.

```sql
select c.relname as "таблица", p.polname as "политика"
  from pg_policy p
  join pg_class c on c.oid = p.polrelid
 where p.polrelid in (
         'public.repairs'::regclass, 'public.repair_parts'::regclass,
         'public.workshop_items'::regclass, 'public.workshop_movements'::regclass,
         'public.workshop_equipment'::regclass, 'public.workshop_equipment_checks'::regclass)
 order by 1, 2;
```

Ожидается: **ровно 17 строк** — имена, которые создала миграция 116:

| Таблица | Политики |
| --- | --- |
| `repair_parts` (3) | `repair parts delete`, `repair parts insert`, `repair parts select` |
| `repairs` (4) | `repairs delete`, `repairs insert`, `repairs select`, `repairs update` |
| `workshop_equipment` (3) | `maintenance can insert workshop equipment`, `maintenance can read workshop equipment`, `maintenance can update workshop equipment` |
| `workshop_equipment_checks` (2) | `maintenance can insert equipment checks`, `maintenance can read equipment checks` |
| `workshop_items` (3) | `maintenance can insert workshop items`, `maintenance can read workshop items`, `maintenance can update workshop items` |
| `workshop_movements` (2) | `maintenance can insert workshop movements`, `maintenance can read workshop movements` |

Строк больше или меньше, или хоть одно имя другое — **не начинать**, прислать ответ в чат.

### 5. Какие вью зависят от этих шести таблиц

246 и 247 удаляют три вью ассистента, а 249 создаёт их заново. Любая другая вью, которая читает
эти таблицы, уронит 246 или 247 на удалении колонки.

```sql
select distinct
  v.relnamespace::regnamespace::text || '.' || v.relname as "вью",
  t.relname                                             as "читает таблицу"
from pg_depend d
join pg_rewrite r on r.oid = d.objid and d.classid = 'pg_rewrite'::regclass
join pg_class v on v.oid = r.ev_class and v.relkind in ('v', 'm')
join pg_class t on t.oid = d.refobjid and d.refclassid = 'pg_class'::regclass
where t.oid in (
        'public.repairs'::regclass, 'public.repair_parts'::regclass,
        'public.workshop_items'::regclass, 'public.workshop_movements'::regclass,
        'public.workshop_equipment'::regclass, 'public.workshop_equipment_checks'::regclass)
  and v.oid <> t.oid
order by 1, 2;
```

Ожидается: в колонке «вью» только **`ai.repairs`, `ai.stock`, `ai.equipment`** (по несколько строк
на каждую — они читают по две-три таблицы). Любое другое имя — **не начинать**, прислать в чат.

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

Про `rows_left`: 246 удаляет всё, но старый код на проде ещё умеет завести ремонт. Если между
запуском 246 и этой проверкой кто-то успел это сделать, здесь будет не 0 (строки в `repairs` /
`repair_parts`). Это не поломка миграции: 247 такие строки заметит сама и откажется применяться —
см. строку `migration_247_repairs_not_empty` в таблице «Файл выдал ошибку». Остальные одиннадцать
значений должны совпасть точно.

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

### Сразу после 247: права служебной роли на новые таблицы

Ночной сброс публичного демо вставляет демо-ремонты напрямую служебной ролью. Отдельной выдачи
прав ей в 247 нет — она получает их по умолчаниям базы; проверяем, что получила. Одна строка:

```sql
select
  has_table_privilege('service_role', 'public.repair_parts', 'INSERT')          as parts_insert,   -- true
  has_table_privilege('service_role', 'public.repair_stage_events', 'INSERT')   as events_insert,  -- true
  has_table_privilege('service_role', 'public.repair_service_resets', 'SELECT') as resets_select;  -- true
```

Ожидается: три `true`. Если где-то `false` — **не останавливаться** (назад пути уже нет): довести
248, 249 и пуш, а ответ прислать в чат. Пострадает только публичное демо — ночной сброс не засеет
в нём мастерскую; чинится отдельной маленькой миграцией с выдачей прав, клиентов это не касается.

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

Одна строка, **все семь значений true**. (Тот же запрос лежит комментарием в конце самого файла
249 — здесь он уже готов к запуску.)

```sql
select
  (select count(*) = 3 from pg_views where schemaname = 'ai'
     and viewname in ('repairs', 'stock', 'equipment')) as views_back,
  has_table_privilege('ai_reader', 'ai.repairs', 'select')
    and has_table_privilege('ai_reader', 'ai.stock', 'select')
    and has_table_privilege('ai_reader', 'ai.equipment', 'select') as reader_reads,
  not has_table_privilege('authenticated', 'ai.repairs', 'select') as client_closed,
  (select count(*) = 3 from pg_class c
    where c.relnamespace = 'ai'::regnamespace and c.relname in ('repairs', 'stock', 'equipment')
      and c.reloptions @> array['security_barrier=true']) as barrier_on,
  (select prosrc like '%depot_has_repairs%' from pg_proc
    where proname = 'delete_organization_cascade') as depot_guard,
  (select prosrc like '%(''new'', ''in_progress'')%' from pg_proc
    where proname = 'vehicle_transfer_preview') as transfer_stages,
  (select prosrc like '%ai_query_failed%' and prosrc like '%v_helpers%' and prosrc like '%kepwise.repair_rpc%' from pg_proc
    where proname = 'run_query' and pronamespace = 'ai'::regnamespace) as run_query_quiet;
```

Ожидается: `views_back`, `reader_reads`, `client_closed`, `barrier_on`, `depot_guard`,
`transfer_stages`, `run_query_quiet` — все `true`.

Проверка тёзок встроенных функций стоит в «Перед применением» (запрос 3): после 249 повторять её
как условие пуша не нужно — останавливаться здесь уже нельзя.

## Проверка после 252

Одна строка, **все десять значений true**. (Тот же запрос лежит комментарием в конце файла 252.)
`ai_stock_skips_reversed` ловит случай, когда 249 запустили повторно уже после 252: вью молча
вернулась бы к прежнему телу.

```sql
select
  (select count(*) = 3 from information_schema.columns
    where table_schema = 'public' and table_name = 'workshop_movements'
      and column_name in ('supplier', 'is_adjustment', 'reverses_id'))            as columns_added,
  (select count(*) = 3 from pg_constraint
    where conname in ('workshop_movements_supplier_check', 'workshop_movements_adjustment_check',
                      'workshop_movements_reversal_check'))                       as checks_added,
  exists (select 1 from pg_indexes where indexname = 'workshop_movements_reverses_key') as one_reversal,
  exists (select 1 from pg_trigger where tgname = 'workshop_movement_reversal_integrity'
           and not tgisinternal)                                                  as reversal_guard,
  not has_function_privilege('authenticated', 'public.workshop_movement_reversal_integrity()', 'EXECUTE')
                                                                                  as guard_closed,
  (select prosrc like '%reverses_id%' from pg_proc
    where pronamespace = 'public'::regnamespace and proname = 'repair_part_put_stock') as price_skips_reversed,
  pg_get_viewdef('ai.stock'::regclass) like '%reverses_id%'                         as ai_stock_skips_reversed,
  not has_function_privilege('authenticated', 'public.repair_part_put_stock(uuid, uuid, numeric)', 'EXECUTE')
                                                                                  as put_stock_closed,
  has_table_privilege('ai_reader', 'ai.stock', 'select')
    and not has_table_privilege('authenticated', 'ai.stock', 'select')            as ai_stock_rights,
  (select reloptions @> array['security_barrier=true'] from pg_class
    where relnamespace = 'ai'::regnamespace and relname = 'stock')                as ai_stock_barrier;
```

## Проверка после 253

Одна строка, **все три значения true**. (Тот же запрос лежит комментарием в конце файла 253.)

```sql
select
  (select count(*) = 4 from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('repair_update', 'repair_add_stock_part', 'repair_add_one_off_part',
                        'repair_remove_part')
      and p.prosrc like '%repair_done_closed%')                                  as done_is_closed,
  (select prosrc like '%''invoice_number''%' and prosrc like '%repair_done_closed%' from pg_proc
    where pronamespace = 'public'::regnamespace and proname = 'repair_update')    as money_stays_editable,
  (select count(*) = 5 from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('repair_update', 'repair_add_stock_part', 'repair_add_one_off_part',
                        'repair_remove_part', 'repair_set_part_price')
      and has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not has_function_privilege('anon', p.oid, 'EXECUTE'))                  as rights_kept;
```

`money_stays_editable`: завершённый ремонт закрыт, но стоимость, сервис, № счёта и гарантия
правятся на месте (решение владельца 11.10 после /qa).

После 253 «Проверку после 248» повторять не нужно: числа функций прежние (41 и 11), меняются
только тела.

## Проверка сидов (локально, не в облаке)

Нужна, когда все шесть миграций (246–249, 252, 253) лежат на локальной базе. Сид целиком
(`npm run seed`) после ремонтов мастерской засевает ещё месяцы топлива — нужен Node ≥ 22.15.
Из закупок в сиде: поставщики в приходах (ATU и A.T.U. — один в сводке), пять приходов
«остаток / корректировка» и одна отменённая закупка —
`select count(*) from workshop_movements where reverses_id is not null;` → 1; экран
`/workshop/purchases` показывает её зачёркнутой. В облако сиды не запускаются.

Первый прогон:

1. `npm run db:reset`, затем перезапустить Kong (скилл `local-stack`).
2. `npx tsx scripts/seed-pilot.ts`. В выводе: `Workshop stock: +N items, +M movements; equipment
   +6, checks +3`; последняя строка про ремонты:
   `Workshop repairs: created [new, in_progress, second open on the same van, done, cancelled,
   recorded work, under warranty + valid work warranty, work warranty expired, work warranty
   ending within 30 days, second location (Depot Süd)]`. Слова `WARNING` быть не должно.
3. Запрос:
   ```sql
   select v.fleet_number, v.status, v.assigned_employee_id, r.status as stage, r.kind,
          r.under_warranty, r.work_warranty_until
     from repairs r join vehicles v on v.id = r.vehicle_id
    order by r.recorded_at;
   ```
   Пять машин головной фирмы с номерами парка 16 и выше (госномера B-KEP 1016…) и одна машина депо, у всех
   `assigned_employee_id` пустой у головных. Статусы: Transit — `out_of_service`; Sprinter №1 —
   `in_maintenance` (два открытых ремонта); Sprinter №2 и Crafter — вернулись к прежнему
   статусу; Ducato и машина депо — без изменений. Среди завершённых: одна с `under_warranty`
   = true и сроком в будущем, одна со сроком в прошлом (истёкшая гарантия) и одна со сроком в
   ближайшие 30 дней («Auspuffanlage hinten ersetzt», Ducato) — она даёт напоминание «гарантия на
   работу до …» в колокольчике; под головной фирмой видно и её, и гарантии по машинам депо.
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
   and 1 repair in progress`; ремонт на Ducato — «Kupplung prüfen, Geräusch beim Anfahren» с
   запчастью KS-DUC (комплект сцепления к Ducato). Повторный запуск: `Repairs: nothing to add (all
   scenarios already seeded)`. Блок возобновляемый: если сид оборвался на середине, повтор досеет
   недостающие записи (ищет по машине и описанию), а не пропустит весь блок.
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

Каждый пункт: **кто** смотрит — **где** — **что делает** — **что должно получиться**.

Роли:

- **мастер** — обычный сотрудник с правом «Мастерская: править» только в одном депо (не владелец);
- **диспетчер** — сотрудник с одним «Автопарк: править», без «Мастерской»;
- **наблюдатель** — сотрудник с «Мастерская: смотреть»;
- **только чтение** — мастер в фирме, у которой подписка в режиме «только чтение»;
- **владелец** — для проверки напоминаний и платформенных экранов.

Основной проход — под мастером и диспетчером, не под владельцем. И в трёх моментах: ещё ничего
нет, человек ошибся, прошло время. Где сравниваются суммы — сравнивать **за тот же период**.

### Список ремонтов и регламент

1. Мастер — «Мастерская» сразу после выпуска (всё пусто) — открывает «Ремонты», «Склад»,
   «Оборудование» → на каждом понятное пустое состояние и кнопки добавления.
2. Мастер — «Ремонты» на телефоне — переключает этап, машину, локацию, «на гарантии» → список
   меняется, кнопки не уезжают за экран, месяцы в графике подписаны коротко.
3. Мастер — «Ремонты» в фирме, где все ремонты отменены — открывает список → фильтры видны, есть
   строка «Отменённые · N», по ней открываются отменённые.
4. Мастер — «Ремонты», завершённых больше 50 — нажимает «Показать все (N)» → N равно числу
   завершённых; выбранный год и фильтры при этом сохраняются.
5. Мастер из другого депо — вкладка «Регламент» под «Все локации» — правит интервал и пробег
   последней замены → поля активны, сохраняются; в списке машин весь парк фирмы.
6. Мастер — «Ремонты», выбрана машина без единого ремонта — смотрит экран → кнопка «Добавить
   ремонт» одна (сверху), не две.
7. Мастер — «Ремонты» с фильтрами (этап «Завершён», машина) — нажимает «Добавить ремонт», затем
   «Отмена» в форме → возвращается к тому же списку с теми же фильтрами, а не к списку без них.
8. Мастер — «Ремонты», в списке ремонт с запчастью «цена неизвестна» — смотрит на сумму в строке →
   под суммой пометка «Сумма без 1 поз. с неизвестной ценой»; у отменённого ремонта пометки нет.
9. Мастер — «Ремонты», выбрана машина с таким ремонтом в текущем году — смотрит карточку
   «Расходы за год» → под итогом года та же пометка с числом позиций.
10. Мастер — ремонт с двумя запчастями по 0,5 л × 0,99 € — сравнивает итог в карточке ремонта, в
    строке списка и в статистике машины за тот же год → везде 1,00 €, без расхождения в цент.

### Карточка ремонта

11. Мастер — карточка ремонта «В работе» — нажимает «Шаг назад» → диалог с длинным текстом
    читается (переносы строк), этап становится «Новый», машина — «Сломана».
12. Мастер — «Новый» ремонт, вернувшийся из работы с запчастями — смотрит блок «Запчасти» → у
    каждой запчасти есть «Убрать», у запчасти без цены — «Внести цену»; кнопок «Добавить со
    склада» и «Разовая покупка» нет. Убирает все запчасти → складские возвращаются на склад.
    Кнопки «Удалить» у такого ремонта нет и после этого (было складское списание — история склада
    хранится): его отменяют кнопкой «Отменить ремонт».
13. Мастер — «Новый» ремонт только с разовой запчастью — убирает её → появляется «Удалить»,
    ремонт удаляется.
14. Мастер — карточка записанной работы, у которой отмечены пункты регламента, а один из них с
    тех пор сдвинул другой ремонт — нажимает «Удалить» и подтверждает → сразу открывается список
    ремонтов, сверху жёлтый блок «Ремонт удалён» со списком пунктов, которые не откатились;
    «Понятно» его убирает. Страницы «не найдено» по пути не видно; «назад» в браузере не ведёт на
    удалённый ремонт.
15. Мастер — карточка нового пустого ремонта — нажимает «Удалить» → открывается список ремонтов
    без жёлтого блока.
16. Мастер — шторка «Добавить со склада» на телефоне — вводит количество с клавиатуры, листает
    список → шторка не закрывается, пока идёт запись; списание проходит один раз.
17. Мастер — «Записать выполненную работу» на узком экране — добавляет строки запчастей → строки
    не разваливаются, ошибки стоят у своей строки.
18. Мастер — карточка записанной работы — открывает «Поправить данные» → под заголовком
    сказано, что пробег здесь не правится: «отмени или удали запись и запиши работу заново».
    У завершённого ремонта (не записанной работы) этой кнопки нет — он закрыт (253), см. раздел
    «Закупки, закрытый ремонт, акт».
19. Мастер — записанная работа — нажимает «Отменить» → подсказка не обещает «можно вернуть»;
    отменённую запись без складских запчастей можно удалить.
20. Мастер — завершённый ремонт, у которого шаг назад не вернул пункт регламента — делает «Шаг
    назад» (и отдельно — отмену) → жёлтый список «не откатилось» остаётся на экране, пока не
    нажмёшь «Понятно».
21. Мастер — три ремонта: гарантия на работу действует / истекла / «по гарантии» — смотрит список
    и карточки → «Гарантия на работу до …», приглушённое «истекла …» и отдельная отметка «по
    гарантии»; фильтр «на гарантии» оставляет только действующие.
22. Мастер — ремонт на архивной или переданной машине — открывает карточку → «Шаг назад» и
    «Вернуть из отмены» не предлагаются, есть пометка «Машина в архиве — ремонт можно только
    закрыть».
23. Наблюдатель — карточка ремонта «В работе» — открывает → всё видно, ни одной кнопки действия.
24. Только чтение — «Ремонты» и карточка ремонта — открывает → красная строка «только чтение»,
    кнопок действия нет, в том числе «Удалить» у автора.

### Карточка машины

25. Диспетчер — карточка машины с открытым ремонтом, телефон и компьютер — открывает → блок
    «Открытый ремонт» под шапкой (два ремонта — оба видны), «Изменить статус» выключен с
    объяснением, в форме «Изменить» статус неактивен.
26. Диспетчер — карточка машины — «⋯ → Добавить ремонт» у машины с открытым ремонтом → в шторке
    предупреждение «у машины уже есть открытый ремонт», завести всё равно можно.
27. Диспетчер — карточка машины в статусе «Сломана» в момент, когда блок открытых ремонтов не
    прочитался (строка об ошибке вместо блока) — открывает «Добавить ремонт» → в шторке запасное
    предупреждение «машина уже в ремонте или сломана». (Воспроизвести трудно; достаточно один раз
    убедиться, что обычное предупреждение из пункта 26 на месте.)
28. Диспетчер — карточка машины — смотрит «⋯» → «Добавить ремонт» есть, «Записать выполненную
    работу» нет; свой пустой ремонт удаляется из блока, чужой или с запчастями — отказ с понятной
    причиной.
29. Мастер без «Автопарка» — карточка машины — нажимает «Открыть в Мастерской» и ссылку ремонта в
    истории → открывается карточка ремонта.
30. Мастер — архивная машина — открывает «⋯» и старые ссылки `?tab=repairs`, `?breakdown=1` →
    пунктов про ремонт нет, ссылки ведут на карточку машины, а не в ошибку.
31. Диспетчер — возврат машины актом при открытом ремонте — проводит акт → акт проходит, статус
    не меняется, карточка это объясняет.
32. Диспетчер — карточка машины после того, как мастер завершил ремонт — обновляет страницу →
    статус вернулся к тому, что был до ремонта (не обязательно «На базе»), блок «Открытый
    ремонт» исчез.

### Закупки, закрытый ремонт, акт (добавлено 11.10 после просмотра сборки)

- Мастер — «Мастерская» → «Закупки» в пустой фирме → «Закупок пока нет» и кнопка «＋ Закупка».
- Мастер — «＋ Закупка»: позиция из списка, 20 л по 4 € → под ценой «20 литр × 4,00 € = 80,00 €»;
  после сохранения форма осталась открытой с той же датой и поставщиком.
- Мастер — вносит закупку той же позиции дороже → у строки красное «+… € (+… %)».
- Мастер — у закупки «Это ошибка» с причиной → строка зачёркнута, сумма года и поставщика
  уменьшилась, «Последняя цена» в карточке позиции — от предыдущей закупки.
- Мастер — приход «Остаток / корректировка» → в «Закупках» его нет, в карточке позиции есть,
  остаток вырос.
- Мастер — «Поставщики»: «ATU» и «A.T.U.» — одна строка; нажал — список отфильтрован.
- Наблюдатель и «только чтение» — «Закупки» и карточка позиции → всё видно, кнопок нет.
- Мастер — карточка позиции → «Куда ушло»: расход в ремонт с номером машины и ссылкой;
  «Закуплено + Остаток/корректировка − Ушло в ремонты − Списано = Остаток».
- Мастер — завершённый ремонт → нет «Убрать» и добавления запчастей; есть пояснение,
  «Поправить счёт и стоимость» и «Шаг назад». «Поправить счёт и стоимость»: в форме только
  стоимость, сервис, № счёта, гарантия; после сохранения в журнале этапов строка «Изменён».
- Мастер — у завершённого ремонта запчасть «цена неизвестна» → «Внести цену» работает, один раз.
- Мастер — «Шаг назад» у завершённого → подтверждение говорит про пункты регламента, «Общее
  ТО» и итоговый пробег; после шага «Завершить»: подставлены прежние дата, стоимость, счёт,
  гарантия, итоговый пробег и галочки; «Общее ТО» пусто, жёлтая строка об этом говорит.
- Мастер — тот же шаг назад, когда пункт регламента с тех пор закрыл более поздний ремонт →
  пункт не отмечен и назван серой строкой «Не подставлены, потому что…».
- Мастер — завершённый ремонт на архивной машине → «Поправить счёт и стоимость» есть, «Шага
  назад» нет.
- Мастер — машина без пробега (из импорта) → в форме ремонта поле пробега пустое, подсказка
  «Пробег у машины ещё не внесён»; ноль не принимается.
- Мастер — фирма без машин → вместо формы ремонта «В автопарке ещё нет машин».
- Мастер — завершённых больше 50 → строка граничного месяца показывает настоящие число и
  сумму и «Показано N из M».
- Мастер — «Закупки» открыты на прошлом году, закупка сегодняшней датой → после сохранения
  список переходит на текущий год, строка видна.
- Мастер — записанная работа → «Поправить данные» на месте, как раньше.
- Мастер — завершённый ремонт → «Открыть акт ремонта» → документ в новой вкладке, «Поделиться»
  отдаёт файл; у открытого ремонта кнопки нет.
- Диспетчер с «Автопарком» без «Мастерской» — история машины → значка акта у ремонта нет;
  мастер — значок есть и открывает акт.
- Мастер — «Ремонты»: завершённые сложены по месяцам, строка месяца с числом и суммой;
  под фильтром по этапу или машине месяцы раскрыты.

### Стыки с топливом и пробегом (после слияния main)

- Мастер — завершает ремонт с итоговым пробегом выше текущего → «Авто Check-up» → машина →
  журнал пробега: строка подписана «ремонт», под ней «исправляется в самом ремонте», кнопки
  «Аннулировать» нет. «Топливо» → месяц → шаг «Пробег»: последнее показание — от ремонта.
- Мастер — ошибся в итоговом пробеге → шаг назад в ремонте → точка из журнала ушла, пробег
  машины вернулся; завершает заново с верным числом.
- Сотрудник с «Топливом» — машина в ремонте заправлена → в месяце аудита находка «заправка,
  когда машина не на ходу»; после завершения ремонта и пересчёта новых таких находок нет.

### Склад и оборудование

33. Мастер — «Склад» — смотрит позиции «ниже минимума» и «в минусе»; на узком экране открывает
    форму позиции → отметки на месте, поля годов выпуска не разваливаются.
34. Мастер — позиция в литрах с остатком 0,7 л (после списания 4,3 л в ремонт) — открывает
    карточку позиции и шторку быстрых действий → остаток напечатан «0,7», а не «1»; списывает
    0,7 → остаток 0.
35. Мастер — позиция в литрах с остатком −0,3 л — вносит приход 0,3 → остаток 0, отметка
    «остаток не сходится» исчезает. Поле количества принимает сотые (0,25).
36. Мастер — позиция в штуках или комплектах — вводит 0,5 в приход, затем в списание → отказ
    «Штуки и комплекты — только целым числом», запись не создаётся.
37. Мастер — карточка позиции — вкладка «Списать без ремонта» (длинная немецкая подпись) без
    причины → отказ с причиной; с причиной — расход записан.
38. Мастер — «Склад» с фильтром по модели и открытым архивом — меняет модель → «архив» не
    сбрасывается.
39. Мастер — оборудование, проверка UVV — выбирает дату в будущем → поле не даёт, сообщение
    понятное, экран не падает.
40. Только чтение — «Склад» и «Оборудование» — открывает → красная строка «только чтение», как на
    ремонтах; форм нет.
41. Наблюдатель — «Склад» — нажимает на позицию → открывается карточка без форм прихода и
    списания.

### Напоминания: кто что получает

42. Ответственный за строку «Ремонт» в «Ответственных» (с правом «Мастерская») — колокольчик под
    любой локацией фирмы → видит «ниже минимума», «Остаток не сходится — внеси закупку», срок UVV,
    гарантию оборудования и гарантию на работу; каждая строка одна, а не по разу на локацию.
43. Мастер с правом, но не ответственный — колокольчик → этих строк у него нет.
44. Владелец — фирма, где ответственный не назначен или у назначенного нет права на
    «Мастерскую» — колокольчик → строки приходят владельцу.
45. Ответственный — активна головная организация, ремонт с гарантией на работу сделан на машине
    депо, срок истекает в ближайшие 30 дней → строка «гарантия на работу до …» есть и под головной
    организацией, и под депо; ссылка открывает ремонт.
46. Ответственный — колокольчик на немецком и на русском — отрицательный остаток → число с запятой
    («-0,5»).
47. Диспетчер — машина в статусе «Сломана» или «На ремонте» — колокольчик → напоминаний «скоро ТО»
    и пунктов регламента по ней нет; после завершения ремонта они возвращаются.

### Выгрузка и досье

48. Мастер — «Ремонты» → выгрузка в Excel → файл открывается; есть колонка «Запчастей без цены»
    рядом с «Итого»; у ремонта с запчастью без цены в ней 1, у отменённого — 0 и нулевые суммы.
49. Мастер — выгрузка в PDF, среди ремонтов есть запись с длинным описанием (две-три строки) →
    таблица помещается на страницу, длинное описание переносится, колонки справа не обрезаны
    (колонок стало 22 — смотреть именно правый край).
50. Сотрудник с правом «Отчёты», без «Мастерской» — выгрузка ремонтов → в файле только ремонты его
    локаций.
51. Сотрудник с правом «Отчёты» — досье машины с ремонтами за период — сравнивает «Ремонты и
    расходы» с суммой тех же ремонтов в списке мастерской **за тот же период** → суммы совпадают
    до цента; запчасти без цены названы отдельной строкой.
52. Сотрудник без «Отчётов» и без «Мастерской» — адрес выгрузки ремонтов руками → отказ с
    причиной, не пустой файл.

### Ассистент

53. Мастер — «Сколько потратили на ремонт KEP-12?» → называет сумму «за всё время», открытые
    ремонты — отдельно; если сверяешь со статистикой списка — сравнивать год к году, ассистент
    объясняет разницу периодом, а не настаивает на своём числе.
54. Мастер — вопрос, на который он пишет свой запрос («расходы на ремонт по месяцам») → отвечает,
    а не сдаётся после трёх попыток.
55. Мастер — «Заверши ремонт KEP-12, пробег 100» при пробеге ремонта выше → переспрашивает
    пробег, карточку не показывает.
56. Мастер — «Заведи ремонт на KEP-12, пробег 100» при пробеге машины выше → переспрашивает
    пробег с обоими числами, карточку не показывает.
57. Мастер — «Заведи ремонт на KEP-12» у машины с открытым ремонтом → в карточке предложения
    строка «У машины уже есть открытый ремонт. Завести ещё один всё равно можно».
58. Мастер — «Заверши ремонт KEP-12» → в карточке предложения «Машина вернётся к прежнему
    статусу…», а не «на базу»; в ответах раздел называется «Мастерская», статус — «На ремонте».
59. Аккаунт платформы — платформенный кабинет → «Статистика» (по фирмам и по людям) после дня
    работы мастерской → отмена, возврат из отмены, удаление, правка ремонта и действия с запчастями
    подписаны словами («Отменили ремонт», «Убрали запчасть из ремонта»), а не кодом.

## «Что нового»

Заметка готова и закоммичена: v0.69.0, восемь пунктов в шести локалях
(`src/lib/i18n/messages.ts`, `whatsNew1…8`), запись в `CHANGELOG.md`, версия плашки в
`src/lib/whats-new.ts`. В день выпуска править её не нужно; если выпуск будет не 12.10 —
поправить дату в заголовке записи журнала.

## Что осталось на потом (решать тебе)

Статус сверен с кодом и журналом 18.10.2026. Закрыто: 1, 3, 5, 6, 9, 10, 17, 18, 20.
Открыто: 2, 4, 14, 15; ждут решения владельца: 11, 12, 13, 16; п. 19 не делаем — гейт подписки
во всём продукте живёт в коде, не в базе; п. 7 и 8 — справка, не задачи. Разбор хвостов —
`docs/superpowers/specs/2026-10-12-workshop-tails-design.md` § 3.

1. **Закрыто в v0.70.1 (255):** барьер на всех 25 вью `ai.*`, сторож `ai-views-barrier.test.ts`. — **`security_barrier` на каждой вью `ai.*`** — отдельной миграцией. Сейчас он стоит только на
   трёх вью мастерской. Пока его нет на остальных, у запроса ассистента остаётся узкий канал
   узнать что-то о чужих строках по коду ошибки и времени ответа.
2. **Открыто:** таймаут работает от роли (8 с); правка на уровне роли/PostgREST, не мастерской. — **Таймаут 4 секунды в `ai.run_query`** не ограничивает сам вызов, в котором выставлен:
   действует таймаут роли. Было и до этой работы.
3. **Закрыто в v0.70.1:** вкладка, плитка, отчёт и действия ассистента решают по фирме (`companyModuleLevel`); вопросы ассистенту по данным мастерской — по-прежнему по активной локации. — **Право по активной локации против права по фирме.** Страницы и действия «Мастерской»
   решают по фирме целиком, а вкладка «Мастерская» в нижней навигации, плитка в «Инструментах»,
   карточка в центре отчётов и набор инструментов ассистента — по активной локации. Мастер с
   правом в другом депо зайдёт по ссылке, но вкладки не увидит.
4. **Открыто (18.10):** `src/app/(app)/fleet/[id]/page.tsx` по-прежнему решает права и читает машину по активной локации (`session.organization.id`); запись другой локации из головной открывается переходом в неё. Связано с этапом 2 вида фирмы (`specs/2026-10-12-company-view-design.md`). — **Карточка машины** открывается по правам активной локации — та же история.
5. **Закрыто в v0.69.0 (e9ce3dd7):** источник «ремонт» подписан (`odoSourceRepair`). — **Журнал пробега в аудите топлива** (`src/lib/fuel-audit/odometer-journal.ts`): у источника
   «ремонт» нет подписи, точка показывается кодом.
6. **Закрыто в v0.70.1 (255, `voids_id`):** «Это ошибка» в журнале проверок. — **Ошибочную проверку UVV нельзя отменить** — было и раньше, не из этого выпуска.
7. **Удаление фирмы без депо** раньше зависело от порядка системных триггеров — исправлено в 249.
8. **Коммит `8d0f3904`** смешал две задачи (два агента писали в один индекс git). Перед
   слиянием его можно разделить, если хочется чистую историю; на код это не влияет.
9. **Закрыто в v0.69.0 (252):** `ai.stock` берёт последний неотменённый приход без ремонта — как экран склада. — **«Последняя цена» в вью `ai.stock`** берёт любой приход с ценой, включая возврат запчасти из
   ремонта; экран склада и списание в ремонт берут последнюю ЗАКУПКУ. Расхождение редкое
   (нужен возврат запчасти по другой цене), чинится в миграции — 249 в этой волне не трогали.
10. **Закрыто в v0.70.1 (3fbd3ada):** мёртвый ключ удалён, в коде `workshopWarranty` не встречается. — **Ключ словаря `workshopWarranty`** после удаления плитки гарантий нигде не показывается;
    его держит только сторож глоссария (`src/lib/i18n/glossary.ts`). Сторожа стоит перевесить на
    живой ключ (`wsWarrantyWorks`) и удалить мёртвый.
11. **Выгрузка ремонтов открыта не только «Мастерской», но и «Отчётам».** Человек с правом на
    «Отчёты» без права на мастерскую выгружает ремонты своих локаций (со стоимостью работы).
    Так было и до этой работы; если стоимость ремонтов должна видеть только мастерская — это
    отдельное решение.
12. **Немецкие слова.** Кнопка называется «Ausgeführte Arbeit erfassen» (длинно на телефоне), а
    метка причины «Defekt» стоит рядом со статусом машины «Außer Betrieb» — два разных слова про
    одно событие. Оставлено по глоссарию; если водители и мастера путаются — менять в глоссарии.
13. **«Сломана» без ремонта тоже гасит напоминания о сервисе.** Напоминания «скоро ТО» и пункты
    регламента гаснут по статусу машины. Машину, которую перевели в «Сломана» / «На ремонте»
    вручную (ремонта нет), они тоже не тревожат, пока статус не сменят.
14. **Локацию нельзя удалить, пока в ней лежит карточка машины с ремонтом, по которому списывали
    со склада** — даже архивная или переданная в связанную фирму. Сначала карточку переносят в
    другую локацию. Экран платформы объясняет причину, но самого переноса «в один клик» нет.
15. **Ассистент не ищет по тексту с двойной кавычкой или знаком `$`.** Такой запрос он отвергает
    до базы с понятной причиной (это плата за защиту запросов). Название вроде `Felge 16"` через
    ассистента не найти — только на экране.
16. **На экране «Мастерская», а ты говоришь «Веркштат».** В русской локали раздел назван
    «Мастерская» (в немецкой — «Werkstatt»). Если в русской тоже нужно «Веркштат» — это правка
    словаря и справочника ассистента.
17. **Закрыто, не воспроизводится:** `restoreVehicle` (`src/lib/actions/fleet.ts`) пишет `status` в том же UPDATE, что снимает `is_archived`, и триггер `vehicles_repair_status_hold` (248) приводит статус к открытым ремонтам. — **Возврат машины из архива не пересчитывает её статус.** Удержание статуса ремонтом срабатывает
    при смене статуса. Машину вернули из архива, а ремонт по ней закрыли, пока она была в архиве, —
    статус останется прежним («Сломана»), его меняют руками.
18. **Закрыто в v0.70.1 (255):** под госномером — номер парка и локация. — **Вкладка «Регламент» подписывает машину госномером, а не номером парка:** функция мастерской,
    которая отдаёт машины мастеру из другого депо, номера парка не возвращает.
19. **База принимает запись в мастерскую и при подписке «только чтение».** Запрет стоит в коде
    приложения (кнопок нет, действия отказывают), сами функции базы подписку не проверяют.
20. **Закрыто в v0.70.1:** напоминание по машине другой локации — с госномером. — **Напоминание о гарантии на работу по машине чужой локации** приходит без госномера в
    заголовке («Гарантия на работу»), если у получателя нет доступа к этой локации: ссылка ведёт
    в ремонт, номер виден там.
