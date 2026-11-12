-- AdBlue вне аудита топлива (решение владельца 12.11.2026,
-- docs/superpowers/specs/2026-11-12-audit-ignore-adblue-design.md).
--
-- ЗАЧЕМ. Новый код больше не выдаёт замечаний из-за заправок AdBlue. Уже сохранённые замечания
-- уходят в «больше не актуально» сами — но только в тех половинах, которые пересчитываются.
-- Закрытые месяцы, замороженные сменой порогов, рядовой пересчёт не трогает вовсе, а октябрь
-- 2026 закрыт до итогов месяца и получит итог через «Собрать итог» (оно НЕ пересчитывает, а
-- собирает месяц из замечаний как есть). Этот догон один раз помечает ушедшими сохранённые
-- замечания, которые вызваны ТОЛЬКО AdBlue, во всех месяцах. После него «Собрать итог» у
-- октября соберёт итог уже без AdBlue — платформенный полный пересчёт для этого не нужен.
--
-- ЧТО МЕНЯЕТ. Одну колонку: `resolved_gone = true`, и только у строк, где она ещё false.
-- Решение человека (`status`, `status_by`, `status_at`), заметка, снимок решения
-- (`decided_details`), `first_seen_at`, `details` — не трогаются. Месяц не открывается:
-- ушедшее замечание не входит ни в «осталось N», ни в «решений изменилось после закрытия»;
-- события журнала месяца этот догон не пишет. Сохранённые итоги месяцев (снимок в журнале) не
-- меняются; в PDF полного отчёта ушедшие идут одной строкой-числом, как любые ушедшие.
--
-- КАКИЕ ЗАМЕЧАНИЯ УЗНАЁТ:
--   (1) по заправке (A1–A7, A10): заправка замечания — AdBlue (по `fuel_transactions.product`);
--       заправки уже нет (файл откатили, ссылка погасла) — по `details.product = 'adblue'`
--       (его пишут A1, A2, A3, A10; у A4–A7 продукта в деталях нет — такие остаются);
--   (2) по машине за период — N и A11 с `details.product = 'adblue'` («расход AdBlue»);
--   (3) «бак не задан» (A2, info) только про AdBlue: `details.products = 'adblue'`;
--   (4) «за день больше бака» (A8) с `details.product = 'adblue'` — только если в тот день у
--       той карты НЕ было ни одной живой заправки другого продукта: иначе под тем же ключом
--       может жить настоящий перелив дизеля, его разберёт пересчёт;
--   (5) «заправки без привязки» (A9), у которых среди заправок карты за половину без привязки
--       сейчас ТОЛЬКО AdBlue.
-- КАКИЕ НЕ УЗНАЁТ И ОСТАВЛЯЕТ: A9 со смесью AdBlue и дизеля без привязки (замечание верное,
-- у него лишь станут меньше счёт и литры при следующем пересчёте половины — решение по нему
-- при уменьшении не гаснет); «бак не задан» с перечнем «diesel, adblue» (info, перечень
-- исправит пересчёт); A8 из пункта (4) с заправкой другого продукта в тот день; построчные
-- A4–A7 без заправки. Их число — в проверке ниже, второй строкой.
--
-- КОГДА. Один раз в SQL Editor ПОСЛЕ того, как деплой с кодом «AdBlue вне аудита» стал Ready
-- (старый код снова выдал бы эти замечания). Повтор безопасен: второй запуск помечает 0 строк.
-- Это НЕ миграция: схема не меняется, локальный db:reset в догоне не нуждается.

begin;

with adblue_findings as (
  -- (1) по заправке AdBlue
  select f.id
    from public.fuel_audit_findings f
    join public.fuel_transactions t on t.id = f.transaction_id and t.organization_id = f.organization_id
   where f.subject_kind = 'transaction' and t.product = 'adblue'
  union
  select f.id
    from public.fuel_audit_findings f
   where f.subject_kind = 'transaction' and f.transaction_id is null and f.details ->> 'product' = 'adblue'
  union
  -- (2) «расход AdBlue»
  select f.id
    from public.fuel_audit_findings f
   where f.subject_kind = 'vehicle_period' and f.rule in ('N', 'A11') and f.details ->> 'product' = 'adblue'
  union
  -- (3) «бак не задан» только про AdBlue
  select f.id
    from public.fuel_audit_findings f
   where f.rule = 'A2' and f.details ->> 'reason' = 'no_tank' and f.details ->> 'products' = 'adblue'
  union
  -- (4) перелив дня по AdBlue, и других продуктов у карты в тот день не было
  select f.id
    from public.fuel_audit_findings f
   where f.rule = 'A8' and f.details ->> 'product' = 'adblue' and f.period_from is not null
     and not exists (
       select 1 from public.fuel_transactions t
        where t.organization_id = f.organization_id and t.voided_at is null and t.product <> 'adblue'
          and left(t.occurred_local, 10) = f.period_from::text
          and ((f.card_id is not null and t.card_id = f.card_id)
            or (coalesce(f.details ->> 'card', '') <> ''
                and lower(regexp_replace(t.card_number_raw, '\s+', '', 'g'))
                  = lower(regexp_replace(f.details ->> 'card', '\s+', '', 'g')))))
  union
  -- (5) без привязки у карты за половину — одни AdBlue
  select f.id
    from public.fuel_audit_findings f
   where f.rule = 'A9' and f.period_from is not null and f.period_to is not null
     and exists (
       select 1 from public.fuel_transactions t
        where t.organization_id = f.organization_id and t.voided_at is null
          and t.resolution in ('no_card', 'no_holder', 'no_vehicle') and t.product = 'adblue'
          and left(t.occurred_local, 10) between f.period_from::text and f.period_to::text
          and ((f.card_id is not null and t.card_id = f.card_id)
            or (coalesce(f.details ->> 'card', '') <> ''
                and lower(regexp_replace(t.card_number_raw, '\s+', '', 'g'))
                  = lower(regexp_replace(f.details ->> 'card', '\s+', '', 'g')))))
     and not exists (
       select 1 from public.fuel_transactions t
        where t.organization_id = f.organization_id and t.voided_at is null
          and t.resolution in ('no_card', 'no_holder', 'no_vehicle') and t.product <> 'adblue'
          and left(t.occurred_local, 10) between f.period_from::text and f.period_to::text
          and ((f.card_id is not null and t.card_id = f.card_id)
            or (coalesce(f.details ->> 'card', '') <> ''
                and lower(regexp_replace(t.card_number_raw, '\s+', '', 'g'))
                  = lower(regexp_replace(f.details ->> 'card', '\s+', '', 'g')))))
),
marked as (
  update public.fuel_audit_findings f
     set resolved_gone = true
   where f.id in (select id from adblue_findings) and f.resolved_gone = false
  returning f.rule, f.status
)
-- Что помечено: по правилу и по решению под ним (решение остаётся как было).
select rule, status, count(*) as marked from marked group by rule, status order by rule, status;

commit;

-- ═══ Проверка ═══════════════════════════════════════════════════════════════
-- Ожидается одна строка: adblue_still_live = 0. Второе число — справочное: замечания с
-- AdBlue, которые догон намеренно оставил (см. «КАКИЕ НЕ УЗНАЁТ»); 0 или больше — оба нормальны.
--   adblue_still_live | left_on_purpose
--   ------------------+----------------
--                   0 |              n
select
  (select count(*)
     from public.fuel_audit_findings f
     left join public.fuel_transactions t on t.id = f.transaction_id and t.organization_id = f.organization_id
    where f.resolved_gone = false
      and ((f.subject_kind = 'transaction' and t.product = 'adblue')
        or (f.subject_kind = 'transaction' and f.transaction_id is null and f.details ->> 'product' = 'adblue')
        or (f.subject_kind = 'vehicle_period' and f.rule in ('N', 'A11') and f.details ->> 'product' = 'adblue')
        or (f.rule = 'A2' and f.details ->> 'reason' = 'no_tank' and f.details ->> 'products' = 'adblue'))
  ) as adblue_still_live,
  (select count(*)
     from public.fuel_audit_findings f
    where f.resolved_gone = false
      and ((f.rule = 'A8' and f.details ->> 'product' = 'adblue')
        or (f.rule = 'A2' and f.details ->> 'reason' = 'no_tank' and f.details ->> 'products' like '%adblue%')
        or (f.rule = 'A9' and exists (
              select 1 from public.fuel_transactions t
               where t.organization_id = f.organization_id and t.voided_at is null
                 and t.resolution in ('no_card', 'no_holder', 'no_vehicle') and t.product = 'adblue'
                 and left(t.occurred_local, 10) between f.period_from::text and f.period_to::text
                 and ((f.card_id is not null and t.card_id = f.card_id)
                   or lower(regexp_replace(t.card_number_raw, '\s+', '', 'g'))
                        = lower(regexp_replace(coalesce(f.details ->> 'card', ''), '\s+', '', 'g'))))))
  ) as left_on_purpose;
