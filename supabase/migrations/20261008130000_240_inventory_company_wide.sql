-- 240. «Инвентарь» — один на фирму: строки на головной организации, каждая локация
-- фирмы — место-локация, видимость мест и вещей — по членству в локации.
--
-- Зачем (заказ владельца 08.10, спек docs/superpowers/specs/2026-10-08-inventory-company-wide-design.md).
-- До 240 инвентарь принадлежал локации: переключил локацию — другой реестр, свои места,
-- свои пересчёты, а внутри каждой локации места заводили заново («локация фирмы → место
-- инвентаря» — двойная структура). Прецедент — топливо (230): данные на голове, права
-- уровня компании.
--
-- Решения (спек § 2–4, § 8; номера — решения владельца):
--   1. Места, вещи, журнал и НОВЫЕ пересчёты со всеми их таблицами пишутся с
--      organization_id головной организации. Держит это база: триггер
--      `inventory_data_head_only` (по образцу `fuel_data_head_only`, 230) на восьми
--      таблицах отклоняет вставку или перенос строки с id депо — забытый
--      `inventoryOrgId` в коде даёт громкий отказ, а не невидимую строку.
--      Исключение одно: хэш-журнал печатей старого пересчёта (до 240, company_wide =
--      false) — повторная выдача протокола пишет строку export с id его локации.
--   2. Место получает вид `kind`: `location` — место-локация (одно на локацию,
--      `location_org_id` = локация, без имени: подпись строит `inventory_org_label`,
--      правило 224 — у головной location_name, иначе имя фирмы, у депо — имя; без
--      переведённого «Основная»); `room` — комната внутри места-локации (родитель
--      `parent_place_id`, локация — та же, что у родителя); `shared` — общее место
--      фирмы верхнего уровня, без локации. Вложенность одна. Форму держат CHECK
--      `inventory_places_shape` и страж `inventory_places_guard`.
--   3. Место-локацию заводит триггер `organizations_inventory_location_place` после
--      вставки организации — головной и депо: организации вставляются и мимо
--      `create_depot` (platform.ts, demo/reset.ts), поэтому не в функции. Её не
--      переименовать, не убрать в архив, не удалить и не переложить руками
--      (`place_is_location`); удаляет её только удаление локации. Вид, родителя и
--      локацию любого места меняют только функции базы (флаг `kepwise.inventory_rpc`,
--      «Изменить, где место» — 241); клиенту в UPDATE по-прежнему name, note, archived_at.
--   4. Видимость (спек § 3.3): `inventory_visible_place_ids()` — места компаний из
--      `inventory_read_company_ids()` (235), у которых нет локации или локация в
--      `member_org_ids()`; `inventory_editable_place_ids()` — то же для правки. Вещь
--      видна, если видно её место; журнал — если видна вещь. Новые пересчёты (заголовок)
--      видят все с правом на фирму — открытый блокирует старт нового; строки и отметки
--      нового пересчёта — по видимости места строки. Старые пересчёты — как в 223
--      (член их локации с правом «Инвентаря»): ветка по `inventory_counts.company_wide`.
--      Политики подписей и хэш-журнала здесь не меняются — их вместе с
--      `inventory_count_full_view` заменяет 242.
--   5. Снимок подписи места (`inventory_place_label`) — «Локация · Комната», если у фирмы
--      в этот момент больше одной локации, иначе «Комната»; место-локация — подпись
--      локации; общее место — его имя. Снимок застывает навсегда и входит в печать,
--      поэтому слов-переводов в нём нет. Событие «Добавлена» (триггер журнала 223)
--      пишет полную подпись.
--   6. Открытые пересчёты всех фирм аннулируются (решение 7): статус annulled, причина
--      «Umstellung auf firmenweites Inventar (240)», annulled_by null, строка audit_log.
--      Только старые (company_wide = false): пересчёт фирмы, начатый после 242, этот шаг
--      не трогает.
--      Пересчёты остаются на своей локации: печать (`COUNT_SEAL_COLUMNS`) включает
--      organization_id и count_no, перенос сломал бы сверку закрытых протоколов.
--   7. Перенос данных — функция `inventory_240_move_org_data(p_org)` (служебная, никому
--      не выдана; смоук зовёт её повторно): организации — место-локация, если нет;
--      её места формы до 240 → комнаты места-локации на голове; её вещи и их журнал →
--      голова (`place_id` и `company_id` не меняются). Повторный вызов ничего не делает.
--      Вещи списанные могут лежать в местах из архива, а страж вещей 223 не пускает
--      перенос в место из архива — перенос вещей идёт под флагом удаления фирмы
--      (`kepwise.org_delete`), снятым до выхода. Миграция зовёт функцию для каждой
--      организации (головные первыми) и пишет audit_log (actor null), как 230.
--   8. Удалить ДЕПО со следами инвентаря нельзя (решение 14, по образцу `depot_has_fuel`):
--      `depot_has_inventory` (2BP01) с DETAIL `records`, если на депо есть старые
--      пересчёты, места депо упоминаются в строках или отметках пересчётов, в
--      комнатах депо лежат списанные вещи или под префиксом депо лежат файлы вещей
--      фирмы (хранить 10 лет, § 257 HGB, § 147 AO — удалить нельзя вовсе); с DETAIL
--      `items`, если в местах депо лежат живые вещи (их можно перенести). Одна лишь
--      рамка пересчёта (`place_ids`) депо не держит: место без строк ничего не
--      посчитало, протокол печатает места из снимков строк, печать рамку не включает.
--      Иначе пустые комнаты и место-локация депо удаляются вместе с ним.
--      Демо-площадка (is_demo) уходит вместе с вещами своих комнат: данные выдуманы, а
--      ночной сброс удаляет площадку раньше головы (parent_id on delete restrict).
--      Удаление компании целиком — как было: удаляется всё, в том числе её депо (в той
--      же операции, без проверок депо — топлива, рабочего времени, инвентаря: след
--      уходит вместе с фирмой, хранить его некому). Раньше депо надо было удалять по
--      одному, а депо со следами инвентаря не удаляется вовсе — компания с таким депо
--      осталась бы неудаляемой навсегда.
--   9. `inventory_counts.company_wide` — признак пересчёта фирмы: старые строки false,
--      ставит true `inventory_start_count` в 242; меняться не может (страж 223).
--
-- Функции 224/238 (перемещение, приход, пересчёт, передачи) здесь НЕ переписаны: после
-- 240 они работают для вещей на голове; права по месту, «Изменить, где место» и
-- удаление `inventory_move_item_to_location` — 241, пересчёт фирмы — 242, передачи — 243.
--
-- Модуль доступа: 'inventory'. Новых таблиц нет. Колонки: inventory_places.kind,
-- location_org_id, parent_place_id (оба FK — no action); name стал nullable;
-- inventory_counts.company_wide.
--
-- Проверка после применения (облако) — запрос в конце файла.
--
-- Повторный запуск: только пока 241–243 не применены (шаги 1–3 — if not exists /
-- on conflict, перенос — повторный вызов ничего не делает). ПОСЛЕ 241–243 файлы 240 и
-- 241 повторно не применять никогда: они переопределяют функции и политики,
-- которые 242–243 уже заменили своими, и тихо вернули бы старые тела.

begin;
set local lock_timeout = '5s';

-- ═══ 1. Открытые пересчёты всех фирм — аннулировать (решение 7) ══════════════
-- Страж 223 пускает переход counting|review → annulled с причиной и сам ставит
-- annulled_at; annulled_by — null (это не человек). Признак company_wide заводится здесь
-- же, до шага: только старые пересчёты (false) — открытый пересчёт фирмы при случайном
-- повторе файла не аннулируется.
alter table public.inventory_counts
  add column if not exists company_wide boolean not null default false;

with open_counts as (
  select c.id, c.organization_id, c.count_no, c.title, c.status
    from public.inventory_counts c
   where c.status in ('counting', 'review')
     and not c.company_wide
     for update
), annulled as (
  update public.inventory_counts c
     set status = 'annulled',
         annul_reason = 'Umstellung auf firmenweites Inventar (240)',
         annulled_by = null
    from open_counts o
   where c.id = o.id
  returning c.id, c.organization_id, o.count_no, o.title, o.status as status_before
)
insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
select a.organization_id, 'inventory_count', a.id, 'count_annulled_company_move', null,
       jsonb_build_object('count_no', a.count_no, 'title', a.title, 'status_before', a.status_before,
                          'reason', 'Umstellung auf firmenweites Inventar (240)', 'migration', '240')
  from annulled a;

-- ═══ 2. Старая уникальность имени — до переноса ══════════════════════════════
-- Иначе «Lager» головной и «Lager» депо столкнулись бы на голове.
drop index if exists public.inventory_places_name_key;

-- ═══ 3. Колонки ══════════════════════════════════════════════════════════════
-- kind с умолчанием 'room' — только на время переноса (место формы до 240 — комната
-- своей локации); после переноса умолчание снимается, форму держит CHECK.
alter table public.inventory_places
  add column if not exists kind text not null default 'room',
  add column if not exists location_org_id uuid references public.organizations (id),
  add column if not exists parent_place_id uuid references public.inventory_places (id);
alter table public.inventory_places alter column name drop not null;
alter table public.inventory_places drop constraint if exists inventory_places_kind_check;
alter table public.inventory_places
  add constraint inventory_places_kind_check check (kind in ('location', 'room', 'shared'));

comment on column public.inventory_places.kind is
  '240: location — место-локация (одно на локацию, без имени, подпись из локации); room — комната места-локации; shared — общее место фирмы без локации.';
comment on column public.inventory_places.location_org_id is
  '240: локация места (у location и room; у комнаты — та же, что у родителя). Меняют только функции базы.';
comment on column public.inventory_places.parent_place_id is
  '240: место-локация, в которой лежит комната (только у room). Меняют только функции базы.';
comment on table public.inventory_places is
  '223/240: места «Инвентаря» фирмы (на головной организации): места-локации, их комнаты и общие места. В архив — только пустое; удаление — пока никто не ссылается (FK).';

alter table public.inventory_counts
  add column if not exists company_wide boolean not null default false;
comment on column public.inventory_counts.company_wide is
  '240: пересчёт фирмы (на голове, права по местам). false — пересчёт локации до 240: остаётся на своей локации и читается по-старому. Не меняется.';

-- Одно место-локация на локацию — раньше переноса: на нём держится повторный запуск.
create unique index if not exists inventory_places_location_key
  on public.inventory_places (location_org_id) where kind = 'location';

-- ═══ 4. Хелперы ══════════════════════════════════════════════════════════════
-- Компания (головная) организации.
create or replace function public.inventory_company_of(p_org uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(o.parent_id, o.id) from public.organizations o where o.id = p_org;
$$;

revoke all on function public.inventory_company_of(uuid) from public, anon, authenticated;

-- Сколько локаций у фирмы (головная + депо).
create or replace function public.inventory_location_count(p_company uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer from public.organizations o where o.id = p_company or o.parent_id = p_company;
$$;

revoke all on function public.inventory_location_count(uuid) from public, anon, authenticated;

-- Подпись места для снимков (события, строки пересчёта): «Локация · Комната», если у
-- фирмы сейчас больше одной локации, иначе «Комната»; место-локация — подпись
-- локации (правило 224); общее место — имя.
create or replace function public.inventory_place_label(p_place uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case p.kind
           when 'shared' then p.name
           when 'location' then public.inventory_org_label(p.location_org_id)
           else case when public.inventory_location_count(p.organization_id) > 1
                     then coalesce(public.inventory_org_label(p.location_org_id) || ' · ', '') || p.name
                     else p.name
                end
         end
    from public.inventory_places p
   where p.id = p_place;
$$;

revoke all on function public.inventory_place_label(uuid) from public, anon, authenticated;

-- Видимые человеку места: фирма с правом «Инвентаря» (235) и место без локации или
-- в локации, где он состоит. Definer: политики мест зовут её без рекурсии RLS.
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
     and (p.location_org_id is null or p.location_org_id in (select public.member_org_ids()));
$$;

-- То же для правки.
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
     and (p.location_org_id is null or p.location_org_id in (select public.member_org_ids()));
$$;

revoke all on function public.inventory_visible_place_ids() from public, anon, authenticated;
revoke all on function public.inventory_editable_place_ids() from public, anon, authenticated;
grant execute on function public.inventory_visible_place_ids() to authenticated;
grant execute on function public.inventory_editable_place_ids() to authenticated;

-- ═══ 5. Стражи ═══════════════════════════════════════════════════════════════
-- 5.1 Места: форма, место-локация, вид/родитель/локация — только функциями.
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
    new.created_by := coalesce(auth.uid(), new.created_by);
  else
    if new.created_at is distinct from old.created_at
       or (new.created_by is distinct from old.created_by and new.created_by is not null) then
      raise exception 'place_immutable' using errcode = 'P0001';
    end if;
    -- Вид, родитель и локация — только функции базы («Изменить, где место», 241).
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

drop trigger if exists inventory_places_guard on public.inventory_places;
create trigger inventory_places_guard
  before insert or update or delete on public.inventory_places
  for each row execute function public.inventory_places_guard();

-- 5.2 Пересчёт: тело 223 + company_wide в рамке, заданной стартом.
create or replace function public.inventory_counts_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    -- Удаление фирмы целиком — единственный путь (флаг ставит только definer 164).
    if coalesce(current_setting('kepwise.org_delete', true), '') = 'on'
       or not exists (select 1 from public.organizations o where o.id = old.organization_id) then
      return old;
    end if;
    raise exception 'count_not_deletable' using errcode = 'P0001';
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'counting'
       or new.closed_at is not null or new.closed_by is not null
       or new.annulled_at is not null or new.annulled_by is not null
       or new.review_started_at is not null then
      raise exception 'count_status_invalid' using errcode = 'P0001';
    end if;
    return new;
  end if;

  -- Каскад (200 § 7): удаление аккаунта обнуляет авторов. Только «uuid → null»,
  -- остальная строка прежняя (updated_at тоже: страж идёт раньше set_updated_at).
  if pg_trigger_depth() > 1
     and (new.started_by is null or new.started_by is not distinct from old.started_by)
     and (new.closed_by is null or new.closed_by is not distinct from old.closed_by)
     and (new.annulled_by is null or new.annulled_by is not distinct from old.annulled_by)
     and (to_jsonb(new) - 'started_by' - 'closed_by' - 'annulled_by')
         = (to_jsonb(old) - 'started_by' - 'closed_by' - 'annulled_by') then
    return new;
  end if;

  -- Закрытый окончателен; аннулированный тоже.
  if old.status in ('closed', 'annulled') then
    raise exception 'count_closed_immutable' using errcode = 'P0001';
  end if;

  -- Рамка пересчёта задана стартом и не меняется (240: и признак пересчёта фирмы).
  if (new.id, new.organization_id, new.count_no, new.place_ids, new.blind_stock, new.instruction,
      new.snapshot_on, new.started_at, new.started_by, new.started_by_name, new.created_at, new.company_wide)
     is distinct from
     (old.id, old.organization_id, old.count_no, old.place_ids, old.blind_stock, old.instruction,
      old.snapshot_on, old.started_at, old.started_by, old.started_by_name, old.created_at, old.company_wide) then
    raise exception 'count_immutable' using errcode = 'P0001';
  end if;

  if new.status is distinct from old.status then
    if not ((old.status, new.status) in (('counting', 'review'), ('review', 'counting'), ('review', 'closed'), ('counting', 'annulled'), ('review', 'annulled'))) then
      raise exception 'count_transition_invalid' using errcode = 'P0001';
    end if;
    if new.status = 'review' then
      new.review_started_at := now();
    elsif new.status = 'closed' then
      new.closed_at := now();
      new.annulled_at := null;
      new.annulled_by := null;
    elsif new.status = 'annulled' then
      if char_length(btrim(coalesce(new.annul_reason, ''))) = 0 then
        raise exception 'annul_reason_required' using errcode = 'P0001';
      end if;
      new.annulled_at := now();
      new.closed_at := null;
      new.closed_by := null;
    end if;
    return new;
  end if;

  -- Без смены статуса поля закрытия и аннулирования не трогают.
  if (new.closed_at, new.closed_by, new.annulled_at, new.annulled_by, new.annul_reason)
     is distinct from
     (old.closed_at, old.closed_by, old.annulled_at, old.annulled_by, old.annul_reason) then
    raise exception 'count_immutable' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.inventory_counts_guard() from public, anon, authenticated;

-- 5.3 Журнал вещи: тело 223, снимок места «Добавлена» — полная подпись (решение 5).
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

  -- Функции 224 журналируют свои изменения сами.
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
      (new.organization_id, new.id, 'edited', v_changes, v_today, auth.uid());
  end if;
  return null;
end;
$$;

revoke all on function public.inventory_items_journal() from public, anon, authenticated;

-- ═══ 6. Перенос: место-локация, места → комнаты, вещи и журнал → голова ═════
-- Служебная: никому не выдана (миграция и смоук — роль владельца). Идёт ролью без
-- JWT: страж 194 смены организации пропускает её по current_user.
create or replace function public.inventory_240_move_org_data(p_org uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_head uuid;
  v_loc uuid;
  v_created boolean := false;
  v_prev_rpc text := coalesce(current_setting('kepwise.inventory_rpc', true), '');
  v_prev_delete text := coalesce(current_setting('kepwise.org_delete', true), '');
  n_places integer := 0;
  n_items integer := 0;
  n_events integer := 0;
begin
  select coalesce(o.parent_id, o.id) into v_head from public.organizations o where o.id = p_org;
  if v_head is null then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  select p.id into v_loc
    from public.inventory_places p where p.kind = 'location' and p.location_org_id = p_org;
  if v_loc is null then
    insert into public.inventory_places (organization_id, kind, location_org_id)
    values (v_head, 'location', p_org)
    returning id into v_loc;
    v_created := true;
  end if;

  perform set_config('kepwise.inventory_rpc', 'on', true);

  -- Место формы до 240: комната без родителя и локации на этой организации.
  update public.inventory_places p
     set kind = 'room', parent_place_id = v_loc, location_org_id = p_org, organization_id = v_head
   where p.organization_id = p_org
     and p.kind = 'room'
     and p.parent_place_id is null
     and p.location_org_id is null;
  get diagnostics n_places = row_count;

  if p_org <> v_head then
    -- Списанная вещь может лежать в месте из архива, а страж вещей 223 переносит
    -- только в место не из архива: на время переноса — флаг удаления фирмы (страж
    -- вещей его пропускает, журнал не пишет «изменено»).
    perform set_config('kepwise.org_delete', 'on', true);
    update public.inventory_items i set organization_id = v_head where i.organization_id = p_org;
    get diagnostics n_items = row_count;
    perform set_config('kepwise.org_delete', v_prev_delete, true);

    -- Журнал едет за вещью (страж 223 пускает смену organization_id под флагом функций).
    update public.inventory_events e
       set organization_id = v_head
      from public.inventory_items i
     where i.id = e.item_id and i.organization_id = v_head and e.organization_id = p_org;
    get diagnostics n_events = row_count;
  end if;

  perform set_config('kepwise.inventory_rpc', v_prev_rpc, true);
  return jsonb_build_object(
    'organization_id', p_org, 'head', v_head, 'location_place', v_loc,
    'location_created', v_created, 'places', n_places, 'items', n_items, 'events', n_events);
end;
$$;

revoke all on function public.inventory_240_move_org_data(uuid) from public, anon, authenticated;

do $mv$
declare
  r record;
  v jsonb;
  n_orgs integer := 0;
  n_loc integer := 0;
  n_places integer := 0;
  n_items integer := 0;
  n_events integer := 0;
begin
  -- Головные первыми: их места становятся комнатами их места-локации до депо.
  for r in
    select o.id from public.organizations o
     order by (o.parent_id is not null), o.created_at, o.id
  loop
    v := public.inventory_240_move_org_data(r.id);
    n_orgs := n_orgs + 1;
    n_loc := n_loc + case when (v ->> 'location_created')::boolean then 1 else 0 end;
    n_places := n_places + (v ->> 'places')::integer;
    n_items := n_items + (v ->> 'items')::integer;
    n_events := n_events + (v ->> 'events')::integer;
    if (v ->> 'places')::integer + (v ->> 'items')::integer + (v ->> 'events')::integer > 0 then
      insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
      values ((v ->> 'head')::uuid, 'organization', r.id, 'inventory_company_move', null,
              v || jsonb_build_object('migration', '240'));
    end if;
  end loop;
  raise notice 'Миграция 240: организаций %, мест-локаций заведено %, мест стали комнатами %, вещей на голову %, событий журнала %',
    n_orgs, n_loc, n_places, n_items, n_events;
end
$mv$;

-- ═══ 7. Форма места и уникальность имени (после переноса) ═══════════════════
alter table public.inventory_places alter column kind drop default;
alter table public.inventory_places drop constraint if exists inventory_places_shape;
alter table public.inventory_places add constraint inventory_places_shape check (
  (kind = 'location' and location_org_id is not null and parent_place_id is null and name is null)
  or (kind = 'room' and location_org_id is not null and parent_place_id is not null and name is not null)
  or (kind = 'shared' and location_org_id is null and parent_place_id is null and name is not null));

-- Имя среди неархивных: комнаты — в пределах места-локации, общие — в пределах фирмы.
create unique index if not exists inventory_places_room_name_key
  on public.inventory_places (parent_place_id, lower(btrim(name)))
  where kind = 'room' and archived_at is null;
create unique index if not exists inventory_places_shared_name_key
  on public.inventory_places (organization_id, lower(btrim(name)))
  where kind = 'shared' and archived_at is null;
create index if not exists inventory_places_org_location_idx
  on public.inventory_places (organization_id, location_org_id);
-- Под внешние ключи no action (удаление места-локации и локации проверяет их).
create index if not exists inventory_places_parent_idx
  on public.inventory_places (parent_place_id);
create index if not exists inventory_places_location_org_idx
  on public.inventory_places (location_org_id);

-- ═══ 8. Строки инвентаря — только на голове ═════════════════════════════════
create or replace function public.inventory_data_head_only()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if not exists (select 1 from public.organizations o
                  where o.id = new.organization_id and o.parent_id is not null) then
    return new;
  end if;
  -- Старый пересчёт (до 240) живёт на своей локации: повторная выдача его протокола
  -- пишет export (и печать, если её не было) в хэш-журнал с id этой локации.
  -- Вложенный if: у других таблиц нет count_id, а выражение plpgsql разбирает целиком.
  if tg_table_name = 'inventory_count_report_hashes' then
    if exists (select 1 from public.inventory_counts c
                where c.id = new.count_id
                  and c.organization_id = new.organization_id
                  and not c.company_wide) then
      return new;
    end if;
  end if;
  raise exception 'inventory_head_only'
    using errcode = '23514',
          detail = format('%s.organization_id: строки «Инвентаря» хранятся в головной организации компании (inventoryOrgId)', tg_table_name);
end;
$fn$;

revoke all on function public.inventory_data_head_only() from public, anon, authenticated;

drop trigger if exists inventory_data_head_only on public.inventory_places;
create trigger inventory_data_head_only before insert or update of organization_id on public.inventory_places
  for each row execute function public.inventory_data_head_only();
drop trigger if exists inventory_data_head_only on public.inventory_items;
create trigger inventory_data_head_only before insert or update of organization_id on public.inventory_items
  for each row execute function public.inventory_data_head_only();
drop trigger if exists inventory_data_head_only on public.inventory_events;
create trigger inventory_data_head_only before insert or update of organization_id on public.inventory_events
  for each row execute function public.inventory_data_head_only();
drop trigger if exists inventory_data_head_only on public.inventory_counts;
create trigger inventory_data_head_only before insert or update of organization_id on public.inventory_counts
  for each row execute function public.inventory_data_head_only();
drop trigger if exists inventory_data_head_only on public.inventory_count_lines;
create trigger inventory_data_head_only before insert or update of organization_id on public.inventory_count_lines
  for each row execute function public.inventory_data_head_only();
drop trigger if exists inventory_data_head_only on public.inventory_count_entries;
create trigger inventory_data_head_only before insert or update of organization_id on public.inventory_count_entries
  for each row execute function public.inventory_data_head_only();
drop trigger if exists inventory_data_head_only on public.inventory_count_signatures;
create trigger inventory_data_head_only before insert or update of organization_id on public.inventory_count_signatures
  for each row execute function public.inventory_data_head_only();
drop trigger if exists inventory_data_head_only on public.inventory_count_report_hashes;
create trigger inventory_data_head_only before insert or update of organization_id on public.inventory_count_report_hashes
  for each row execute function public.inventory_data_head_only();

-- ═══ 9. Новая локация — сразу место инвентаря (решение 2) ═══════════════════
create or replace function public.organizations_inventory_location_place()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  insert into public.inventory_places (organization_id, kind, location_org_id)
  values (coalesce(new.parent_id, new.id), 'location', new.id)
  on conflict (location_org_id) where kind = 'location' do nothing;
  return null;
end;
$fn$;

revoke all on function public.organizations_inventory_location_place() from public, anon, authenticated;

drop trigger if exists organizations_inventory_location_place on public.organizations;
create trigger organizations_inventory_location_place
  after insert on public.organizations
  for each row execute function public.organizations_inventory_location_place();

-- ═══ 10. RLS: видимость по месту (спек § 3.3) ═══════════════════════════════
-- Места: читать — видимые; заводить комнату — фирма с правкой и человек член её
-- локации, общее место — фирма с правкой; место-локацию клиент не заводит.
-- Условие мест — по колонкам самой строки (то же, что inventory_visible_place_ids()), а
-- не «id in (выборка мест)»: вставка с RETURNING проверяет новую строку политикой
-- чтения, а выборка по снимку начала запроса этой строки ещё не видит.
drop policy if exists "inventory can read places" on public.inventory_places;
create policy "inventory can read places"
  on public.inventory_places for select to authenticated
  using (organization_id in (select public.inventory_read_company_ids())
     and (location_org_id is null or location_org_id in (select public.member_org_ids())));

drop policy if exists "inventory can insert places" on public.inventory_places;
create policy "inventory can insert places"
  on public.inventory_places for insert to authenticated
  with check (kind in ('room', 'shared')
     and organization_id in (select public.inventory_edit_company_ids())
     and (kind = 'shared' or location_org_id in (select public.member_org_ids())));

drop policy if exists "inventory can update places" on public.inventory_places;
create policy "inventory can update places"
  on public.inventory_places for update to authenticated
  using (organization_id in (select public.inventory_edit_company_ids())
     and (location_org_id is null or location_org_id in (select public.member_org_ids())))
  with check (organization_id in (select public.inventory_edit_company_ids())
     and (location_org_id is null or location_org_id in (select public.member_org_ids())));

drop policy if exists "inventory can delete places" on public.inventory_places;
create policy "inventory can delete places"
  on public.inventory_places for delete to authenticated
  using (organization_id in (select public.inventory_edit_company_ids())
     and (location_org_id is null or location_org_id in (select public.member_org_ids())));

-- Вставка — поштучно: вид и родителя клиент задаёт, локацию комнате ставит страж
-- (от родителя). UPDATE — прежний список (name, note, archived_at).
revoke insert on public.inventory_places from authenticated;
grant insert (id, organization_id, name, note, kind, parent_place_id) on public.inventory_places to authenticated;

-- Вещи: видно место — видна вещь; вставка и правка описания — место с правкой.
drop policy if exists "inventory can read items" on public.inventory_items;
create policy "inventory can read items"
  on public.inventory_items for select to authenticated
  using (place_id in (select public.inventory_visible_place_ids()));

drop policy if exists "inventory can insert items" on public.inventory_items;
create policy "inventory can insert items"
  on public.inventory_items for insert to authenticated
  with check (organization_id in (select public.inventory_edit_company_ids())
     and place_id in (select public.inventory_editable_place_ids()));

drop policy if exists "inventory can update items" on public.inventory_items;
create policy "inventory can update items"
  on public.inventory_items for update to authenticated
  using (place_id in (select public.inventory_editable_place_ids()))
  with check (place_id in (select public.inventory_editable_place_ids()));

-- Журнал: видна вещь — виден её журнал (RLS вещей действует и в подзапросе).
drop policy if exists "inventory can read events" on public.inventory_events;
create policy "inventory can read events"
  on public.inventory_events for select to authenticated
  using (item_id in (select i.id from public.inventory_items i
                      where i.place_id in (select public.inventory_visible_place_ids())));

-- Пересчёт фирмы: заголовок видят все с правом на фирму (он держит старт нового).
-- Старый пересчёт (до 240) — как в 223.
drop policy if exists "inventory can read counts" on public.inventory_counts;
create policy "inventory can read counts"
  on public.inventory_counts for select to authenticated
  using ((company_wide and organization_id in (select public.inventory_read_company_ids()))
      or (not company_wide
          and organization_id in (select public.member_org_ids())
          and organization_id in (select public.module_org_ids('inventory'))));

-- Строки пересчёта фирмы — по видимости места строки; старого — как в 223.
drop policy if exists "inventory can read count lines" on public.inventory_count_lines;
create policy "inventory can read count lines"
  on public.inventory_count_lines for select to authenticated
  using ((count_id in (select c.id from public.inventory_counts c where c.company_wide)
          and place_id in (select public.inventory_visible_place_ids()))
      or (count_id in (select c.id from public.inventory_counts c where not c.company_wide)
          and organization_id in (select public.member_org_ids())
          and organization_id in (select public.module_org_ids('inventory'))));

-- Отметки пересчёта фирмы — по видимости места их строки; старого — как в 223.
drop policy if exists "inventory can read count entries" on public.inventory_count_entries;
create policy "inventory can read count entries"
  on public.inventory_count_entries for select to authenticated
  using ((count_id in (select c.id from public.inventory_counts c where c.company_wide)
          and line_id in (select l.id from public.inventory_count_lines l
                           where l.place_id in (select public.inventory_visible_place_ids())))
      or (count_id in (select c.id from public.inventory_counts c where not c.company_wide)
          and organization_id in (select public.member_org_ids())
          and organization_id in (select public.module_org_ids('inventory'))));

-- ═══ 11. Удаление депо со следами инвентаря — отказ (решение 14) ═══════════
-- Тело 232 целиком плюс блок «240». Права create or replace сохраняет; revoke/grant
-- повторены как в 230/232 (только service_role).
create or replace function public.delete_organization_cascade(p_org uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $fn$
declare
  v_parent uuid;
  v_demo boolean;
  v_places uuid[];
begin
  -- Второй рубеж к отозванным правам: служебный ключ (роль service_role, JWT
  -- без субъекта) или вошедший платформенный админ.
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role')
       <> 'service_role'
     and not public.is_platform_admin() then
    raise exception 'not_platform_admin' using errcode = '42501';
  end if;

  -- 230: заправки фирмы лежат в голове и ссылаются на карты и машины депо. Удалить депо —
  -- погасить эти привязки (on delete set null) и потерять след для HGB. Сначала переносят
  -- машины и карты в другую локацию; удаление компании целиком этой проверки не касается.
  select parent_id into v_parent from public.organizations where id = p_org;
  if v_parent is not null and exists (
       select 1 from public.fuel_transactions t
        where t.organization_id in (select o.id from public.organizations o where o.id = v_parent or o.parent_id = v_parent)
          and (t.card_id in (select c.id from public.fuel_cards c where c.organization_id = p_org)
            or t.vehicle_id in (select v.id from public.vehicles v where v.organization_id = p_org)
            or t.vehicle_override_id in (select v.id from public.vehicles v where v.organization_id = p_org)
            -- Сотрудники депо уходят вместе с ним, а «кто заправлял» — тот же след HGB.
            or t.employee_id in (select e.id from public.employees e where e.organization_id = p_org))) then
    raise exception 'depot_has_fuel' using errcode = '2BP01';
  end if;

  -- 232: учёт рабочего времени депо (дни, журнал) — § 17 MiLoG, хранить 2 года. Каскад
  -- от организации стёр бы его молча, вместе с журналом «кто исправил». Сначала
  -- переводят людей в другую локацию (учёт едет за сотрудником, move_employee_to_location);
  -- удаление компании целиком этой проверки не касается, как и `depot_has_fuel`.
  if v_parent is not null and (
       exists (select 1 from public.worktime_days d where d.organization_id = p_org)
       or exists (select 1 from public.worktime_events e where e.organization_id = p_org)) then
    raise exception 'depot_has_worktime' using errcode = '2BP01';
  end if;

  -- 240: места депо (место-локация и комнаты) лежат на голове и держат вещи, строки и
  -- отметки пересчётов фирмы. Протоколы, списанные вещи и файлы — след на 10 лет
  -- (§ 257 HGB, § 147 AO): удалить такое депо нельзя вовсе — DETAIL 'records'. Живые
  -- вещи переносят в другое место — DETAIL 'items'. Демо-площадка (is_demo) уходит
  -- вместе с вещами своих комнат: данные выдуманы, ночной сброс удаляет её раньше головы.
  if v_parent is not null then
    select coalesce(o.is_demo, false) into v_demo from public.organizations o where o.id = p_org;
    select coalesce(array_agg(p.id), '{}'::uuid[]) into v_places
      from public.inventory_places p where p.location_org_id = p_org;
    if not v_demo then
      if exists (select 1 from public.inventory_counts c where c.organization_id = p_org)
         or exists (select 1 from public.inventory_count_lines l where l.organization_id = p_org)
         or exists (select 1 from public.inventory_count_entries e where e.organization_id = p_org)
         or exists (select 1 from public.inventory_count_signatures s where s.organization_id = p_org)
         or exists (select 1 from public.inventory_count_report_hashes h where h.organization_id = p_org)
         or exists (select 1 from public.inventory_count_lines l
                     where l.organization_id in (select o.id from public.organizations o where o.id = v_parent or o.parent_id = v_parent)
                       and l.place_id = any (v_places))
         or exists (select 1 from public.inventory_count_entries e
                     where e.organization_id in (select o.id from public.organizations o where o.id = v_parent or o.parent_id = v_parent)
                       and e.found_place_id = any (v_places))
         or exists (select 1 from public.inventory_items i
                     where i.place_id = any (v_places) and i.status = 'disposed')
         or exists (select 1 from public.inventory_items i
                     where i.company_id = v_parent
                       and (i.photo_path like p_org::text || '/%' or i.receipt_path like p_org::text || '/%')) then
        raise exception 'depot_has_inventory' using errcode = '2BP01', detail = 'records';
      end if;
      if exists (select 1 from public.inventory_items i where i.place_id = any (v_places)) then
        raise exception 'depot_has_inventory' using errcode = '2BP01', detail = 'items';
      end if;
    end if;
  end if;

  perform set_config('kepwise.org_delete', 'on', true);

  -- Удаление компании целиком (голова с депо): parent_id on delete restrict требует
  -- убрать депо раньше головы — здесь же, в одной операции, без проверок депо выше
  -- (топливо, рабочее время, инвентарь держат след, пока фирма живёт; удаляется фирма
  -- целиком). Инвентарь фирмы лежит на голове и ссылается на места депо (FK вещей,
  -- строк, отметок и журнала) — он уходит первым, затем депо, затем голова.
  if v_parent is null and exists (select 1 from public.organizations o where o.parent_id = p_org) then
    delete from public.inventory_count_entries e
     where e.organization_id in (select o.id from public.organizations o where o.id = p_org or o.parent_id = p_org);
    delete from public.inventory_count_lines l
     where l.organization_id in (select o.id from public.organizations o where o.id = p_org or o.parent_id = p_org);
    delete from public.inventory_count_signatures s
     where s.organization_id in (select o.id from public.organizations o where o.id = p_org or o.parent_id = p_org);
    delete from public.inventory_count_report_hashes h
     where h.organization_id in (select o.id from public.organizations o where o.id = p_org or o.parent_id = p_org);
    delete from public.inventory_events e
     where e.organization_id in (select o.id from public.organizations o where o.id = p_org or o.parent_id = p_org);
    delete from public.inventory_items i
     where i.organization_id in (select o.id from public.organizations o where o.id = p_org or o.parent_id = p_org);
    delete from public.inventory_counts c
     where c.organization_id in (select o.id from public.organizations o where o.id = p_org or o.parent_id = p_org);
    delete from public.inventory_places p
     where p.organization_id in (select o.id from public.organizations o where o.id = p_org or o.parent_id = p_org)
        or p.location_org_id in (select o.id from public.organizations o where o.parent_id = p_org);
    delete from public.organizations o where o.parent_id = p_org;
  end if;

  if v_parent is not null and cardinality(v_places) > 0 then
    if v_demo then
      delete from public.inventory_count_entries e
       where e.found_place_id = any (v_places)
          or e.line_id in (select l.id from public.inventory_count_lines l where l.place_id = any (v_places));
      delete from public.inventory_count_lines l where l.place_id = any (v_places);
      delete from public.inventory_items i where i.place_id = any (v_places);
    end if;
    delete from public.inventory_places p where p.kind = 'room' and p.location_org_id = p_org;
    delete from public.inventory_places p where p.kind = 'location' and p.location_org_id = p_org;
  end if;
  delete from public.organizations where id = p_org;
  perform set_config('kepwise.org_delete', 'off', true);
end;
$fn$;
revoke all on function public.delete_organization_cascade(uuid) from public, anon, authenticated;
grant execute on function public.delete_organization_cascade(uuid) to service_role;

commit;

-- Проверка (после применения):
-- select
--   (select count(*) from information_schema.columns where table_schema = 'public'
--     and ((table_name = 'inventory_places' and column_name in ('kind', 'location_org_id', 'parent_place_id'))
--       or (table_name = 'inventory_counts' and column_name = 'company_wide'))) as cols,          -- 4
--   (select count(*) from pg_trigger where tgname = 'inventory_data_head_only') as head_only,       -- 8
--   exists (select 1 from pg_trigger where tgname = 'organizations_inventory_location_place') as org_trg, -- true
--   (select count(*) from public.organizations o where not exists (
--      select 1 from public.inventory_places p where p.kind = 'location' and p.location_org_id = o.id)) as orgs_without_place, -- 0
--   (select count(*) from public.inventory_places p join public.organizations o on o.id = p.organization_id
--     where o.parent_id is not null)
--   + (select count(*) from public.inventory_items i join public.organizations o on o.id = i.organization_id
--     where o.parent_id is not null)
--   + (select count(*) from public.inventory_events e join public.organizations o on o.id = e.organization_id
--     where o.parent_id is not null) as depot_rows,                                              -- 0
--   (select count(*) from public.inventory_counts where status in ('counting', 'review')) as open_counts, -- 0 (на момент применения)
--   (select count(*) from public.audit_log where action = 'count_annulled_company_move') as annulled_logged,
--   has_function_privilege('authenticated', 'public.inventory_visible_place_ids()', 'EXECUTE') as vis,     -- true
--   has_function_privilege('authenticated', 'public.inventory_240_move_org_data(uuid)', 'EXECUTE') as mv,  -- false
--   has_column_privilege('authenticated', 'public.inventory_places', 'location_org_id', 'INSERT') as loc_ins, -- false
--   has_column_privilege('authenticated', 'public.inventory_places', 'kind', 'UPDATE') as kind_upd,          -- false
--   (select pg_get_function_identity_arguments('public.delete_organization_cascade'::regproc)) as del_args, -- p_org uuid
--   (select prosrc like '%depot_has_inventory%' from pg_proc where proname = 'delete_organization_cascade') as del_inv; -- true
