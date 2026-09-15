-- 143. Регламент обслуживания по модели (спек
--      docs/superpowers/specs/2026-09-14-service-plan-design.md, 2-я редакция).
--
-- Зачем: у машины сегодня ОДИН интервал — «ТО каждые N км»
-- (`vehicles.service_interval_km` + `last_service_odometer`), и закрытие
-- планового ремонта его обнуляет. Расходников же несколько и сроки разные:
-- ремень ~150 000 км, масло 30 000, фильтр 60 000. Заводить это на каждую из ста
-- машин руками никто не станет — но в парке два-три типа машин, и внутри типа
-- сроки одинаковые. Значит настройка принадлежит МОДЕЛИ, а не машине.
--
-- Решения владельца 14.09: интервал по километрам обязателен, по месяцам —
-- необязательное дополнение; точка отсчёта у каждой машины спрашивается явно
-- (иначе в первый же месяц весь парк загорится красным и на напоминания
-- перестанут смотреть); напоминания уходят ответственному за АВТОПАРК, туда же,
-- куда «скоро ТО» — тот, кто планирует загрузку машины, должен видеть все её
-- сроки разом.
--
-- ── Почему на КОМПАНИИ, а не на организации ─────────────────────────────────
-- Локация (127) — это тоже строка `organizations`. Привязка к ней означала бы:
-- в Потсдаме регламента нет, заводи второй раз; а машина, переехавшая из
-- Берлина (132), теряет точку отсчёта и МОЛЧИТ навсегда — по замыслу молчания,
-- то есть незаметно. Хранение на головной делает переезд несобытием:
-- `company_id` не меняется, переносить нечего, ссылка ремонта остаётся живой.
-- Так же живут подписка (128), расход ИИ и статистика активности (130).
--
-- Модуль доступа: 'maintenance' (чтение — ещё и 'fleet', см. ниже).
begin;
set local lock_timeout = '5s';

-- ── Хелперы уровня компании ─────────────────────────────────────────────────
-- Набор `module_org_ids` отвечает про локации; здесь нужен тот же вопрос про
-- компанию: «в каких фирмах у меня есть этот модуль хоть в одной локации».
create or replace function public.module_company_ids(p_module text)
returns setof uuid language sql stable security definer set search_path = public as $$
  select distinct coalesce(o.parent_id, o.id)
    from public.organizations o
   where o.id in (select public.module_org_ids(p_module));
$$;

create or replace function public.edit_company_ids(p_module text)
returns setof uuid language sql stable security definer set search_path = public as $$
  select distinct coalesce(o.parent_id, o.id)
    from public.organizations o
   where o.id in (select public.edit_org_ids(p_module));
$$;

revoke all on function public.module_company_ids(text) from public, anon;
revoke all on function public.edit_company_ids(text) from public, anon;
grant execute on function public.module_company_ids(text) to authenticated;
grant execute on function public.edit_company_ids(text) to authenticated;

-- ── 1. Пункт регламента ─────────────────────────────────────────────────────
create table public.service_plan_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.organizations (id) on delete cascade,
  -- Написание — как ввёл человек; ключи — для сравнения. `normalizeMakeModel`
  -- приводит к общему виду МАРКУ, а модель только очищает от дублирующей марки:
  -- «Sprinter», «Sprinter 316» и «sprinter» остались бы тремя разными строками,
  -- и половина парка молча выпала бы из регламента.
  make text not null check (length(make) between 1 and 40),
  model text not null check (length(model) between 1 and 60),
  make_key text not null,
  model_key text not null,
  -- Что меняем: свободный текст компании («Zahnriemen», «Ölwechsel»). Не enum —
  -- у каждого перевозчика свой набор, и чужие слова мы не переводим.
  title text not null check (length(title) between 1 and 80),
  title_key text not null,
  -- Значок пункта: человек узнаёт строку взглядом, не читая. Название свободное
  -- и на своём языке («Zahnriemen», «Ölwechsel»), угадывать по нему нельзя —
  -- поэтому значок выбирают из набора при заведении. Набор закрыт проверкой:
  -- это имена из `AppIconName`, и произвольная строка отрисовалась бы пустотой.
  icon text not null default 'wrench'
    check (icon in ('belt', 'oil', 'filter', 'brake', 'tire', 'coolant', 'spark', 'wrench')),
  -- Рестайлинг: отдельного поля у машины нет, а на практике поколение — это
  -- диапазон годов выпуска. «Sprinter 2013–2018» и «Sprinter 2019+» — два
  -- пункта с разными интервалами, машина попадает в свой по `vehicles.year`.
  -- Пусто с обеих сторон — пункт действует на все годы.
  year_from integer check (year_from is null or year_from between 1990 and 2100),
  year_to integer check (year_to is null or year_to between 1990 and 2100),
  constraint service_plan_items_years_order
    check (year_from is null or year_to is null or year_from <= year_to),
  interval_km integer not null check (interval_km > 0),
  interval_months integer check (interval_months is null or interval_months > 0),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Уникальность индексом, а не проверкой в коде: два «Ölwechsel» неразличимы в
-- выпадающем списке механика — он обнулит один, второй останется красным
-- навсегда. Частичный: после архивации то же название можно завести снова.
-- Диапазон годов входит в ключ: у одной модели два пункта «Zahnriemen» с
-- разными поколениями — это норма, а два одинаковых на один и тот же диапазон
-- неразличимы в списке механика.
create unique index service_plan_items_unique_live
  on public.service_plan_items (
    company_id, make_key, model_key, title_key,
    coalesce(year_from, 0), coalesce(year_to, 9999)
  )
  where archived_at is null;
create index service_plan_items_company_idx
  on public.service_plan_items (company_id, archived_at);

create trigger service_plan_items_set_updated_at
before update on public.service_plan_items
for each row execute function public.set_updated_at();

-- ── 2. Точка отсчёта у машины ───────────────────────────────────────────────
-- Текущее состояние, не история: история замен и так лежит в `repairs`.
create table public.vehicle_service_points (
  company_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  item_id uuid not null references public.service_plan_items (id) on delete cascade,
  -- Пробег и дата последней замены. NULL = «не задано»: пункт по этой машине
  -- МОЛЧИТ. Молчание честнее выдуманного срока, а «не задано» видно числом на
  -- экране регламента, чтобы оно не превратилось в невидимость.
  last_done_odometer integer check (last_done_odometer is null or last_done_odometer >= 0),
  last_done_on date,
  -- Кто поставил точку. Механик выбирает пункт руками и может ошибиться:
  -- обнулил «масло» вместо «ремня» — напоминание о ремне замолчит на 150 000 км,
  -- и узнать об этом неоткуда. Со ссылкой карточка пишет «с ремонта от 12.08», а
  -- смена пункта у ремонта переставляет точку обратно.
  set_by_repair_id uuid references public.repairs (id) on delete set null,
  -- Третье состояние: пункт этой машине НЕ НУЖЕН. У двух «Спринтеров» из
  -- двадцати цепь вместо ремня — без этого состояния такая машина либо вечно
  -- висит в списке незаполненных, либо каждый цикл получает красное
  -- напоминание о ремне, которого у неё нет.
  skipped_at timestamptz,
  skip_reason text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (vehicle_id, item_id)
);

create index vehicle_service_points_company_idx
  on public.vehicle_service_points (company_id, item_id);

create trigger vehicle_service_points_set_updated_at
before update on public.vehicle_service_points
for each row execute function public.set_updated_at();

-- ── 3. Ремонт закрывает пункт регламента ────────────────────────────────────
alter table public.repairs
  add column if not exists service_item_id uuid
  references public.service_plan_items (id) on delete set null;
create index if not exists repairs_service_item_idx
  on public.repairs (service_item_id) where service_item_id is not null;

-- ── RLS ─────────────────────────────────────────────────────────────────────
alter table public.service_plan_items enable row level security;
alter table public.vehicle_service_points enable row level security;

-- Читают мастерская И автопарк: блок «Регламент» стоит в карточке машины, и
-- человеку с одним правом на автопарк он должен показывать строки, а не пустую
-- рамку (тот же довод, что у 115 — чтение машин для топлива и мастерской).
create policy "service plan readable by maintenance and fleet"
  on public.service_plan_items for select to authenticated
  using (
    company_id in (select public.module_company_ids('maintenance'))
    or company_id in (select public.module_company_ids('fleet'))
  );

create policy "service plan writable by maintenance"
  on public.service_plan_items for all to authenticated
  using (company_id in (select public.edit_company_ids('maintenance')))
  with check (company_id in (select public.edit_company_ids('maintenance')));

create policy "service points readable by maintenance and fleet"
  on public.vehicle_service_points for select to authenticated
  using (
    company_id in (select public.module_company_ids('maintenance'))
    or company_id in (select public.module_company_ids('fleet'))
  );

create policy "service points writable by maintenance"
  on public.vehicle_service_points for all to authenticated
  using (company_id in (select public.edit_company_ids('maintenance')))
  with check (company_id in (select public.edit_company_ids('maintenance')));

commit;
