-- 237. Связанные фирмы: журнал передач (company_transfers) и передача машины
-- в связанную фирму — превью и сама передача, «как мяч».
--
-- Зачем: связка (236) открывает двум фирмам одного владельца передачу машин и
-- вещей. Переезд между локациями (132/187) тут не годится: он переписывает
-- organization_id вместе с историей, а между юрлицами история — учёт фирмы А
-- (HGB 10 лет) и остаётся у неё. Передача создаёт НОВУЮ запись у получателя,
-- архивирует источник и пишет строку журнала. Возврат в фирму, где машина уже
-- была, оживляет её прежнюю карточку, а не плодит копию.
-- Спек: docs/superpowers/specs/2026-10-07-linked-companies-design.md,
-- § «Передача: общее», § «Машина», § «Возврат («как мяч»)», § «Права и RLS»,
-- § «Три моста».
--
-- Решения владельца 07.10 (№ 2, 5, 6, 8 спека) и прогулки:
--   • ИСТОРИЯ ОСТАЁТСЯ У А. Уезжает «паспорт» машины: госномер, VIN, марка/
--     модель/год, тип, класс, топливо, бак, комплектация и оснащение, масса,
--     владение, `in_fleet_since`, интервал ТО; пробег — закрывающей точкой у А
--     и стартовой у Б (новый источник 'transfer' в проверке 157); документы —
--     ЗАКРЫТЫЙ СПИСОК `tuv_hu`, `warranty` (техника машины, а не договоры
--     фирмы); точки регламента — по совпадению пункта регламента Б (марка/
--     модель/название/годы, как itemAppliesTo); срок огнетушителя — стартовой
--     отметкой (строкой обхода у Б); открытые отметки повреждений — снимком.
--     Остаются у А: заправки, ремонты, обходы, акты повреждений с подписями,
--     передачи водителям, ДТП, штрафы, страховые полисы, Zulassung, лизинг и
--     прочие документы, задачи, журнал статусов, журнал пробега, журнал KEPgeo,
--     точки регламента без пары у Б.
--   • ОТКАЗЫ, ПОКА НЕ ЗАКРЫТО (каждый своим кодом): машина выдана водителю
--     (сначала акт возврата — урок 05.10), открытые ремонты, неподписанные
--     осмотры повреждений (черновик или без подписи проверяющего — «лёгкий»
--     осмотр мастера замены, ждущий дозаполнения), открытые задачи; у
--     получателя живая машина с тем же госномером или VIN.
--   • ЧТО ИЗМЕНИТСЯ: номер парка — из счётчика получателя (старый — в журнале);
--     тур снят (тур — договор А с GLS/DPD); будущие отметки E/W/S (217) у А
--     сняты строкой «авто» и перечислены в превью; сегодняшняя остаётся — день
--     машина ещё отработала у А. В А — архив, статус out_of_service, событие
--     `transferred_out`; у Б — `transferred_in` (при возврате — `returned_in`).
--   • ВОЗВРАТ («как мяч»): у каждого объекта один `object_key` через всю цепочку
--     передач (новый `gen_random_uuid()` при первой передаче, дальше — из
--     прежней строки журнала). Возврат — архивная машина ФИРМЫ-получателя
--     (любой её организации) с тем же ключом в журнале: она оживает в своей
--     прежней локации со своим id и номером парка; пробег, сроки, повреждения,
--     документы обновляются так же, как при передаче, без дублей (документ с
--     тем же doc_type+expires_on и отметка с той же геометрией уже есть).
--     `returns_transfer_id` — последняя передача объекта ИЗ этой фирмы.
--     Тур и снятые отметки дня не восстанавливаются — превью их не обещает.
--   • ПРАВО: правка автопарка ЧЛЕНСТВОМ в организации-источнике и в
--     организации, где машина окажется (`transfer_can_edit`). Сознательно не
--     `current_user_can_edit_module`: тот пускает сеанс поддержки провайдера, а
--     спек говорит «сеанс поддержки передавать не может». Подписка (read-only)
--     проверяется гардом в действии (`canEditModule`), как везде.
--   • ФАЙЛЫ копирует приложение сервисным клиентом ДО вызова: превью отдаёт
--     `documents_to_copy`, действие кладёт копии под
--     `<target_org>/<target_vehicle_id>/…` (так их проверяет
--     vehicle-documents.ts) и передаёт пары {id, storage_path}. Набор id обязан
--     совпасть с `documents_to_copy`, иначе `invalid_argument` — тихой потери
--     файла не бывает. id новой машины приложение выбирает само
--     (`p_new_vehicle`), чтобы папка файлов совпала с карточкой.
--
-- Решения контролёра плана (07.10):
--   • A: отказы с значением — `plate_taken:<госномер>`, `vin_taken:<VIN>`,
--     `unsigned_damage:<ГГГГ-ММ-ДД>` (решение AA, финальное ревью 08.10: день самого
--     раннего неподписанного акта — у импортированного акта напоминания нет, и без
--     даты человек не нашёл бы, что дозаполнять); остальные коды без значения. Превью отдаёт `blockers` в той же форме `<code>[:value]`;
--     передача поднимает ПЕРВЫЙ из них.
--   • C: отказы трекера (`tracker_lock_schedule`, `tracker_live_link`) здесь НЕ
--     считаются — графики ночной блокировки живут во внешнем Telematic, их
--     читает приложение (задача 6). Превью только сообщает `tracker_stays`.
--   • F: обе функции зовутся сессией человека (`verified_uid()`), не сервисной
--     ролью: без uid обе отвечают `not_found`/`forbidden`.
--   • `company_transfers.kind` сразу знает оба вида — 238 таблицу не трогает.
--
-- Сознательные отступления от шаблона миграции:
--   • журнал БЕЗ `organization_id`: строка принадлежит двум фирмам сразу
--     (`source_org`, `target_org`), RLS смотрит на обе. Ссылки на организации и
--     связку — `on delete set null`, и снимок названий `source_name`/
--     `target_name`: удаление фирмы платформой не стирает журнал второй стороны
--     (обещано в шапке 236). `source_id`/`target_id` — без внешнего ключа: это
--     запись любого вида (машина, вещь), и удаление записи не должно падать о
--     журнал;
--   • `transferred_by` — `on delete set null`, по тому же доводу DSGVO, что
--     авторы шагов связки в 236; факт, время и стороны остаются;
--   • ПИШУТ ТОЛЬКО ФУНКЦИИ. У authenticated — только SELECT, политик записи
--     нет; триггер `company_transfers_append_only` держит журнал и от сервисной
--     роли (как 217): правка и удаление запрещены, кроме обнуления ссылок
--     каскадом `on delete set null`;
--   • ни одной межфирменной ссылки в прикладных таблицах (§ «Три моста»): в
--     `vehicles` не копируются `tour_id`, `gls_tour_number` (текстовая копия
--     тура), `replacement_suggested_vehicle_id` (машина А), водитель. Колонки
--     машины перечислены ЯВНО: новая колонка `vehicles` по умолчанию НЕ
--     уезжает — молчаливая утечка ссылки хуже недостающего поля; решать по
--     каждой новой колонке здесь;
--   • `vehicle_damage_inspections.origin` ('inspection' | 'transfer'): снимок
--     повреждений у получателя — не осмотр, подписи под ним нет и не будет.
--     Без пометки он навсегда висел бы «неподписанным» и сам блокировал бы
--     следующую передачу; экран повреждений (задача 9) по ней же подпишет
--     «перенесено при передаче»;
--   • фото отметок в снимок не копируются (`photo_url = null`): оригиналы — в
--     архиве А, видны через «Прошлую историю»;
--   • `vehicle_inspections.origin` ('inspection' | 'transfer'): срок огнетушителя
--     переносится строкой обхода с origin = 'transfer'. КОНТРАКТ для приложения
--     (задача 9): такие строки НЕ обход — график обходов («последний обход»,
--     inspection/query.ts), отчёты и счётчики обходов их пропускают, а срок
--     огнетушителя (`fire_extinguisher_due`, currentFxDue) читается и из них.
--     До задачи 9 строка видна как обход от даты последнего обхода А. Страж
--     обходов 211 пересоздан с `origin` в обоих сравнениях — пометку не
--     переписать прямым UPDATE (перечень полей — из 211, последней редакции).
--
--   • ЦЕПОЧКА ДЛЯ «ПРОШЛОЙ ИСТОРИИ» — `transfer_chain(object_key)` (решение W
--     контролёра, 08.10): RLS журнала показывает члену фирмы В только строку Б→В,
--     а спек обещает цепочку целиком (архивная карточка А иначе сказала бы «сейчас в
--     Б», когда машина давно в В). Функция отдаёт ВСЕ строки цепочки, но только тому,
--     кто по правилу RLS журнала видит хотя бы одну её строку; иначе — пусто. У
--     каждой стороны строки id организации и записи обнуляются, если у вызывающего
--     к ней нет доступа (он не её активный член и не читает там модуль вида):
--     названия и даты приходят всегда. Настоящая граница — строки, которые RLS ему
--     не показывает (передачи между чужими фирмами): их id он не узнаёт ниоткуда. В
--     строках, касающихся его фирмы, функция тоже обнуляет чужую сторону, но эти id и
--     так видны ему прямым чтением журнала по RLS — там обнуление лишь единообразие.
--
-- Сознательно оставлено (ревью 07.10):
--   • `manifest` хранит счётчики «Останется у А» и виден обеим сторонам — так
--     задумано спеком (§ «Журнал передач»: «счётчики того, что осталось»): Б
--     узнаёт только числа, не строки;
--   • подписка (read-only/blocked) проверяется в приложении (`canEditModule` в
--     задаче 6): хелпера подписки в базе нет — норма проекта;
--   • `transfer_can_edit` — зеркало `current_user_can_edit_module` БЕЗ ветки
--     сеанса поддержки (спек: сеанс поддержки передавать не может). Меняется
--     корневой хелпер (владелец, admin, имена прав) — править и этот;
--   • данные фирмы-получателя превью считает и отдаёт ТОЛЬКО при активной связке
--     и праве в обеих организациях: возврат, прогноз номера, регламент Б,
--     госномер/VIN, дубли документов и отметок, `target_org`/`target_vehicle_id`.
--     Иначе — отказы и сведения об источнике, которые вызывающий и так видит.
--
-- `update … set organization_id` в этой миграции нет нигде (сторож 194 не
-- затронут, договорённость с «Локациями» п. 4.2); `move_*` не переопределяются.
-- Проверку источника пробега пересоздаём по перечню из 157 — последней
-- миграции, где она определена, — плюс 'transfer'.
--
-- Коды отказов (raise exception '<code>'): not_found, invalid_argument,
-- same_company, link_inactive, forbidden, handed_out, open_repairs,
-- unsigned_damage:<день акта>, open_tasks, plate_taken:<госномер>, vin_taken:<VIN>.
--
-- Флаг транзакции `kepwise.company_transfer` = 'on' ставит transfer_vehicle_to_company
-- на время записи: по нему страж «как мяч» из 238 (company_transfer_lock) пускает
-- оживление прежней карточки при возврате. Снимается до выхода из функции.
--
-- Проверка после применения (облако):
--   select
--    to_regclass('public.company_transfers') is not null as journal,                           -- true
--    (select count(*) from pg_policies where tablename = 'company_transfers') as policies,        -- 1
--    has_table_privilege('authenticated', 'public.company_transfers', 'INSERT') as ins_open,      -- false
--    has_table_privilege('authenticated', 'public.company_transfers', 'UPDATE') as upd_open,      -- false
--    has_table_privilege('authenticated', 'public.company_transfers', 'SELECT') as sel_open,      -- true
--    pg_get_constraintdef((select oid from pg_constraint
--      where conname = 'vehicle_odometer_entries_source_check')) like '%transfer%' as odo_src,   -- true
--    (select count(*) from information_schema.columns where table_name = 'vehicle_damage_inspections'
--      and column_name = 'origin') as dmg_origin,                                                -- 1
--    has_function_privilege('authenticated',
--      'public.transfer_vehicle_to_company(uuid,uuid,jsonb,uuid)', 'EXECUTE') as fn_open,         -- true
--    has_function_privilege('anon',
--      'public.vehicle_transfer_preview(uuid,uuid)', 'EXECUTE') as anon_preview,                  -- false
--    has_function_privilege('authenticated', 'public.transfer_chain(uuid)', 'EXECUTE') as chain_fn,  -- true
--    has_function_privilege('anon', 'public.transfer_chain(uuid)', 'EXECUTE') as chain_anon;         -- false

begin;
set local lock_timeout = '5s';

-- ═══ Журнал передач ══════════════════════════════════════════════════════════

create table public.company_transfers (
  id uuid primary key default gen_random_uuid(),
  link_id uuid references public.company_links (id) on delete set null,
  kind text not null check (kind in ('vehicle', 'inventory_item')),
  -- Один на объект через всю цепочку передач: по нему возврат находит прежнюю
  -- карточку даже после А→Б→В→А.
  object_key uuid not null,
  source_org uuid references public.organizations (id) on delete set null,
  source_id uuid not null,
  target_org uuid references public.organizations (id) on delete set null,
  target_id uuid not null,
  -- Снимок названий фирм: журнал читается и после удаления одной из них.
  source_name text not null default '',
  target_name text not null default '',
  transferred_by uuid references auth.users (id) on delete set null,
  transferred_at timestamptz not null default now(),
  -- Состав экрана передачи в момент передачи: что уехало, что осталось, что изменилось.
  manifest jsonb not null default '{}'::jsonb,
  returns_transfer_id uuid references public.company_transfers (id) on delete set null
);

create index company_transfers_target_idx on public.company_transfers (target_org, target_id);
create index company_transfers_source_idx on public.company_transfers (source_org, source_id);
create index company_transfers_object_idx on public.company_transfers (object_key, transferred_at);
-- transfer_object_key ищет `source_id = X or target_id = X` без организации;
-- link_id и returns_transfer_id — под каскад `on delete set null`.
create index company_transfers_source_id_idx on public.company_transfers (source_id);
create index company_transfers_target_id_idx on public.company_transfers (target_id);
create index company_transfers_link_idx on public.company_transfers (link_id) where link_id is not null;
create index company_transfers_returns_idx on public.company_transfers (returns_transfer_id)
  where returns_transfer_id is not null;

alter table public.company_transfers enable row level security;

-- Читают члены стороны с правом на модуль вида: машина — автопарк, вещь — инвентарь.
drop policy if exists "members with module read company transfers" on public.company_transfers;
create policy "members with module read company transfers"
  on public.company_transfers for select to authenticated
  using (
    (source_org is not null and public.current_user_has_module(
       source_org, case kind when 'vehicle' then 'fleet' else 'inventory' end))
    or (target_org is not null and public.current_user_has_module(
       target_org, case kind when 'vehicle' then 'fleet' else 'inventory' end))
  );

-- insert/update/delete-политик нет намеренно: пишут только функции передачи.
revoke all on public.company_transfers from anon, authenticated;
grant select on public.company_transfers to authenticated;

-- Append-only и для сервисной роли (как 217). Единственное исключение —
-- обнуление ссылок каскадом `on delete set null` (удалена фирма, связка, аккаунт).
create or replace function public.company_transfers_append_only()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE'
     and (to_jsonb(new) - array['link_id', 'source_org', 'target_org', 'transferred_by', 'returns_transfer_id'])
         = (to_jsonb(old) - array['link_id', 'source_org', 'target_org', 'transferred_by', 'returns_transfer_id'])
     and (new.link_id is null or new.link_id = old.link_id)
     and (new.source_org is null or new.source_org = old.source_org)
     and (new.target_org is null or new.target_org = old.target_org)
     and (new.transferred_by is null or new.transferred_by = old.transferred_by)
     and (new.returns_transfer_id is null or new.returns_transfer_id = old.returns_transfer_id) then
    return new;
  end if;
  raise exception 'company_transfers_append_only' using errcode = '42501';
end;
$$;
revoke all on function public.company_transfers_append_only() from public, anon, authenticated;

drop trigger if exists company_transfers_append_only on public.company_transfers;
create trigger company_transfers_append_only
  before update or delete on public.company_transfers
  for each row execute function public.company_transfers_append_only();

-- Цепочка передач одного объекта для «Прошлой истории» (см. шапку, решение W).
-- Доступ — правило политики журнала: член стороны с правом на модуль вида хотя бы в
-- одной строке цепочки. Id стороны (организация и запись) видны, только если
-- вызывающий — её активный член или читает модуль (`current_user_has_module`: тот же
-- круг, что у RLS журнала); иначе null. Имена — снимки, даты — как есть.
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
begin
  if p_object_key is null or public.verified_uid() is null then
    return;
  end if;
  if not exists (
    select 1 from public.company_transfers t
     where t.object_key = p_object_key
       and ((t.source_org is not null and public.current_user_has_module(
               t.source_org, case t.kind when 'vehicle' then 'fleet' else 'inventory' end))
         or (t.target_org is not null and public.current_user_has_module(
               t.target_org, case t.kind when 'vehicle' then 'fleet' else 'inventory' end)))) then
    return;
  end if;
  select coalesce(array_agg(m), '{}'::uuid[]) into v_mine from public.member_org_ids_direct() m;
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
          t.source_org is not null and (t.source_org = any (v_mine) or public.current_user_has_module(
            t.source_org, case t.kind when 'vehicle' then 'fleet' else 'inventory' end)) as s_ok,
          t.target_org is not null and (t.target_org = any (v_mine) or public.current_user_has_module(
            t.target_org, case t.kind when 'vehicle' then 'fleet' else 'inventory' end)) as t_ok
      ) side
     where t.object_key = p_object_key
     order by t.transferred_at, t.id;
end;
$$;
revoke all on function public.transfer_chain(uuid) from public, anon;
grant execute on function public.transfer_chain(uuid) to authenticated;

-- ═══ Перечисления ════════════════════════════════════════════════════════════

-- Пробег: точка 'transfer' — закрывающая у А и стартовая у Б. Перечень — из 157
-- (последняя редакция проверки) плюс новое значение.
alter table public.vehicle_odometer_entries drop constraint if exists vehicle_odometer_entries_source_check;
alter table public.vehicle_odometer_entries add constraint vehicle_odometer_entries_source_check
  check (source in ('manual', 'telematics', 'handover', 'monthly_round', 'transfer'));

-- vehicle_status_events.event_type — свободный текст (003), проверки нет: новые
-- события transferred_out / transferred_in / returned_in только используются.

-- Снимок повреждений у получателя — не осмотр (см. шапку).
alter table public.vehicle_damage_inspections
  add column if not exists origin text not null default 'inspection'
    check (origin in ('inspection', 'transfer'));
comment on column public.vehicle_damage_inspections.origin is
  '237: inspection — осмотр с подписями; transfer — снимок открытых отметок, перенесённых при передаче машины из связанной фирмы (подписей нет и не будет).';

-- Перенесённый срок огнетушителя — не обход (контракт для приложения — в шапке).
alter table public.vehicle_inspections
  add column if not exists origin text not null default 'inspection'
    check (origin in ('inspection', 'transfer'));
comment on column public.vehicle_inspections.origin is
  '237: inspection — обход; transfer — строка, перенёсшая срок огнетушителя при передаче машины из связанной фирмы. Не обход: график обходов и отчёты её пропускают, fire_extinguisher_due читается.';

-- Страж обходов (191/211): тело — из 211, последней редакции, плюс `origin` в обоих
-- сравнениях — иначе пометку «перенесено» переписали бы прямым UPDATE.
create or replace function public.vehicle_inspections_guard_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  -- Смена организации — только переезд машины (move_vehicle_to_location,
  -- security definer: current_user там postgres, а claims — 'authenticated').
  -- Под ролью клиента — отказ, и переезд тоже только «чистый»: всё прочее прежнее.
  if new.organization_id is distinct from old.organization_id then
    if current_user in ('authenticated', 'anon') then
      raise exception 'org_change_forbidden' using errcode = '42501';
    end if;
    if row(new.id, new.vehicle_id, new.inspected_on, new.odometer, new.condition, new.equipment,
           new.notes, new.inspected_by, new.created_at, new.voided_at, new.voided_by, new.void_reason,
           new.fire_extinguisher_due, new.origin)
       is distinct from
       row(old.id, old.vehicle_id, old.inspected_on, old.odometer, old.condition, old.equipment,
           old.notes, old.inspected_by, old.created_at, old.voided_at, old.voided_by, old.void_reason,
           old.fire_extinguisher_due, old.origin) then
      raise exception 'inspection_immutable' using errcode = '42501';
    end if;
    return new;
  end if;
  -- Сам обход не правится: он — запись того, что увидели в тот день.
  if row(new.id, new.vehicle_id, new.inspected_on, new.odometer, new.condition, new.equipment,
         new.notes, new.inspected_by, new.created_at, new.fire_extinguisher_due, new.origin)
     is distinct from
     row(old.id, old.vehicle_id, old.inspected_on, old.odometer, old.condition, old.equipment,
         old.notes, old.inspected_by, old.created_at, old.fire_extinguisher_due, old.origin) then
    raise exception 'inspection_immutable' using errcode = '42501';
  end if;
  -- Снять аннулирование нельзя: срок «нужен обход» воскрес бы задним числом.
  if old.voided_at is not null and (new.voided_at is distinct from old.voided_at
     or new.voided_by is distinct from old.voided_by or new.void_reason is distinct from old.void_reason) then
    raise exception 'inspection_void_cannot_be_undone' using errcode = '42501';
  end if;
  -- Причина без самого аннулирования — свободно правимый текст в журнале.
  if new.voided_at is null and (new.voided_by is distinct from old.voided_by
     or new.void_reason is distinct from old.void_reason) then
    raise exception 'inspection_void_fields_need_void' using errcode = '42501';
  end if;
  -- Аннулирует тот, кто вошёл, и с причиной.
  if new.voided_at is not null and old.voided_at is null
     and (new.voided_by is distinct from auth.uid() or btrim(new.void_reason) = '') then
    raise exception 'inspection_void_fields_need_void' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.vehicle_inspections_guard_update() from public, anon, authenticated;

-- ═══ Помощники (только для функций передачи) ═════════════════════════════════

-- Право правки модуля ЧЛЕНСТВОМ в организации. Без ветки сеанса поддержки
-- (см. шапку); владелец и admin = edit — как в current_user_can_edit_module.
create or replace function public.transfer_can_edit(p_org uuid, p_module text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.organization_members m
     where m.organization_id = p_org
       and m.user_id = public.verified_uid()
       and m.is_active
       and (m.is_owner or (m.module_access ->> 'admin') = 'edit'
            or (m.module_access ->> p_module) = 'edit')
  );
$$;
revoke all on function public.transfer_can_edit(uuid, text) from public, anon, authenticated;

-- Ключ объекта по любой записи цепочки; NULL — объект ещё не передавали.
create or replace function public.transfer_object_key(p_kind text, p_record uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select t.object_key
    from public.company_transfers t
   where t.kind = p_kind and (t.source_id = p_record or t.target_id = p_record)
   order by t.transferred_at desc
   limit 1;
$$;
revoke all on function public.transfer_object_key(text, uuid) from public, anon, authenticated;

-- Открытые отметки повреждений машины: в отправленных осмотрах и не закрытые
-- позицией ремонта (как src/lib/fleet/damage-view.ts).
create or replace function public.transfer_open_damage_marks(p_vehicle uuid)
returns setof public.vehicle_damage_marks
language sql
stable
security definer
set search_path = public
as $$
  select m.*
    from public.vehicle_damage_marks m
    join public.vehicle_damage_inspections i on i.id = m.inspection_id
   where i.vehicle_id = p_vehicle
     and i.status = 'submitted'
     and not exists (select 1 from public.vehicle_damage_repair_items it where it.mark_id = m.id);
$$;
revoke all on function public.transfer_open_damage_marks(uuid) from public, anon, authenticated;

-- Текущий срок огнетушителя по живым обходам (как currentFxDue в
-- src/lib/inspection/extinguisher.ts): последний обход без огнетушителя — срока
-- нет; с датой — она; без даты — смотрим обход раньше. Вместе со сроком —
-- дата и оснащение последнего живого обхода (для стартовой отметки).
create or replace function public.transfer_fx_state(
  p_vehicle uuid, out due date, out last_inspected_on date, out last_equipment jsonb)
language plpgsql
stable
security definer
set search_path = public
as $$
declare r record;
begin
  for r in
    select i.inspected_on, i.equipment, i.fire_extinguisher_due
      from public.vehicle_inspections i
     where i.vehicle_id = p_vehicle and i.voided_at is null
     order by i.inspected_on desc, i.created_at desc
  loop
    if last_inspected_on is null then
      last_inspected_on := r.inspected_on;
      last_equipment := r.equipment;
    end if;
    exit when (r.equipment -> 'fire_extinguisher') is distinct from 'true'::jsonb;
    if r.fire_extinguisher_due is not null then
      due := r.fire_extinguisher_due;
      exit;
    end if;
  end loop;
end;
$$;
revoke all on function public.transfer_fx_state(uuid) from public, anon, authenticated;

-- Госномер для сравнения: без пробелов и дефисов, верхний регистр.
create or replace function public.transfer_plate_key(p_plate text)
returns text
language sql
immutable
set search_path = public
as $$
  select upper(regexp_replace(coalesce(p_plate, ''), '[\s-]', '', 'g'));
$$;
revoke all on function public.transfer_plate_key(text) from public, anon, authenticated;

-- ═══ Превью передачи машины ═════════════════════════════════════════════════
--
-- Ответ:
-- { goes: { plate_number, vin, make, model, year, odometer,
--           documents: [{doc_type, expires_on, has_file}], service_points,
--           fire_extinguisher_due, damage_marks },
--   stays: { fuel_entries, repairs, inspections, damage_reports, handovers,
--            accidents, fines, insurance_policies, documents_staying, tasks },
--   changes: { fleet_number_before, fleet_number_after, tour_cleared,
--              day_marks_removed: [{day, code}], service_points_unmatched,
--              tracker_stays, marks_left_open },
--   blockers: ["<code>[:value]", …], is_return, target_org, target_vehicle_id,
--   documents_to_copy: [{id, storage_path, doc_type}] }
-- Без активной связки или без права в обеих организациях (в blockers есть
-- link_inactive/forbidden) данные получателя не считаются: is_return, target_org,
-- target_vehicle_id, goes.service_points, changes.fleet_number_after,
-- service_points_unmatched, marks_left_open — null, documents_to_copy — [].
-- Отказом-исключением отвечает только то, что не про эту машину и эту фирму:
-- not_found (машины нет, она в архиве или вызывающий её не видит; организации
-- нет), same_company (это переезд по локациям), invalid_argument.
create or replace function public.vehicle_transfer_preview(p_vehicle uuid, p_target uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := public.verified_uid();
  v public.vehicles%rowtype;
  v_src_company uuid;
  v_tgt_company uuid;
  v_tz text;
  v_today date;
  v_unsigned_on text;
  v_key uuid;
  v_ret public.vehicles%rowtype;
  v_is_return boolean := false;
  v_landing uuid;
  v_blockers text[] := '{}';
  v_linked boolean;
  v_allowed boolean;
  v_open boolean;
  v_ret_open boolean;
  v_fleet_after text;
  v_seq integer;
  v_guard integer := 0;
  v_fx record;
  v_goes jsonb;
  v_stays jsonb;
  v_changes jsonb;
  v_docs_to_copy jsonb;
  v_points_matched integer := 0;
  v_points_unmatched integer := 0;
  v_marks_go integer := 0;
  v_marks_left integer := 0;
begin
  if p_vehicle is null or p_target is null then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  select * into v from public.vehicles where id = p_vehicle;
  if not found or v.is_archived or v_me is null
     or not public.current_user_has_module(v.organization_id, 'fleet') then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  select coalesce(o.parent_id, o.id), coalesce(o.timezone, 'Europe/Berlin')
    into v_src_company, v_tz
    from public.organizations o where o.id = v.organization_id;
  v_today := (now() at time zone v_tz)::date;
  select coalesce(o.parent_id, o.id) into v_tgt_company
    from public.organizations o where o.id = p_target;
  if v_tgt_company is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if v_tgt_company = v_src_company then
    raise exception 'same_company' using errcode = '22023';
  end if;

  -- Связка: только активная (linked_company_ids смотрит status = 'active').
  v_linked := v_tgt_company in (select public.linked_company_ids(v.organization_id));
  if not v_linked then
    v_blockers := v_blockers || 'link_inactive'::text;
  end if;

  -- Возврат: архивная машина фирмы-получателя с тем же ключом объекта. Ищем
  -- только в связанной фирме: без активной связки её автопарк не наше дело.
  v_key := public.transfer_object_key('vehicle', p_vehicle);
  if v_linked and v_key is not null then
    select r.* into v_ret
      from public.vehicles r
     where r.organization_id in (select public.company_org_ids(v_tgt_company))
       and r.is_archived
       and r.id in (select t.source_id from public.company_transfers t
                     where t.kind = 'vehicle' and t.object_key = v_key
                    union
                    select t.target_id from public.company_transfers t
                     where t.kind = 'vehicle' and t.object_key = v_key)
     order by r.archived_at desc nulls last
     limit 1;
    v_is_return := found;
  end if;
  v_landing := case when v_is_return then v_ret.organization_id else p_target end;

  v_allowed := public.transfer_can_edit(v.organization_id, 'fleet')
               and public.transfer_can_edit(v_landing, 'fleet');
  if not v_allowed then
    v_blockers := v_blockers || 'forbidden'::text;
  end if;
  -- Данные фирмы-получателя считаем и отдаём только при активной связке и праве
  -- в обеих организациях: иначе превью стало бы окном в автопарк чужой фирмы.
  v_open := v_linked and v_allowed;
  v_ret_open := v_open and v_is_return;

  -- Незакрытые дела у А.
  if v.assigned_employee_id is not null then
    v_blockers := v_blockers || 'handed_out'::text;
  end if;
  if exists (select 1 from public.repairs r
              where r.vehicle_id = p_vehicle and r.status in ('open', 'in_progress')) then
    v_blockers := v_blockers || 'open_repairs'::text;
  end if;
  -- Со значением — день самого раннего такого акта (решение AA): у импортированного
  -- акта напоминания нет, и без даты человек не нашёл бы, что дозаполнять.
  select to_char(min((i.created_at at time zone v_tz)::date), 'YYYY-MM-DD') into v_unsigned_on
    from public.vehicle_damage_inspections i
   where i.vehicle_id = p_vehicle
     and (i.status = 'draft'
          or (i.origin = 'inspection'
              and not exists (select 1 from public.vehicle_damage_signatures s
                               where s.inspection_id = i.id and s.role = 'inspector')));
  if v_unsigned_on is not null then
    v_blockers := v_blockers || ('unsigned_damage:' || v_unsigned_on);
  end if;
  if exists (select 1 from public.vehicle_tasks k where k.vehicle_id = p_vehicle and k.status = 'open') then
    v_blockers := v_blockers || 'open_tasks'::text;
  end if;

  if v_open then
    if exists (select 1 from public.vehicles t
                where t.organization_id in (select public.company_org_ids(v_tgt_company))
                  and not t.is_archived
                  and public.transfer_plate_key(t.plate_number) = public.transfer_plate_key(v.plate_number)) then
      v_blockers := v_blockers || ('plate_taken:' || v.plate_number);
    end if;
    if nullif(btrim(coalesce(v.vin, '')), '') is not null
       and exists (select 1 from public.vehicles t
                    where t.organization_id in (select public.company_org_ids(v_tgt_company))
                      and not t.is_archived
                      and upper(btrim(t.vin)) = upper(btrim(v.vin))) then
      v_blockers := v_blockers || ('vin_taken:' || v.vin);
    end if;

    if v_is_return then
      v_fleet_after := v_ret.fleet_number;
    else
      -- Тот же счёт, что у next_free_fleet_number (174), без сдвига счётчика.
      select vehicle_seq into v_seq from public.organizations where id = p_target;
      loop
        v_seq := coalesce(v_seq, 0) + 1;
        exit when not exists (select 1 from public.vehicles
                               where organization_id = p_target and fleet_number = v_seq::text);
        v_guard := v_guard + 1;
        exit when v_guard > 100000;
      end loop;
      v_fleet_after := v_seq::text;
    end if;

    -- Регламент: пункт Б с той же маркой/моделью/названием, годы — как itemAppliesTo.
    select count(*) filter (where ti.id is not null), count(*) filter (where ti.id is null)
      into v_points_matched, v_points_unmatched
      from public.vehicle_service_points p
      join public.service_plan_items si on si.id = p.item_id
      left join lateral (
        select x.id from public.service_plan_items x
         where x.company_id = v_tgt_company and x.archived_at is null
           and x.make_key = si.make_key and x.model_key = si.model_key and x.title_key = si.title_key
           and ((x.year_from is null and x.year_to is null)
                or (v.year is not null
                    and (x.year_from is null or v.year >= x.year_from)
                    and (x.year_to is null or v.year <= x.year_to)))
         order by x.year_from desc nulls last, x.id
         limit 1
      ) ti on true
     where p.vehicle_id = p_vehicle;
  end if;

  -- Повреждения: при возврате — без отметок, которые там уже открыты.
  select count(*) into v_marks_go
    from public.transfer_open_damage_marks(p_vehicle) m
   where not v_ret_open or not exists (
     select 1 from public.transfer_open_damage_marks(v_ret.id) o
      where o.view = m.view and o.zone_id = m.zone_id and o.label = m.label
        and o.damage_type is not distinct from m.damage_type
        and o.mark_kind is not distinct from m.mark_kind
        and o.points is not distinct from m.points);
  if v_ret_open then
    select count(*) into v_marks_left
      from public.transfer_open_damage_marks(v_ret.id) o
     where not exists (
       select 1 from public.transfer_open_damage_marks(p_vehicle) m
        where o.view = m.view and o.zone_id = m.zone_id and o.label = m.label
          and o.damage_type is not distinct from m.damage_type
          and o.mark_kind is not distinct from m.mark_kind
          and o.points is not distinct from m.points);
  end if;

  select * into v_fx from public.transfer_fx_state(p_vehicle);

  -- Документы закрытого списка; при возврате — без тех, что уже есть.
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'storage_path', d.file_path, 'doc_type', d.doc_type)
                            order by d.doc_type, d.id)
                    filter (where d.file_path is not null), '[]'::jsonb)
    into v_docs_to_copy
    from public.vehicle_documents d
   where v_open and d.vehicle_id = p_vehicle and d.doc_type in ('tuv_hu', 'warranty')
     and (not v_ret_open or not exists (
       select 1 from public.vehicle_documents e
        where e.vehicle_id = v_ret.id and e.doc_type = d.doc_type
          and e.expires_on is not distinct from d.expires_on));

  v_goes := jsonb_build_object(
    'plate_number', v.plate_number,
    'vin', v.vin,
    'make', v.make,
    'model', v.model,
    'year', v.year,
    'odometer', v.current_odometer,
    'documents', (
      select coalesce(jsonb_agg(jsonb_build_object('doc_type', d.doc_type, 'expires_on', d.expires_on,
                                                   'has_file', d.file_path is not null)
                                order by d.doc_type, d.id), '[]'::jsonb)
        from public.vehicle_documents d
       where d.vehicle_id = p_vehicle and d.doc_type in ('tuv_hu', 'warranty')
         and (not v_ret_open or not exists (
           select 1 from public.vehicle_documents e
            where e.vehicle_id = v_ret.id and e.doc_type = d.doc_type
              and e.expires_on is not distinct from d.expires_on))),
    'service_points', case when v_open then v_points_matched end,
    'fire_extinguisher_due', v_fx.due,
    'damage_marks', v_marks_go
  );

  v_stays := jsonb_build_object(
    'fuel_entries', (select count(*) from public.fuel_entries where vehicle_id = p_vehicle),
    'repairs', (select count(*) from public.repairs where vehicle_id = p_vehicle),
    -- Строки «перенесённый срок огнетушителя» (origin = 'transfer') — не обходы.
    'inspections', (select count(*) from public.vehicle_inspections
                     where vehicle_id = p_vehicle and voided_at is null and origin = 'inspection'),
    -- Снимок, перенесённый при прошлой передаче, — не акт; считаем только акты.
    'damage_reports', (select count(*) from public.vehicle_damage_inspections
                        where vehicle_id = p_vehicle and status = 'submitted' and origin = 'inspection'),
    'handovers', (select count(*) from public.vehicle_handovers where vehicle_id = p_vehicle and status = 'submitted'),
    'accidents', (select count(*) from public.accidents where vehicle_id = p_vehicle),
    'fines', (select count(*) from public.fines where vehicle_id = p_vehicle),
    'insurance_policies', (select count(*) from public.insurance_policies where vehicle_id = p_vehicle),
    'documents_staying', (select count(*) from public.vehicle_documents
                           where vehicle_id = p_vehicle and doc_type not in ('tuv_hu', 'warranty')),
    'tasks', (select count(*) from public.vehicle_tasks where vehicle_id = p_vehicle)
  );

  v_changes := jsonb_build_object(
    'fleet_number_before', v.fleet_number,
    'fleet_number_after', v_fleet_after,
    'tour_cleared', v.tour_id is not null or nullif(btrim(coalesce(v.gls_tour_number, '')), '') is not null,
    'day_marks_removed', (
      select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'code', d.code) order by d.day), '[]'::jsonb)
        from (select distinct on (m.day) m.day, m.code
                from public.vehicle_day_marks m
               where m.vehicle_id = p_vehicle and m.day > v_today
               order by m.day, m.created_at desc, m.id desc) d
       where d.code is not null),
    'service_points_unmatched', case when v_open then v_points_unmatched end,
    'tracker_stays', exists (select 1 from public.vehicle_telematics_map t where t.vehicle_id = p_vehicle),
    'marks_left_open', case when v_ret_open then v_marks_left when v_open then 0 end
  );

  return jsonb_build_object(
    'goes', v_goes,
    'stays', v_stays,
    'changes', v_changes,
    'blockers', to_jsonb(v_blockers),
    'is_return', case when v_open then v_is_return end,
    'target_org', case when v_open then v_landing end,
    'target_vehicle_id', case when v_ret_open then v_ret.id end,
    'documents_to_copy', v_docs_to_copy
  );
end;
$$;
revoke all on function public.vehicle_transfer_preview(uuid, uuid) from public, anon;
grant execute on function public.vehicle_transfer_preview(uuid, uuid) to authenticated;

-- ═══ Передача машины ═════════════════════════════════════════════════════════
--
-- p_copied_docs — [{id, storage_path}] по `documents_to_copy` превью, копии уже
-- лежат под `<target_org>/<target_vehicle_id>/`. p_new_vehicle — id новой
-- машины (папка копий); не нужен, если копировать нечего, и при возврате.
-- Ответ: { transfer_id, target_id, target_org, is_return, fleet_number, manifest }.
create or replace function public.transfer_vehicle_to_company(
  p_vehicle uuid, p_target uuid, p_copied_docs jsonb default '[]'::jsonb, p_new_vehicle uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := public.verified_uid();
  v public.vehicles%rowtype;
  v_preview jsonb;
  v_code text;
  v_is_return boolean;
  v_landing uuid;
  v_dest uuid;
  v_dest_status public.vehicle_status;
  v_src_company uuid;
  v_tgt_company uuid;
  v_src_name text;
  v_tgt_name text;
  v_today date;
  v_link uuid;
  v_key uuid;
  v_returns uuid;
  v_docs jsonb := coalesce(p_copied_docs, '[]'::jsonb);
  v_prefix text;
  v_fx record;
  v_dest_fx record;
  v_snapshot uuid;
  v_fleet text;
  v_transfer uuid;
  v_manifest jsonb;
  v_prev_flag text := coalesce(current_setting('kepwise.company_transfer', true), '');
begin
  if v_me is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- Замок на источник: вторая вкладка ждёт и потом видит архив (not_found).
  perform 1 from public.vehicles where id = p_vehicle for update;

  v_preview := public.vehicle_transfer_preview(p_vehicle, p_target);
  if jsonb_array_length(v_preview -> 'blockers') > 0 then
    v_code := v_preview -> 'blockers' ->> 0;
    raise exception '%', v_code
      using errcode = case split_part(v_code, ':', 1)
                        when 'forbidden' then '42501'
                        when 'plate_taken' then '23505'
                        when 'vin_taken' then '23505'
                        else 'P0001' end;
  end if;

  select * into v from public.vehicles where id = p_vehicle;
  v_is_return := (v_preview ->> 'is_return')::boolean;
  v_landing := (v_preview ->> 'target_org')::uuid;

  -- Куда кладём: при возврате — прежняя карточка; иначе — новая с id из вызова.
  if v_is_return then
    v_dest := (v_preview ->> 'target_vehicle_id')::uuid;
    if p_new_vehicle is not null and p_new_vehicle <> v_dest then
      raise exception 'invalid_argument' using errcode = '22023';
    end if;
    perform 1 from public.vehicles where id = v_dest for update;
  else
    v_dest := coalesce(p_new_vehicle, gen_random_uuid());
    if exists (select 1 from public.vehicles where id = v_dest) then
      raise exception 'invalid_argument' using errcode = '22023';
    end if;
  end if;

  -- Копии файлов: ровно набор превью, каждая — под папкой получателя.
  if jsonb_typeof(v_docs) <> 'array' then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;
  v_prefix := v_landing::text || '/' || v_dest::text || '/';
  if (select coalesce(array_agg(x ->> 'id' order by x ->> 'id'), '{}') from jsonb_array_elements(v_docs) x)
     is distinct from
     (select coalesce(array_agg(d ->> 'id' order by d ->> 'id'), '{}')
        from jsonb_array_elements(v_preview -> 'documents_to_copy') d)
     or exists (
       select 1 from jsonb_array_elements(v_docs) x
        where jsonb_typeof(x) <> 'object'
           or coalesce(x ->> 'storage_path', '') not like v_prefix || '_%'
           or position('..' in x ->> 'storage_path') > 0
           or position('//' in x ->> 'storage_path') > 0)
     or (select count(distinct x ->> 'storage_path') <> count(*) from jsonb_array_elements(v_docs) x) then
    raise exception 'invalid_argument' using errcode = '22023';
  end if;

  select coalesce(o.parent_id, o.id), (now() at time zone coalesce(o.timezone, 'Europe/Berlin'))::date
    into v_src_company, v_today
    from public.organizations o where o.id = v.organization_id;
  select coalesce(o.parent_id, o.id) into v_tgt_company from public.organizations o where o.id = v_landing;
  select name into v_src_name from public.organizations where id = v_src_company;
  select name into v_tgt_name from public.organizations where id = v_tgt_company;
  select l.id into v_link
    from public.company_links l
   where l.status = 'active'
     and l.company_a = least(v_src_company, v_tgt_company)
     and l.company_b = greatest(v_src_company, v_tgt_company);

  -- Состояние у получателя: поломка остаётся поломкой, остальное — «на базе»
  -- (водителя и тура у него там нет).
  v_dest_status := case when v.status in ('in_maintenance', 'out_of_service') then v.status
                        else 'at_base'::public.vehicle_status end;

  -- Страж «как мяч» (238, company_transfer_lock) держит архивную карточку переданной
  -- машины от «Вернуть в парк» и удаления; оживить её может только эта функция —
  -- флаг транзакции, снимается до выхода.
  perform set_config('kepwise.company_transfer', 'on', true);

  -- ── Запись у получателя: новая или прежняя карточка ────────────────────────
  if v_is_return then
    update public.vehicles d
       set plate_number = v.plate_number, vehicle_type = v.vehicle_type, make = v.make, model = v.model,
           year = v.year, vin = v.vin, last_service_odometer = v.last_service_odometer,
           service_interval_km = v.service_interval_km, status = v_dest_status,
           avg_fuel_consumption = v.avg_fuel_consumption, postal_code = v.postal_code, geo_zone = v.geo_zone,
           warranty_expires_at = v.warranty_expires_at, warranty_dealer_name = v.warranty_dealer_name,
           has_scanner = v.has_scanner, has_fire_extinguisher = v.has_fire_extinguisher,
           has_cargo_net = v.has_cargo_net, has_blaue_mappe = v.has_blaue_mappe,
           equipment_custom = v.equipment_custom, vehicle_class = v.vehicle_class, fuel_type = v.fuel_type,
           tank_liters = v.tank_liters, trim = v.trim, has_warning_triangle = v.has_warning_triangle,
           has_first_aid_kit = v.has_first_aid_kit, has_hand_truck = v.has_hand_truck,
           has_safety_shoes = v.has_safety_shoes, has_safety_vest = v.has_safety_vest,
           adblue_tank_liters = v.adblue_tank_liters, battery_kwh = v.battery_kwh,
           avg_kwh_consumption = v.avg_kwh_consumption, avg_adblue_consumption = v.avg_adblue_consumption,
           gross_weight_kg = v.gross_weight_kg, ownership = v.ownership, in_fleet_since = v.in_fleet_since,
           used_for_kep = v.used_for_kep,
           is_archived = false, archived_at = null, replacement_suggested_vehicle_id = null,
           assigned_employee_id = null, tour_id = null, gls_tour_number = null
     where d.id = v_dest;
  else
    -- Колонки перечислены явно (см. шапку): новая колонка vehicles не уезжает сама.
    insert into public.vehicles (
      id, organization_id, plate_number, vehicle_type, make, model, year, vin, current_odometer,
      last_service_odometer, service_interval_km, status, avg_fuel_consumption, postal_code, geo_zone,
      warranty_expires_at, warranty_dealer_name, has_scanner, has_fire_extinguisher, has_cargo_net,
      has_blaue_mappe, equipment_custom, vehicle_class, fuel_type, tank_liters, trim,
      has_warning_triangle, has_first_aid_kit, has_hand_truck, has_safety_shoes, has_safety_vest,
      adblue_tank_liters, battery_kwh, avg_kwh_consumption, avg_adblue_consumption, gross_weight_kg,
      ownership, in_fleet_since, used_for_kep)
    values (
      v_dest, v_landing, v.plate_number, v.vehicle_type, v.make, v.model, v.year, v.vin, v.current_odometer,
      v.last_service_odometer, v.service_interval_km, v_dest_status, v.avg_fuel_consumption, v.postal_code,
      v.geo_zone, v.warranty_expires_at, v.warranty_dealer_name, v.has_scanner, v.has_fire_extinguisher,
      v.has_cargo_net, v.has_blaue_mappe, v.equipment_custom, v.vehicle_class, v.fuel_type, v.tank_liters,
      v.trim, v.has_warning_triangle, v.has_first_aid_kit, v.has_hand_truck, v.has_safety_shoes,
      v.has_safety_vest, v.adblue_tank_liters, v.battery_kwh, v.avg_kwh_consumption,
      v.avg_adblue_consumption, v.gross_weight_kg, v.ownership, v.in_fleet_since, v.used_for_kep);
  end if;
  select fleet_number into v_fleet from public.vehicles where id = v_dest;

  -- ── Пробег: закрывающая точка у А, стартовая у Б ───────────────────────────
  if v.current_odometer > 0 then
    insert into public.vehicle_odometer_entries (organization_id, vehicle_id, odometer, source, recorded_by, comment)
    values (v.organization_id, p_vehicle, v.current_odometer, 'transfer', v_me, coalesce(v_tgt_name, '')),
           (v_landing, v_dest, v.current_odometer, 'transfer', v_me, coalesce(v_src_name, ''));
  end if;

  -- ── Документы закрытого списка (при возврате — без уже имеющихся) ──────────
  insert into public.vehicle_documents (organization_id, vehicle_id, doc_type, provider, number,
                                        issued_on, expires_on, file_path, retention_until)
  select v_landing, v_dest, d.doc_type, d.provider, d.number, d.issued_on, d.expires_on,
         case when d.file_path is null then null
              else (select x ->> 'storage_path' from jsonb_array_elements(v_docs) x
                     where x ->> 'id' = d.id::text) end,
         d.retention_until
    from public.vehicle_documents d
   where d.vehicle_id = p_vehicle and d.doc_type in ('tuv_hu', 'warranty')
     and (not v_is_return or not exists (
       select 1 from public.vehicle_documents e
        where e.vehicle_id = v_dest and e.doc_type = d.doc_type
          and e.expires_on is not distinct from d.expires_on));

  -- ── Регламент: точки по совпавшим пунктам Б ────────────────────────────────
  insert into public.vehicle_service_points (company_id, vehicle_id, item_id, last_done_odometer,
                                             last_done_on, skipped_at, skip_reason)
  select distinct on (ti.id)
         v_tgt_company, v_dest, ti.id, p.last_done_odometer, p.last_done_on, p.skipped_at, p.skip_reason
    from public.vehicle_service_points p
    join public.service_plan_items si on si.id = p.item_id
    join lateral (
      select x.id from public.service_plan_items x
       where x.company_id = v_tgt_company and x.archived_at is null
         and x.make_key = si.make_key and x.model_key = si.model_key and x.title_key = si.title_key
         and ((x.year_from is null and x.year_to is null)
              or (v.year is not null
                  and (x.year_from is null or v.year >= x.year_from)
                  and (x.year_to is null or v.year <= x.year_to)))
       order by x.year_from desc nulls last, x.id
       limit 1
    ) ti on true
   where p.vehicle_id = p_vehicle
   order by ti.id, p.updated_at desc
  on conflict (vehicle_id, item_id) do update
     set last_done_odometer = excluded.last_done_odometer,
         last_done_on = excluded.last_done_on,
         skipped_at = excluded.skipped_at,
         skip_reason = excluded.skip_reason,
         set_by_repair_id = null;

  -- ── Огнетушитель: стартовая отметка, если срок у получателя другой ─────────
  select * into v_fx from public.transfer_fx_state(p_vehicle);
  select * into v_dest_fx from public.transfer_fx_state(v_dest);
  if v_fx.due is not null and v_fx.due is distinct from v_dest_fx.due then
    -- Дата — последнего живого обхода у А, а не сегодняшняя: строка переносит
    -- срок наклейки и не выдаёт себя за свежий обход у Б.
    insert into public.vehicle_inspections (organization_id, vehicle_id, inspected_on, equipment,
                                            fire_extinguisher_due, notes, inspected_by, origin)
    values (v_landing, v_dest, v_fx.last_inspected_on, coalesce(v_fx.last_equipment, '{}'::jsonb),
            v_fx.due, '', null, 'transfer');
  end if;

  -- ── Повреждения: снимок открытых отметок (при возврате — без уже открытых) ─
  if (v_preview #>> '{goes,damage_marks}')::int > 0 then
    insert into public.vehicle_damage_inspections (organization_id, vehicle_id, created_by, status,
                                                   submitted_at, origin)
    values (v_landing, v_dest, v_me, 'submitted', now(), 'transfer')
    returning id into v_snapshot;
    insert into public.vehicle_damage_marks (organization_id, inspection_id, view, zone_id, label, severity,
                                             comment, photo_url, damage_type, mark_kind, points, source)
    select v_landing, v_snapshot, m.view, m.zone_id, m.label, m.severity, m.comment, null,
           m.damage_type, m.mark_kind, m.points, m.source
      from public.transfer_open_damage_marks(p_vehicle) m
     where not v_is_return or not exists (
       select 1 from public.transfer_open_damage_marks(v_dest) o
        where o.inspection_id <> v_snapshot
          and o.view = m.view and o.zone_id = m.zone_id and o.label = m.label
          and o.damage_type is not distinct from m.damage_type
          and o.mark_kind is not distinct from m.mark_kind
          and o.points is not distinct from m.points);
  end if;

  -- ── Источник: будущие отметки дня — «авто», висящее закрепление — закрыть ──
  -- created_at = clock_timestamp(): действует последняя строка по (created_at, id),
  -- и снятие обязано быть позже отметки, даже если та поставлена этой же транзакцией.
  insert into public.vehicle_day_marks (organization_id, vehicle_id, day, code, created_by, created_at)
  select v.organization_id, p_vehicle, d.day, null, v_me, clock_timestamp()
    from (select distinct on (m.day) m.day, m.code
            from public.vehicle_day_marks m
           where m.vehicle_id = p_vehicle and m.day > v_today
           order by m.day, m.created_at desc, m.id desc) d
   where d.code is not null;

  update public.vehicle_assignments
     set released_at = now()
   where vehicle_id = p_vehicle and released_at is null;

  -- ── Источник — в архив ─────────────────────────────────────────────────────
  update public.vehicles
     set is_archived = true, archived_at = now(), status = 'out_of_service',
         tour_id = null, gls_tour_number = null
   where id = p_vehicle;
  perform set_config('kepwise.company_transfer', v_prev_flag, true);

  insert into public.vehicle_status_events (organization_id, vehicle_id, previous_status, new_status,
                                            event_type, actor_id, comment)
  values (v.organization_id, p_vehicle, v.status, 'out_of_service', 'transferred_out', v_me,
          coalesce(v_tgt_name, '')),
         (v_landing, v_dest, case when v_is_return then 'out_of_service'::public.vehicle_status end,
          v_dest_status, case when v_is_return then 'returned_in' else 'transferred_in' end, v_me,
          coalesce(v_src_name, ''));

  -- ── Журнал ─────────────────────────────────────────────────────────────────
  v_key := coalesce(public.transfer_object_key('vehicle', p_vehicle), gen_random_uuid());
  if v_is_return then
    select t.id into v_returns
      from public.company_transfers t
     where t.kind = 'vehicle' and t.object_key = v_key
       and t.source_org in (select public.company_org_ids(v_tgt_company))
     order by t.transferred_at desc
     limit 1;
  end if;

  -- Манифест — превью на момент передачи, без путей файлов А и с фактическим
  -- номером парка.
  v_manifest := (v_preview - 'documents_to_copy')
    || jsonb_build_object(
         'changes', (v_preview -> 'changes') || jsonb_build_object('fleet_number_after', v_fleet),
         'target_vehicle_id', v_dest,
         'documents_copied', jsonb_array_length(v_docs));

  insert into public.company_transfers (link_id, kind, object_key, source_org, source_id, target_org,
                                        target_id, source_name, target_name, transferred_by,
                                        transferred_at, manifest, returns_transfer_id)
  values (v_link, 'vehicle', v_key, v.organization_id, p_vehicle, v_landing, v_dest,
          coalesce(v_src_name, ''), coalesce(v_tgt_name, ''), v_me,
          -- clock_timestamp: несколько передач одной транзакцией (смоук) остаются упорядоченными.
          clock_timestamp(), v_manifest, v_returns)
  returning id into v_transfer;

  return jsonb_build_object(
    'transfer_id', v_transfer,
    'target_id', v_dest,
    'target_org', v_landing,
    'is_return', v_is_return,
    'fleet_number', v_fleet,
    'manifest', v_manifest
  );
end;
$$;
revoke all on function public.transfer_vehicle_to_company(uuid, uuid, jsonb, uuid) from public, anon;
grant execute on function public.transfer_vehicle_to_company(uuid, uuid, jsonb, uuid) to authenticated;

commit;
