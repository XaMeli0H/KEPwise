-- supabase/migrations/20261012102000_247_repair_stages_schema.sql
-- 247. Мастерская: схема ремонтов в три этапа (модуль 'maintenance').
--
-- Зачем: ремонт был одной строкой со статусом «открыт / в работе / готов», запчасти —
-- свободным списком с ценой, без связи со складом, а пункт регламента — одной ссылкой
-- на строке ремонта. Вторая из четырёх миграций (246–249) спека
-- docs/superpowers/specs/2026-10-11-workshop-company-repairs-design.md. Здесь только
-- схема, триггеры, политики и права; функции переходов (единственные писатели этих
-- таблиц) — в 248, зависимые объекты (вью ассистента, переезд машины) — в 249.
--
-- Решения владельца (11.10):
--   3.  Три этапа: новый → в работе → завершён (плюс «отменён»). Новый enum
--       repair_stage; repairs.status пересоздаётся на нём. Таблица пуста после 246.
--   5.  Сброс ТО — списком пунктов на завершении: repairs.service_item_id и
--       service_point_before уходят, их место занимает repair_service_resets
--       (несколько пунктов на ремонт, снимок точки на каждый).
--   6–8. Запчасти — со склада или разовой покупкой; строка не удаляется, «убрать» ставит
--       removed_at; списание и возврат идут движением склада со ссылкой на запчасть.
--   12. «Записать выполненную работу»: kind = 'recorded' — запись сразу завершённая,
--       статус машины не трогает.
--   15–16. Писать ремонты может и человек с одним «Автопарком», и мастер из другого
--       депо, а смена этапа трогает машину, склад и регламент разом. Поэтому прямой
--       клиентской записи нет: только select-политики, права на запись отозваны,
--       пишут функции security definer из 248.
--
-- Принцип (спек §4): ремонт принадлежит машине (organization_id, переезжает с ней —
-- 132/187) и виден всей фирме (company_id; поддерживается триггером). Организация
-- ремонта при создании обязана совпадать с организацией машины (тот же триггер).
--
-- Правило удаления: ремонт, по которому хоть раз прошло движение склада, физически не
-- удаляется никогда — 248 его отменяет. Это держат внешние ключи: repair_parts.repair_id
-- каскадный, а workshop_movements.repair_part_id — restrict.
--
-- Движение склада со ссылкой на запчасть пишут только функции 248: клиентская вставка
-- обязана идти с repair_part_id is null, а триггер сверяет фирму и позицию запчасти.
--
-- Что удалено до 249 (пересоздаёт она): вью ai.repairs — читает severity, is_service,
-- старый status и repair_parts.cost.
-- Что сломано до 249 и чинится там же: vehicle_transfer_preview (237) сравнивает
-- repairs.status с 'open' — такого значения в новом enum нет, вызов падает.
--
-- Доделка по ревью 246: журналы склада и оборудования держались «только дописываются»
-- одной RLS — права update/delete у роли оставались. Отзываем (раздел 9).
--
-- Отвергнуто: менять repair_status по месту (add value / rename) — у enum нельзя
-- убрать 'open', а таблица пуста, пересоздать чище. Отвергнуто: оставить repair_parts и
-- дописать колонки — cost и install_odometer уходят, почти все колонки новые.
--
-- Повторный запуск запрещён стражем в начале: он снова удалил бы repair_parts.
-- Модуль доступа: 'maintenance'.

begin;

-- ── 0. Стражи запуска ────────────────────────────────────────────────────────
do $$
begin
  if exists (
    select 1 from pg_type where typname = 'repair_stage' and typnamespace = 'public'::regnamespace
  ) then
    raise exception 'migration_247_already_applied'
      using detail = 'Тип repair_stage уже есть: повторный запуск удалил бы запчасти ремонтов.';
  end if;
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'workshop_movements' and column_name = 'repair_part_id'
  ) then
    raise exception 'migration_247_needs_246'
      using detail = 'Сначала 246: workshop_movements.repair_part_id ещё нет.';
  end if;
  -- 246 очистила ремонты. Если между 246 и 247 старый код завёл новый — не удаляем
  -- молча: решает владелец (удалить строки и запустить снова).
  if exists (select 1 from public.repairs) or exists (select 1 from public.repair_parts) then
    raise exception 'migration_247_repairs_not_empty'
      using detail = 'В repairs или repair_parts есть строки: после 246 их быть не должно.';
  end if;
end $$;

-- ── 1. Зависимости от уходящих колонок ───────────────────────────────────────
-- Вью ассистента (105/111) читает severity, is_service, status и repair_parts.cost.
-- Пересоздаёт 249.
drop view if exists ai.repairs;

-- Страж пункта регламента (149) жил на service_item_id — колонка уходит.
drop trigger if exists repairs_service_item_guard on public.repairs;
drop function if exists public.repairs_service_item_guard();

-- Политики 116: клиентской записи больше нет, select пересоздаётся в разделе 8.
drop policy if exists "repairs select" on public.repairs;
drop policy if exists "repairs insert" on public.repairs;
drop policy if exists "repairs update" on public.repairs;
drop policy if exists "repairs delete" on public.repairs;

-- Запчасти пересоздаются целиком (пусто после 246); политики, индексы и страж 194
-- уходят вместе с таблицей.
drop table public.repair_parts;

-- ── 2. Этап ремонта ──────────────────────────────────────────────────────────
create type public.repair_stage as enum ('new', 'in_progress', 'done', 'cancelled');

alter table public.repairs
  drop column status,
  drop column severity,
  drop column is_service,
  drop column service_item_id,       -- с ней уходит индекс repairs_service_item_idx
  drop column service_point_before;

-- Без cascade: если на тип кто-то ещё ссылается, миграция остановится здесь.
drop type public.repair_status;
drop type public.repair_severity;

-- ── 3. repairs: новые колонки ────────────────────────────────────────────────
-- company_id not null ставится сразу: таблица пуста, значение даёт триггер ниже.
alter table public.repairs
  add column status public.repair_stage not null default 'new',
  add column company_id uuid not null references public.organizations (id) on delete cascade,
  add column kind text not null default 'repair'
    constraint repairs_kind_check check (kind in ('repair', 'recorded')),
  add column cause text not null default 'breakdown'
    constraint repairs_cause_check check (cause in ('breakdown', 'accident')),
  add column started_at timestamptz,
  add column finished_at timestamptz,
  add column finished_odometer integer
    constraint repairs_finished_odometer_check check (finished_odometer is null or finished_odometer >= 0),
  add column cancelled_at timestamptz,
  add column cancel_reason text not null default '',
  add column vehicle_status_before public.vehicle_status,
  add column odometer_entry_id uuid references public.vehicle_odometer_entries (id) on delete set null,
  add column counter_before integer
    constraint repairs_counter_before_check check (counter_before is null or counter_before >= 0);

comment on column public.repairs.status is
  'Этап (247): new → in_progress → done; cancelled — отмена с причиной. Меняют только функции 248.';
comment on column public.repairs.company_id is
  'Фирма машины (247): coalesce(parent_id, id) организации ремонта. Ставит триггер repairs_company_sync, вручную не пишется.';
comment on column public.repairs.kind is
  'repair — настоящий ремонт (держит статус машины); recorded — «записать выполненную работу», сразу завершён, статус машины не трогает (решение 12).';
comment on column public.repairs.cause is
  'Причина: breakdown — поломка, accident — ДТП.';
comment on column public.repairs.finished_odometer is
  'Пробег на завершении. От него считаются сброшенные пункты регламента и «Общее ТО».';
comment on column public.repairs.vehicle_status_before is
  'Статус машины до ремонта: к нему она возвращается после закрытия последнего открытого ремонта.';
comment on column public.repairs.odometer_entry_id is
  'Точка пробега, записанная ремонтом (source = repair). При удалении ремонта аннулируется.';
comment on column public.repairs.counter_before is
  'vehicles.last_service_odometer до «Общего ТО» этого ремонта; null — счётчик не трогали. Нужен для отката.';

create index repairs_company_stage_idx
  on public.repairs (company_id, status, occurred_on desc);
-- «Есть ли у машины открытый ремонт» — вопрос триггера удержания статуса (248).
create index repairs_vehicle_open_idx
  on public.repairs (vehicle_id) where status in ('new', 'in_progress');
create index repairs_odometer_entry_idx
  on public.repairs (odometer_entry_id) where odometer_entry_id is not null;

-- ── 4. repair_parts ──────────────────────────────────────────────────────────
create table public.repair_parts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null references public.organizations (id) on delete cascade,
  repair_id uuid not null references public.repairs (id) on delete cascade,
  source text not null constraint repair_parts_source_check check (source in ('stock', 'one_off')),
  -- Позиция склада; restrict — позиция с историей списаний не удаляется (у неё архив).
  item_id uuid references public.workshop_items (id) on delete restrict,
  name text not null,
  part_number text not null default '',
  supplier text not null default '',
  quantity numeric(10,2) not null constraint repair_parts_quantity_check check (quantity > 0),
  unit public.workshop_item_unit not null default 'pcs',
  unit_price numeric(10,2) not null default 0
    constraint repair_parts_unit_price_check check (unit_price >= 0),
  -- false — цену при списании не знали (склад без прихода с ценой); дописывается один раз.
  price_known boolean not null default true,
  created_by uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  -- Строка не удаляется: «убрать» ставит removed_at, история списаний цела.
  removed_at timestamptz,
  removed_by uuid references auth.users (id) on delete set null,
  constraint repair_parts_stock_item_check check (source <> 'stock' or item_id is not null),
  constraint repair_parts_removed_by_check check (removed_by is null or removed_at is not null)
);

comment on table public.repair_parts is
  'Запчасти ремонта (247): со склада (source = stock, списание — движением workshop_movements.repair_part_id) или разовая покупка (one_off). Стоимость ремонта = сумма quantity × unit_price по строкам без removed_at. Пишут только функции 248.';
comment on column public.repair_parts.company_id is
  'Фирма ремонта (247): ставит триггер repair_parts_company_sync по organization_id.';

create index repair_parts_company_repair_idx on public.repair_parts (company_id, repair_id);
create index repair_parts_org_idx on public.repair_parts (organization_id);
create index repair_parts_repair_idx on public.repair_parts (repair_id);
create index repair_parts_item_idx on public.repair_parts (item_id) where item_id is not null;

-- Обещанный в 246 внешний ключ: движение склада ↔ запчасть ремонта. restrict —
-- запчасть, по которой прошло списание, не исчезает из-под журнала.
alter table public.workshop_movements
  add constraint workshop_movements_repair_part_id_fkey
  foreign key (repair_part_id) references public.repair_parts (id) on delete restrict;

create index workshop_movements_repair_part_idx
  on public.workshop_movements (repair_part_id) where repair_part_id is not null;

-- ── 5. company_id следует за организацией ────────────────────────────────────
-- security definer: мастер из депо строку головной в organizations под своей ролью не
-- прочтёт. Триггер стоит и на company_id: записать туда своё значение нельзя никому —
-- оно будет заменено вычисленным.
--
-- Ремонт привязан к машине: при вставке и при смене vehicle_id организация ремонта
-- обязана быть организацией машины. Смена одной organization_id не сверяется намеренно:
-- move_vehicle_to_location (187) сначала переносит машину, потом её ремонты, а передача в
-- связанную фирму (237) оставляет ремонты у прежней — оба пути должны проходить.
create or replace function public.repair_company_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Вложенные if, а не одно условие: у repair_parts колонки vehicle_id нет, и
  -- plpgsql разбирает выражение целиком до того, как проверит имя таблицы.
  if tg_table_name = 'repairs' then
    if tg_op = 'INSERT' or new.vehicle_id is distinct from old.vehicle_id then
      if not exists (
        select 1 from public.vehicles v
         where v.id = new.vehicle_id and v.organization_id = new.organization_id
      ) then
        raise exception 'repair_vehicle_org_mismatch' using errcode = '23514',
          detail = 'repairs.organization_id: ремонт заводится в организации своей машины';
      end if;
    end if;
  end if;
  select coalesce(o.parent_id, o.id) into new.company_id
    from public.organizations o
   where o.id = new.organization_id;
  return new;
end;
$$;

comment on function public.repair_company_sync() is
  'Ремонт и его запчасти (247): company_id = головная организации строки (вставка и переезд машины между локациями); у ремонта при вставке и смене машины organization_id обязана совпадать с организацией машины.';

revoke all on function public.repair_company_sync() from public, anon, authenticated;

drop trigger if exists repairs_company_sync on public.repairs;
create trigger repairs_company_sync
before insert or update of organization_id, company_id, vehicle_id on public.repairs
for each row execute function public.repair_company_sync();

drop trigger if exists repair_parts_company_sync on public.repair_parts;
create trigger repair_parts_company_sync
before insert or update of organization_id, company_id on public.repair_parts
for each row execute function public.repair_company_sync();

-- Страж 194 для пересозданной таблицы (на repairs он остался: колонка на месте).
drop trigger if exists zzz_org_change_guard on public.repair_parts;
create trigger zzz_org_change_guard before update on public.repair_parts
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

-- ── 5а. Движение склада ↔ запчасть ремонта ───────────────────────────────────
-- Ссылка на запчасть сдвигает остаток «от имени ремонта», поэтому она обязана быть
-- честной: запчасть — со склада, той же фирмы и той же позиции, что и движение.
-- Несуществующую запчасть отклоняет внешний ключ (сообщение у него понятнее).
create or replace function public.workshop_movement_part_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_part record;
begin
  if new.repair_part_id is null then
    return new;
  end if;
  select p.company_id, p.item_id, p.source into v_part
    from public.repair_parts p
   where p.id = new.repair_part_id;
  if not found then
    return new;
  end if;
  if v_part.company_id is distinct from new.company_id then
    raise exception 'workshop_part_other_company' using errcode = '42501';
  end if;
  if v_part.source <> 'stock' or v_part.item_id is distinct from new.item_id then
    raise exception 'workshop_part_item_mismatch' using errcode = '23514',
      detail = 'workshop_movements.repair_part_id: запчасть должна быть со склада и той же позиции, что и движение';
  end if;
  return new;
end;
$$;

comment on function public.workshop_movement_part_integrity() is
  'Страж движения склада (247): repair_part_id указывает на запчасть со склада той же фирмы и той же позиции.';

revoke all on function public.workshop_movement_part_integrity() from public, anon, authenticated;

drop trigger if exists workshop_movement_part_integrity on public.workshop_movements;
create trigger workshop_movement_part_integrity
before insert or update of company_id, item_id, repair_part_id on public.workshop_movements
for each row execute function public.workshop_movement_part_integrity();

-- ── 6. Журнал этапов (append-only) ───────────────────────────────────────────
create table public.repair_stage_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  -- Без каскада: удалённый ремонт оставляет в журнале строку «deleted» с vehicle_id.
  repair_id uuid references public.repairs (id) on delete set null,
  from_stage public.repair_stage,
  -- Этап или 'deleted' (удаление пустого нового ремонта) — потому текст, а не enum.
  to_stage text not null
    constraint repair_stage_events_to_stage_check
    check (to_stage in ('new', 'in_progress', 'done', 'cancelled', 'deleted')),
  reason text not null default '',
  actor_id uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now()
);

comment on table public.repair_stage_events is
  'Журнал этапов ремонта (247), только дописывается: создание, шаг вперёд и назад, отмена, возврат из отмены, удаление. Пишут функции 248.';

create index repair_stage_events_company_vehicle_idx
  on public.repair_stage_events (company_id, vehicle_id, created_at desc);
create index repair_stage_events_repair_idx
  on public.repair_stage_events (repair_id) where repair_id is not null;
create index repair_stage_events_vehicle_idx on public.repair_stage_events (vehicle_id);

-- ── 7. Пункты регламента, закрытые ремонтом ──────────────────────────────────
create table public.repair_service_resets (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.organizations (id) on delete cascade,
  repair_id uuid not null references public.repairs (id) on delete cascade,
  -- cascade, как у vehicle_service_points: нет пункта — нет и точки, откатывать нечего.
  item_id uuid not null references public.service_plan_items (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  -- Снимок точки отсчёта до сдвига (форма ServicePointSnapshot, 149); точки не
  -- было — {"existed": false}, а не null.
  point_before jsonb not null,
  applied_at timestamptz not null default now(),
  reverted_at timestamptz
);

comment on table public.repair_service_resets is
  'Какие пункты регламента закрыл ремонт (247; вместо repairs.service_item_id + service_point_before). Откат ставит reverted_at; точка возвращается к снимку, только если её с тех пор не сдвинули. Пишут функции 248.';

-- Один живой сброс пункта на ремонт; откатанные строки остаются историей.
create unique index repair_service_resets_live_uidx
  on public.repair_service_resets (repair_id, item_id) where reverted_at is null;
create index repair_service_resets_company_vehicle_idx
  on public.repair_service_resets (company_id, vehicle_id);
create index repair_service_resets_item_idx on public.repair_service_resets (item_id);
create index repair_service_resets_vehicle_idx on public.repair_service_resets (vehicle_id);

-- ── 8. Политики: только чтение ───────────────────────────────────────────────
-- module_company_ids('maintenance') — право в любой организации фирмы даёт всю
-- мастерскую фирмы; хелпер стоит на verified_uid() (197). Политик insert/update/delete
-- нет намеренно: пишут функции 248. Человек с одним «Автопарком» читает открытые
-- ремонты своей машины через vehicle_open_repairs (248), не через таблицу.
alter table public.repair_parts enable row level security;
alter table public.repair_stage_events enable row level security;
alter table public.repair_service_resets enable row level security;
-- На repairs RLS включён с 016.

drop policy if exists "repairs select" on public.repairs;
create policy "repairs select"
  on public.repairs for select to authenticated
  using (company_id in (select public.module_company_ids('maintenance')));

drop policy if exists "repair parts select" on public.repair_parts;
create policy "repair parts select"
  on public.repair_parts for select to authenticated
  using (company_id in (select public.module_company_ids('maintenance')));

drop policy if exists "repair stage events select" on public.repair_stage_events;
create policy "repair stage events select"
  on public.repair_stage_events for select to authenticated
  using (company_id in (select public.module_company_ids('maintenance')));

drop policy if exists "repair service resets select" on public.repair_service_resets;
create policy "repair service resets select"
  on public.repair_service_resets for select to authenticated
  using (company_id in (select public.module_company_ids('maintenance')));

-- Движения склада (политика 246): клиент пишет только приход и расход без записи о
-- работе. Движение по запчасти ремонта — только из функций 248 (они идут от владельца
-- функции, мимо политики): иначе мастер списал бы или «вернул» запчасть чужого ремонта
-- одним запросом к PostgREST, в обход этапов.
drop policy if exists "maintenance can insert workshop movements" on public.workshop_movements;
create policy "maintenance can insert workshop movements"
  on public.workshop_movements for insert to authenticated
  with check (
    company_id in (select public.edit_company_ids('maintenance'))
    and recorded_by = public.verified_uid()
    and repair_part_id is null
  );

-- ── 9. Права ─────────────────────────────────────────────────────────────────
-- Клиенту — только select (образец 232/236). Отказ записи — «permission denied», а не
-- «ноль строк без ошибки». ВНИМАНИЕ (правило revoke): старый код мастерской и
-- «Ремонтов» пишет в repairs и repair_parts напрямую — до новых actions он получает
-- отказ; npm run qa:grants это покажет.
revoke all on public.repairs from anon, authenticated;
grant select on public.repairs to authenticated;
revoke all on public.repair_parts from anon, authenticated;
grant select on public.repair_parts to authenticated;
revoke all on public.repair_stage_events from anon, authenticated;
grant select on public.repair_stage_events to authenticated;
revoke all on public.repair_service_resets from anon, authenticated;
grant select on public.repair_service_resets to authenticated;

-- Доделка 246: журналы только дописываются, позиции и оборудование не удаляются
-- (архив / статус retired) — теперь это держат и права, не одна RLS.
revoke update, delete on public.workshop_movements, public.workshop_equipment_checks
  from authenticated, anon;
revoke delete on public.workshop_items, public.workshop_equipment
  from authenticated, anon;

-- ── 10. Источник пробега 'repair' ────────────────────────────────────────────
-- Точка, которую пишет ремонт (создание и завершение). Перечень — из 237 (последняя
-- редакция проверки) плюс новое значение. Стражи 157/221 не меняются: аннулировать
-- нельзя только 'telematics', особые правила — только у 'handover'; точка ремонта
-- аннулируется как ручная (удаление ремонта «не той машины»).
alter table public.vehicle_odometer_entries drop constraint if exists vehicle_odometer_entries_source_check;
alter table public.vehicle_odometer_entries add constraint vehicle_odometer_entries_source_check
  check (source in ('manual', 'telematics', 'handover', 'monthly_round', 'transfer', 'repair'));

commit;
