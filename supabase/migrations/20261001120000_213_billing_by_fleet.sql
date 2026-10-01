-- 213. Подписка по факту автопарка: день замера, оплачиваемые дни, исключение дня (01.10).
--
-- Зачем: решение владельца 01.10 — платят за то, что реально стоит в парке.
-- Поле «Машин в оплате» уходит, счёт месяца = максимум замеров (142) за месяц.
-- Прогулка по спеку (docs/superpowers/specs/2026-10-01-billing-by-fleet-design.md)
-- нашла три вещи, которые без схемы не решить:
--
-- 1. ДЕНЬ ЗАМЕРА. Ночной прогон (03:00 UTC = 05:00 Берлин) меряет окно «последние
--    24 часа» — это почти целиком ВЧЕРАШНИЙ день, а строка подписывалась датой
--    прогона. Машины, сданные 30.09 днём, попадали в строку «01.10» и в счёт
--    октября. Решение: строка подписывается вчерашней датой (код крона), а все
--    уже записанные строки сдвигаются на день назад здесь. Сдвиг — через
--    промежуточное смещение: первичный ключ (organization_id, day) проверяется
--    построчно, и прямой `day - 1` упёрся бы в соседний день. Триггер 142
--    запрещает правку закрытых дней — на время сдвига он выключен (это и есть
--    тот единственный раз, когда закрытые дни правятся, и он в журнале миграций).
--
-- 2. ОПЛАЧИВАЕМЫЕ ДНИ. В счёт идут только дни со статусом подписки «Активна»
--    (решение 01.10): пробный период любой длины — бесплатный, «только чтение»
--    не считается (клиент не может убрать машины, а пик рос бы). Статус на момент
--    замера пишет крон в `billable`. Старые строки размечаются по журналу
--    подписки (072): статус на конец дня — из последнего перехода до него.
--
-- 3. ИСПРАВЛЕНИЕ ОШИБКИ. Ошибочный импорт (дубль 60 машин), откаченный на
--    следующий день, уже сидит в замере, и пик месяца = 120. Правку строки замера
--    142 запрещает намеренно (урок 092: молчаливая правка суммы недоказуема).
--    Поэтому день исключает ПЛАТФОРМА событием в отдельной append-only таблице:
--    «не считать» с причиной и «вернуть» — тоже событие. Последнее событие дня
--    решает. Запись — только сервисным ключом после `requirePlatform`: клиент
--    исключать свои дни не должен (основание счёта, правило 114/092/135).
--    Чтение — админ компании: клиент видит, какие дни не посчитаны и почему.

begin;
set local lock_timeout = '5s';

-- Сдвиг дня ниже не идемпотентен: второй прогон увёл бы историю ещё на сутки.
-- Признак «уже применено» — новая таблица событий.
do $$ begin
  if to_regclass('public.organization_vehicle_day_events') is not null then
    raise exception '213 already applied: day shift must not run twice';
  end if;
end $$;

-- 1. Сдвиг дня замера на сутки назад.
alter table public.organization_vehicle_days disable trigger organization_vehicle_days_guard;
update public.organization_vehicle_days set day = day - 100000;
update public.organization_vehicle_days set day = day + 99999;
alter table public.organization_vehicle_days enable trigger organization_vehicle_days_guard;

-- 2. Оплачиваемый день.
alter table public.organization_vehicle_days
  add column if not exists billable boolean not null default true;

comment on column public.organization_vehicle_days.billable is
  'Подписка компании была «Активна» на момент замера (213). Пробный период и только чтение в счёт не идут. Строки до 213 — по журналу подписки (статус на конец дня).';

-- Старые строки: статус на КОНЕЦ описанного дня восстанавливаем по журналу
-- подписки (072: from_status/to_status с временем) — последний переход до конца
-- дня; переходов до него нет — исходный статус первого перехода после; журнала
-- нет вовсе — текущий статус. Дни до конца пробного периода не в счёт.
alter table public.organization_vehicle_days disable trigger organization_vehicle_days_guard;
update public.organization_vehicle_days d
   set billable = coalesce((
     select coalesce(
              (select e.to_status from public.subscription_events e
                where e.organization_id = d.organization_id and e.to_status is not null
                  and e.created_at < ((d.day + 1)::timestamp at time zone coalesce(o.timezone, 'Europe/Berlin'))
                order by e.created_at desc limit 1),
              (select e.from_status from public.subscription_events e
                where e.organization_id = d.organization_id and e.from_status is not null
                  and e.created_at >= ((d.day + 1)::timestamp at time zone coalesce(o.timezone, 'Europe/Berlin'))
                order by e.created_at asc limit 1),
              s.status) = 'active'
        and (s.trial_ends_at is null
             or d.day >= (s.trial_ends_at at time zone coalesce(o.timezone, 'Europe/Berlin'))::date)
       from public.subscriptions s
       join public.organizations o on o.id = s.organization_id
      where s.organization_id = d.organization_id), false);
alter table public.organization_vehicle_days enable trigger organization_vehicle_days_guard;

-- Без умолчания: крон, забывший колонку, должен падать, а не тихо писать «платный день».
alter table public.organization_vehicle_days alter column billable drop default;

-- 2б. Годовые договоры доживают свой срок (решение 01.10). Конец оплаченного года
-- фиксируется ОТДЕЛЬНОЙ колонкой один раз: `current_period_end` подвижен («+30»,
-- правка «Действует до»), и вывод «оплачено за год» из него после продления снова
-- снимал месячный счёт (разбор стыков 01.10). Новых годовых не появится — колонку
-- пишет только эта миграция; `billing_cycle` код больше не читает.
alter table public.subscriptions add column if not exists annual_paid_until timestamptz;
comment on column public.subscriptions.annual_paid_until is
  'Годовой договор, оплаченный до 01.10.2026 (213): до этого момента месячного счёта нет. Пишет только миграция 213.';
update public.subscriptions
   set annual_paid_until = current_period_end
 where billing_cycle = 'annual' and current_period_end is not null;

-- 3. Исключение дня из счёта — append-only события.
create table public.organization_vehicle_day_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  day date not null,
  action text not null check (action in ('exclude', 'include')),
  reason text not null default '' check (action = 'include' or length(trim(reason)) > 0),
  -- Без внешнего ключа намеренно: `on delete set null` — это UPDATE, его запретил
  -- бы append-only-триггер, и удаление аккаунта платформы падало бы. Кто исключил
  -- день — остаётся в журнале и после удаления аккаунта.
  actor_id uuid not null,
  created_at timestamptz not null default now()
);

comment on table public.organization_vehicle_day_events is
  'Исключение дня замера из счёта платформой (213): exclude с причиной / include. Append-only; последнее событие дня решает.';

create index organization_vehicle_day_events_org_idx
  on public.organization_vehicle_day_events (organization_id, day, created_at);

alter table public.organization_vehicle_day_events enable row level security;

-- Читают те же, кто видит замеры (149): админ и право «Подписка и счёт». Уже —
-- значило бы, что бухгалтер видит исключённый день посчитанным.
create policy "billing reads vehicle day events" on public.organization_vehicle_day_events
  for select to authenticated
  using (
    organization_id in (select public.admin_org_ids())
    or organization_id in (select public.module_company_ids('billing'))
  );

-- Запись — только service role: политик записи нет И права отозваны (114).
revoke insert, update, delete, truncate on public.organization_vehicle_day_events from authenticated, anon;
revoke select on public.organization_vehicle_day_events from anon;

-- Append-only и для сервисной роли: правка или удаление события — это та же
-- молчаливая правка основания счёта. Каскад от organizations пропускаем (ст. 17 DSGVO).
create or replace function public.vehicle_day_events_guard()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  if tg_op = 'INSERT' then
    -- Как у дней (142): счёт один на фирму, событие на депо ничего бы не исключило.
    if not exists (select 1 from public.organizations
                   where id = new.organization_id and parent_id is null) then
      raise exception 'organization_vehicle_day_events: % is not a head company', new.organization_id;
    end if;
    return new;
  end if;
  if tg_op = 'DELETE'
     and not exists (select 1 from public.organizations where id = old.organization_id) then
    return old;
  end if;
  raise exception 'organization_vehicle_day_events is append-only';
end;
$fn$;

create trigger organization_vehicle_day_events_guard
before insert or update or delete on public.organization_vehicle_day_events
for each row execute function public.vehicle_day_events_guard();

-- Правило 194: у каждой таблицы с organization_id — страж смены организации.
create trigger zzz_org_change_guard before update on public.organization_vehicle_day_events
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

commit;

-- Порядок выкладки: миграцию применить и код задеплоить между двумя ночными
-- прогонами (03:00 UTC): старый крон без колонки `billable` после миграции упадёт
-- (умолчания нет) — день без замера, но не неверный платный день.
--
-- Проверка в облаке (выполнить после применения):
-- select
--   (select count(*) from information_schema.columns
--     where table_name = 'organization_vehicle_days' and column_name = 'billable') as billable_col,
--   (select count(*) from information_schema.tables
--     where table_name = 'organization_vehicle_day_events') as events_table,
--   (select max(day) from public.organization_vehicle_days) as last_day,         -- вчера, не сегодня
--   (select count(*) from public.organization_vehicle_days where day >= current_date) as future_rows, -- 0
--   (select tgenabled from pg_trigger where tgname = 'organization_vehicle_days_guard') as days_guard, -- 'O'
--   (select count(*) from pg_trigger where tgname in ('organization_vehicle_day_events_guard','zzz_org_change_guard')
--      and tgrelid = 'public.organization_vehicle_day_events'::regclass) as event_guards,              -- 2
--   (select count(*) from public.organization_vehicle_days where billable) as billable_days,
--   (select count(*) from public.subscriptions where annual_paid_until is not null) as annual_until;  -- = числу годовых
