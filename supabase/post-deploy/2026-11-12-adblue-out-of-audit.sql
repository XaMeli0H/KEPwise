-- AdBlue вне аудита топлива (решение владельца 12.11.2026,
-- docs/superpowers/specs/2026-11-12-audit-ignore-adblue-design.md).
--
-- ЗАЧЕМ. Новый код больше не выдаёт замечаний из-за заправок AdBlue. Уже сохранённые замечания
-- уходят в «больше не актуально» сами — но только в половинах, которые пересчитываются, а
-- закрытый месяц пересчёт трогает не всегда (замороженный — никогда). Октябрь 2026 закрыт до
-- итогов месяца и получит итог через «Собрать итог» — оно НЕ пересчитывает, а собирает месяц из
-- замечаний как есть. Этот догон один раз помечает ушедшими сохранённые замечания, которые
-- вызваны ТОЛЬКО AdBlue, во всех месяцах. После него «Собрать итог» у октября соберёт итог без
-- AdBlue; платформенный полный пересчёт для этого не нужен (и не советуется).
--
-- ЧТО МЕНЯЕТ. Одну колонку: `resolved_gone = true`, и только у строк, где она ещё false.
-- Решение (`status`, `status_by`, `status_at`), заметка, снимок решения (`decided_details`),
-- `details`, `first_seen_at` не трогаются — это доказывает проверка (3) ниже. Месяц не
-- открывается: ушедшее замечание не входит ни в «осталось N», ни в «решений изменилось после
-- закрытия»; события журнала месяца догон не пишет; сохранённые итоги месяцев не меняются.
--
-- КАКИЕ ЗАМЕЧАНИЯ ПОМЕЧАЕТ:
--   (1) по заправке (A1–A7, A10): заправка замечания — AdBlue (`fuel_transactions.product`);
--       заправки уже нет (файл откатили) — по `details.product = 'adblue'` (его пишут A1, A2,
--       A3, A10; у A4–A7 продукта в деталях нет — такие остаются как есть);
--   (2) «перерасход против нормы» (N) и «выше своей группы» (A11) с `details.product = 'adblue'`
--       — ТОЛЬКО если у машины нет ни одной живой заправки другого продукта с 45 дней до начала
--       половины по 45 дней после её конца. Эти правила держат одно замечание на машину за
--       половину и называют ХУДШИЙ продукт: за AdBlue мог стоять настоящий перерасход дизеля.
--       Окно шире половины намеренно — расход считается по отрезкам между показаниями пробега,
--       а отрезок захватывает заправки до и после половины;
--   (3) «бак не задан» (A2, подсказка) только про AdBlue: `details.products = 'adblue'`;
--   (4) «за день больше бака» (A8) с `details.product = 'adblue'` — только если у той карты в
--       тот день нет ни одной живой заправки другого продукта (тот же довод, что в (2));
--   (5) «заправки без привязки» (A9), у которых среди непривязанных заправок карты за половину
--       сейчас только AdBlue.
-- КАКИЕ ОСТАВЛЯЕТ (и перечисляет в отчёте строками `left`): N / A11 / A8 про AdBlue, у машины
-- или карты которых есть заправки другого продукта, — в закрытом месяце они останутся такими,
-- какими их закрыли, в открытом их разберёт пересчёт. Без перечня (справочно, строкой `info`):
-- A9 со смесью AdBlue и дизеля (замечание верное, при пересчёте у него уменьшатся счёт и
-- литры) и «бак не задан» с перечнем «diesel, adblue» (подсказка).
--
-- КОГДА. Один раз в SQL Editor ПОСЛЕ того, как деплой с кодом «AdBlue вне аудита» стал Ready.
-- Файл запускать ЦЕЛИКОМ. Повтор безопасен: второй запуск помечает 0 строк. Это НЕ миграция.
--
-- ВСЁ ИЛИ НИЧЕГО. Пометки, отчёт и четыре проверки идут в ОДНОЙ транзакции, проверки — до
-- `commit`. Хоть одна проверка не 0 — догон падает с ошибкой «adblue: догон отменён,
-- проверки 1=… 2=… 3=… 4=…», транзакция откатывается целиком, ничего не применено (пришли
-- текст ошибки разработчику). Все проверки 0 — commit, и последний запрос показывает отчёт.
--
-- ПРЕДУПРЕЖДЕНИЕ РЕДАКТОРА. SQL Editor может спросить про «destructive operation»: это
-- `drop table if exists pg_temp.adblue_report` в начале — временная таблица отчёта САМОГО
-- скрипта (живёт до конца сеанса, чтобы отчёт был виден после commit). Других drop, delete
-- и truncate в файле нет; данные фирм меняет только `update … set resolved_gone = true`.
--
-- ОТЧЁТ (колонки section | rule | product | subject | half | decision | n):
--   marked  — по строке на правило и продукт: что помечено; product везде adblue;
--   left    — по строке на оставленное N / A11 / A8 (госномер или карта, половина или день, решение);
--   info    — справочные числа (A9 со смесью, «бак не задан» со смесью);
--   check   — четыре доказательства, у каждого n = 0 (иначе до отчёта дело не дойдёт):
--     1_live_on_adblue_fill        живых замечаний по заправке AdBlue;
--     2_live_adblue_not_listed     живых N / A11 / A8 про AdBlue, которых нет среди `left`
--                                  (и `left`, которые уже не живые) — живые ровно те, что в перечне;
--     3_decisions_changed          строк, у которых изменились решение, его автор или дата,
--                                  заметка, снимок решения, details или first_seen_at;
--     4_marked_not_adblue          помеченных строк, чей продукт не AdBlue, плюс строк, у которых
--                                  пометка «ушла» изменилась, но догон их не помечал.

drop table if exists pg_temp.adblue_report;

begin;

-- Снимок до догона: им проверка (3) и (4) докажет, что больше ничего не изменилось.
create temp table adblue_before on commit drop as
select id, status, status_by, status_at, note, decided_details, details, first_seen_at, resolved_gone
  from public.fuel_audit_findings;

-- Замечания, связанные с AdBlue, и что с ними делать: mark — пометить, left — оставить.
create temp table adblue_class on commit drop as
with f as (
  select f.*, t.product as tx_product,
         lower(regexp_replace(coalesce(f.details ->> 'card', ''), '\s+', '', 'g')) as card_key
    from public.fuel_audit_findings f
    left join public.fuel_transactions t on t.id = f.transaction_id and t.organization_id = f.organization_id
   where f.resolved_gone = false
),
same_card as (
  -- Заправки карты замечания (по card_id или по номеру из выписки, как правило A9).
  select f.id as finding_id, t.product, t.resolution, left(t.occurred_local, 10) as day
    from f
    join public.fuel_transactions t on t.organization_id = f.organization_id and t.voided_at is null
     and ((f.card_id is not null and t.card_id = f.card_id)
       or (f.card_key <> '' and lower(regexp_replace(t.card_number_raw, '\s+', '', 'g')) = f.card_key))
   where f.rule in ('A8', 'A9')
     and left(t.occurred_local, 10) between f.period_from::text and f.period_to::text
)
select f.id, f.rule, 'adblue'::text as product,
       case
         when f.rule in ('N', 'A11') and exists (
           select 1 from public.fuel_transactions t
            where t.organization_id = f.organization_id and t.voided_at is null
              and t.vehicle_id = f.vehicle_id and t.product <> 'adblue'
              and left(t.occurred_local, 10) between (f.period_from - 45)::text and (f.period_to + 45)::text)
           then 'left'
         when f.rule = 'A8' and exists (
           select 1 from same_card s where s.finding_id = f.id and s.product <> 'adblue')
           then 'left'
         else 'mark'
       end as action
  from f
 where (f.subject_kind = 'transaction' and f.tx_product = 'adblue')
    or (f.subject_kind = 'transaction' and f.transaction_id is null and f.details ->> 'product' = 'adblue')
    or (f.subject_kind = 'vehicle_period' and f.rule in ('N', 'A11') and f.details ->> 'product' = 'adblue')
    or (f.rule = 'A2' and f.details ->> 'reason' = 'no_tank' and f.details ->> 'products' = 'adblue')
    or (f.rule = 'A8' and f.details ->> 'product' = 'adblue' and f.period_from is not null)
    or (f.rule = 'A9' and f.period_from is not null and f.period_to is not null
        and exists (select 1 from same_card s where s.finding_id = f.id
                      and s.resolution in ('no_card', 'no_holder', 'no_vehicle') and s.product = 'adblue')
        and not exists (select 1 from same_card s where s.finding_id = f.id
                      and s.resolution in ('no_card', 'no_holder', 'no_vehicle') and s.product <> 'adblue'));

create temp table adblue_marked on commit drop as
with upd as (
  update public.fuel_audit_findings f
     set resolved_gone = true
   where f.id in (select id from adblue_class where action = 'mark') and f.resolved_gone = false
  returning f.id
)
select id from upd;

-- ═══ Отчёт и проверка — ДО commit ═══════════════════════════════════════════
-- Продукт замечания определяется здесь заново, НЕ условиями догона: по заправке — её продукт,
-- иначе `details.product`, у «бак не задан» — перечень, у A9 — продукты непривязанных заправок
-- карты за половину. Таблица отчёта переживает commit — её покажет последний запрос.
create temp table adblue_report as
with now_f as (
  select f.*, t.product as tx_product
    from public.fuel_audit_findings f
    left join public.fuel_transactions t on t.id = f.transaction_id and t.organization_id = f.organization_id
),
product_of as (
  select f.id, f.rule,
         case
           when f.subject_kind = 'transaction' then coalesce(f.tx_product, f.details ->> 'product', '?')
           when f.rule = 'A2' and f.details ->> 'reason' = 'no_tank' then coalesce(f.details ->> 'products', '?')
           when f.rule = 'A9' then coalesce((
             select string_agg(distinct t.product, ', ' order by t.product)
               from public.fuel_transactions t
              where t.organization_id = f.organization_id and t.voided_at is null
                and t.resolution in ('no_card', 'no_holder', 'no_vehicle')
                and left(t.occurred_local, 10) between f.period_from::text and f.period_to::text
                and ((f.card_id is not null and t.card_id = f.card_id)
                  or lower(regexp_replace(t.card_number_raw, '\s+', '', 'g'))
                       = lower(regexp_replace(coalesce(f.details ->> 'card', ''), '\s+', '', 'g')))), '?')
           else coalesce(f.details ->> 'product', '?')
         end as product
    from now_f f
),
left_list as (
  select c.id, f.rule,
         coalesce(v.plate_number, f.details ->> 'card', f.vehicle_id::text, '?') as subject,
         case when f.rule = 'A8' then f.period_from::text else f.period_from::text || '…' || f.period_to::text end as half,
         f.status as decision
    from adblue_class c
    join public.fuel_audit_findings f on f.id = c.id
    left join public.vehicles v on v.id = f.vehicle_id
   where c.action = 'left'
),
live_worst_adblue as (
  select f.id from public.fuel_audit_findings f
   where f.resolved_gone = false and f.rule in ('N', 'A11', 'A8') and f.details ->> 'product' = 'adblue'
),
report as (
  select 'marked' as section, p.rule, p.product, null::text as subject, null::text as half, null::text as decision, count(*) as n
    from adblue_marked m join product_of p on p.id = m.id
   group by p.rule, p.product
  union all
  select 'left', l.rule, 'adblue', l.subject, l.half, l.decision, 1 from left_list l
  union all
  select 'info', 'A9', 'adblue + other', null, null, null, count(*)
    from product_of p join public.fuel_audit_findings f on f.id = p.id
   where f.resolved_gone = false and p.rule = 'A9' and p.product like '%adblue%' and p.product <> 'adblue'
  union all
  select 'info', 'A2 no_tank', 'adblue + other', null, null, null, count(*)
    from public.fuel_audit_findings f
   where f.resolved_gone = false and f.rule = 'A2' and f.details ->> 'reason' = 'no_tank'
     and f.details ->> 'products' like '%adblue%' and f.details ->> 'products' <> 'adblue'
  union all
  select 'check', '1_live_on_adblue_fill', null, null, null, null, count(*)
    from now_f f
   where f.resolved_gone = false and f.subject_kind = 'transaction'
     and (f.tx_product = 'adblue' or (f.transaction_id is null and f.details ->> 'product' = 'adblue'))
  union all
  select 'check', '2_live_adblue_not_listed', null, null, null, null,
         (select count(*) from live_worst_adblue w where w.id not in (select id from left_list))
       + (select count(*) from left_list l where l.id not in (select id from live_worst_adblue))
  union all
  select 'check', '3_decisions_changed', null, null, null, null, count(*)
    from public.fuel_audit_findings f join adblue_before b on b.id = f.id
   where (f.status, f.status_by, f.status_at, f.note, f.decided_details, f.details, f.first_seen_at)
         is distinct from (b.status, b.status_by, b.status_at, b.note, b.decided_details, b.details, b.first_seen_at)
  union all
  select 'check', '4_marked_not_adblue', null, null, null, null,
         (select count(*) from adblue_marked m join product_of p on p.id = m.id where p.product <> 'adblue')
       + (select count(*) from public.fuel_audit_findings f join adblue_before b on b.id = f.id
           where f.resolved_gone is distinct from b.resolved_gone and f.id not in (select id from adblue_marked))
)
select * from report;

-- Хоть одна проверка не 0 — ошибка, и транзакция откатывается целиком.
do $check$
declare
  c1 bigint; c2 bigint; c3 bigint; c4 bigint;
begin
  select n into c1 from adblue_report where section = 'check' and rule = '1_live_on_adblue_fill';
  select n into c2 from adblue_report where section = 'check' and rule = '2_live_adblue_not_listed';
  select n into c3 from adblue_report where section = 'check' and rule = '3_decisions_changed';
  select n into c4 from adblue_report where section = 'check' and rule = '4_marked_not_adblue';
  if c1 <> 0 or c2 <> 0 or c3 <> 0 or c4 <> 0 then
    raise exception 'adblue: догон отменён, ничего не применено; проверки 1=% 2=% 3=% 4=%', c1, c2, c3, c4;
  end if;
end
$check$;

commit;

select * from adblue_report
 order by case section when 'marked' then 1 when 'left' then 2 when 'info' then 3 else 4 end, rule, subject, half;
