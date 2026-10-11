-- 261. Витрина ассистента `ai.fuel_fills`: топливо по заправкам (машина × месяц × продукт).
--
-- Зачем (спек docs/superpowers/specs/2026-10-11-fuel-month-audit-design.md, решение 12, § 5).
-- Ручной месячный учёт (`fuel_entries`, витрина `ai.fuel`) больше не пишется: с переходом на
-- аудит по месяцам топливо фирмы — это заправки из выписок (`fuel_transactions`). Ассистент
-- при этом знал только `ai.fuel` и на вопрос «сколько топлива ушло в октябре» отвечал бы по
-- журналу, в который никто не пишет, — уверенно и устаревшим числом. `ai.fuel` остаётся как
-- история до перехода (её состав и права 261 не трогает); новые месяцы — здесь.
--
-- Что отдаёт: строка на машину × месяц × продукт — литры, сумма нетто, число заправок, а у
-- основного топлива машины ещё километры и расход на 100 км.
--
-- ПРАВА — ГЛАВНОЕ. Витрина принадлежит владельцу схемы и RLS нижних таблиц НЕ применяет
-- (шапка 111): всё, что отсекает чужое, написано в самом определении.
--   1. Вход один — `ai.require_org('fuel')` ОДНИМ вызовом в `materialized`-CTE (как в 160):
--      он и берёт организацию запроса (`kepwise.ai_org`, её ставит только `ai.run_query`), и
--      проверяет НАСТОЯЩЕЕ членство с правом на топливо в ней — через `verified_uid()` (197),
--      то есть вход без второго фактора при включённой защите членством не считается. Нет
--      права или человек из другой фирмы — исключение (`module_forbidden:fuel`,
--      `not_a_member`), а не пустой ответ: ассистент называет закрытый раздел, а не «нулей нет».
--      Платформенный байпас сюда не проходит — как во всех витринах с 111.
--   2. Данные топлива лежат в ГОЛОВЕ компании (230), а человек спрашивает из своей локации.
--      Голова выводится из организации, которая УЖЕ прошла проверку п. 1
--      (`coalesce(parent_id, id)`), а не из ввода: сотрудник депо с правом на топливо видит
--      заправки компании — ровно как на экранах топлива (решение 230, п. 2: «у кого топливо
--      хотя бы в одной локации — видит общее»). Витрина строже экранов в одном: право нужно
--      в ТОЙ локации, из которой задан вопрос, а не в любой.
--   3. Машины и журнал пробега лежат в локациях. Присоединяются только строки локаций ЭТОЙ
--      компании (голова и её депо) — организация входит в условие join'а, а не следует из
--      того, что соседняя миграция всё перенесла аккуратно (урок 160). Заправка, чья машина
--      ушла в другую фирму (238), машину не называет: её литры остаются в сумме месяца
--      строкой без машины, id чужой машины наружу не уходит.
--   4. Номер парка и госномер НЕ маскируются правом `fleet` (в `ai.fuel` — маскируются).
--      Причина: экраны топлива уже показывают их любому с правом на топливо — именно для
--      машин, на которые ссылаются заправки компании (`fuel_company_labels`, 230, п. 6.3).
--      Витрина отдаёт ровно этот же круг машин; маска сделала бы ассистента слепее экрана,
--      с которого человек задаёт вопрос, и не закрыла бы ничего, что он не видит и так.
--   5. `security_barrier`: условия из запроса модели не опускаются внутрь определения.
--      Запрос пишет модель, а условие с «болтливой» функцией (приведение типа, которое
--      падает с текстом значения) планировщик вправе вычислить раньше условий витрины.
--      Здесь отсекать нечего — проверка в п. 1 либо пускает, либо роняет запрос, — но
--      полагаться на порядок вычисления условий в слое, который уже ломали (239), не будем.
--   6. `select` выдан только исполнителю `ai_reader`; `authenticated` и `anon` права нет,
--      прямой запрос к витрине мимо `ai.run_query` отвечает отказом.
--
-- Как считается, чтобы совпасть с экранами:
--   • месяц заправки — первые 7 символов `occurred_local` (местное время из выписки, § 3.1):
--     заправка 30.09 в 23:50 по Берлину — сентябрьская, хотя в UTC уже октябрь. Тот же срез,
--     что `monthOf` в src/lib/fuel-audit/month.ts;
--   • аннулированные заправки (`voided_at`) не считаются нигде — решение 15 спека аудита;
--   • сумма — `net_amount` (нетто по договорной цене). У заправки без цены она пуста, и
--     сумма строки тогда меньше настоящей; если цены нет ни у одной — null, а не ноль;
--   • километры — как в `ai.fuel` (160): последняя живая точка журнала за месяц минус
--     последняя живая точка ПРЕДЫДУЩЕГО календарного месяца; нет любой из двух или пробег не
--     вырос — null. Месяц журнала режется в поясе ГОЛОВЫ: месяц один на фирму, тем же поясом
--     считается «сегодня» в аудите (`loadMonthViews`). Точки берутся по всем локациям
--     компании: у переехавшей машины старые точки лежат в журнале прежней локации;
--   • километры и расход — ТОЛЬКО у основного топлива машины: AdBlue на тех же километрах
--     дал бы «расход 0,8 л/100 км», который человек прочтёт как расход машины. Основной
--     продукт выводится из `vehicles.fuel_type` — это копия `mainProductOf`
--     (src/lib/fuel-audit/monthly-fuel.ts): правишь одно — правь второе;
--   • расход не округлён (последний знак — дело того, кто показывает число, см. 160);
--   • архивные машины НЕ отсекаются (в `ai.fuel` отсекались): машина, ушедшая в архив в
--     октябре, в сентябре заправлялась, и её литры входят в счёт сентября.
--
-- Отличие от досье машины, о котором надо знать: досье делит километры между месяцами
-- пропорционально границам интервалов между показаниями (`consumptionForPeriod`), витрина
-- берёт разность показаний на границах месяца. При показании в конце каждого месяца числа
-- совпадают; при редких показаниях витрина честно отдаёт null там, где досье интерполирует.
--
-- Журнал читается не целиком: `ai.run_query` держит `statement_timeout = 4s` (104), а
-- телематика пишет десятки точек на машину в месяц. Поэтому точки ограничены машинами, у
-- которых есть заправки, и месяцами заправок плюс один месяц назад под базу.
--
-- Модуль доступа: 'fuel'. Таблиц, политик и функций миграция не создаёт и не меняет.
-- Каталог ассистента — src/lib/assistant/datasets.ts (сторож datasets.test.ts сверяет).
--
-- Проверка после применения (SQL Editor):
--   select
--     (select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum)
--        from pg_attribute a
--       where a.attrelid = 'ai.fuel_fills'::regclass and a.attnum > 0 and not a.attisdropped) as columns,
--     (select c.reloptions from pg_class c where c.oid = 'ai.fuel_fills'::regclass)        as options,
--     has_table_privilege('ai_reader', 'ai.fuel_fills', 'select')                            as reader_select,
--     has_table_privilege('authenticated', 'ai.fuel_fills', 'select')                        as auth_select,
--     has_table_privilege('anon', 'ai.fuel_fills', 'select')                                 as anon_select,
--     (select pg_get_viewdef('ai.fuel_fills'::regclass) like '%require_org(''fuel''%')       as gated,
--     to_regclass('ai.fuel') is not null                                                     as old_view_kept;
--   -- ожидаем: columns = vehicle_id uuid, fleet_number text, plate_number text, month date,
--   --          product text, liters numeric, net_amount numeric, fills integer, km integer,
--   --          per_100 numeric
--   --          options = {security_barrier=true} | t | f | f | t | t
begin;
set local lock_timeout = '5s';

create view ai.fuel_fills with (security_barrier = true) as
with org as materialized (
  -- ОДИН вызов require_org на всю витрину: он и выбирает организацию, и проверяет право.
  -- `materialized` — граница безопасности, а не подсказка планировщику (шапка 160).
  -- Отсюда же голова компании и её пояс — ими режутся данные и месяцы журнала ниже.
  select
    h.id as head_id,
    coalesce(nullif(h.timezone, ''), 'Europe/Berlin') as tz
  from public.organizations o
  join public.organizations h on h.id = coalesce(o.parent_id, o.id)
  where o.id = ai.require_org('fuel')
),
company as materialized (
  -- Локации компании: голова и её депо. Единственная граница для машин и журнала пробега.
  select c.id
  from public.organizations c
  join org on c.id = org.head_id or c.parent_id = org.head_id
),
fills as materialized (
  select
    -- Машина — только из локаций своей компании (п. 3 шапки); иначе строка без машины.
    v.id as vehicle_id,
    v.fleet_number,
    v.plate_number,
    -- Основной продукт машины — копия `mainProductOf` (monthly-fuel.ts).
    case
      when v.fuel_type::text = 'electric' then 'electric'
      when v.fuel_type::text = 'petrol' then 'petrol'
      when v.fuel_type is not null then 'diesel'
    end as main_product,
    (left(t.occurred_local, 7) || '-01')::date as month,
    t.product,
    sum(t.liters) as liters,
    sum(t.net_amount) as net_amount,
    count(*)::int as fills
  from public.fuel_transactions t
  join org on t.organization_id = org.head_id
  left join public.vehicles v
    on v.id = t.vehicle_id
   and v.organization_id in (select id from company)
  where t.voided_at is null
    -- Местное время приходит из выписки строкой; строка не того вида уронила бы приведение
    -- к дате и вместе с ним всю витрину. Загрузчик таких не пишет — это страховка.
    and t.occurred_local ~ '^[0-9]{4}-(0[1-9]|1[0-2])-'
  group by v.id, v.fleet_number, v.plate_number, v.fuel_type, 5, t.product
),
span as (
  -- Границы, за которые журнал читать незачем (как в 160).
  select min(month) as lo, max(month) as hi from fills where vehicle_id is not null
),
month_end as materialized (
  -- Последняя живая точка каждого месяца каждой машины; при равном времени — больший id,
  -- как `monthEndPoints` в TS (см. 160).
  select distinct on (o.vehicle_id, date_trunc('month', o.recorded_at at time zone org.tz))
    o.vehicle_id,
    date_trunc('month', o.recorded_at at time zone org.tz)::date as month,
    o.odometer
  from public.vehicle_odometer_entries o
  cross join org
  cross join span
  where o.organization_id in (select id from company)
    and o.vehicle_id in (select f.vehicle_id from fills f where f.vehicle_id is not null)
    and o.voided_at is null
    and o.recorded_at >= ((span.lo - interval '1 month') at time zone org.tz)
    and o.recorded_at < ((span.hi + interval '1 month') at time zone org.tz)
  order by
    o.vehicle_id,
    date_trunc('month', o.recorded_at at time zone org.tz),
    o.recorded_at desc,
    o.id desc
)
select
  f.vehicle_id,
  f.fleet_number,
  f.plate_number,
  f.month,
  f.product,
  f.liters,
  f.net_amount,
  f.fills,
  -- Километры — только у основного топлива и только если пробег вырос.
  case
    when f.product = f.main_product and p.odometer > b.odometer
    then (p.odometer - b.odometer)::int
  end as km,
  -- Без round: последний знак принадлежит тому, кто показывает число (160).
  case
    when f.product = f.main_product and p.odometer > b.odometer
    then f.liters * 100.0 / (p.odometer - b.odometer)::numeric
  end as per_100
from fills f
left join month_end p
  on p.vehicle_id = f.vehicle_id
 and p.month = f.month
left join month_end b
  on b.vehicle_id = f.vehicle_id
 and b.month = (f.month - interval '1 month')::date;

-- Витрину читает только исполнитель запросов ассистента. Отзыв — на случай умолчаний
-- схемы, выданных кем-то раньше: прямого чтения мимо `ai.run_query` быть не должно.
revoke all on ai.fuel_fills from public, anon, authenticated;
grant select on ai.fuel_fills to ai_reader;

comment on view ai.fuel_fills is
  'Топливо по заправкам из выписок: строка на машину × месяц × продукт. Месяц — по местному '
  'времени заправки; аннулированные заправки не считаются; архивные машины входят. Строка без '
  'машины (vehicle_id null) — заправки, не привязанные к машине компании. net_amount — нетто по '
  'договорной цене, только по заправкам с известной ценой. km и per_100 — только у основного '
  'топлива машины: последнее показание журнала пробега за месяц минус последнее за предыдущий '
  '(месяц в поясе головной организации), иначе null. У электромашины liters — кВт·ч, per_100 — '
  'кВт·ч/100 км. per_100 не округлён. Права: ai.require_org(''fuel''); данные — головной '
  'организации компании.';

commit;
