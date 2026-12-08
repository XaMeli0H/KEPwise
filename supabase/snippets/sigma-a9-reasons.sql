-- Sigma, открытые A9 «заправки без привязки»: почему строка не привязалась.
--   no_card    — карты нет в списке карт;  no_holder — карта есть, но за ней никто не числится
--   на дату заправки (журнал выдачи карт пуст или с дырой);  no_vehicle — у держателя нет машины.
-- Только чтение.
select
  f.details ->> 'reasons'                                   as prichina,
  count(*)                                                  as nahodok,
  count(distinct f.details ->> 'card')                      as kart,
  sum((f.details ->> 'count')::int)                         as zapravok,
  count(distinct f.details ->> 'card')
    filter (where not exists (select 1 from public.fuel_card_handovers h where h.card_id = f.card_id))
                                                            as kart_bez_zhurnala
from public.fuel_audit_findings f
join public.organizations o on o.id = f.organization_id
where o.name ilike '%sigma%'
  and f.rule = 'A9' and f.status = 'open' and not f.resolved_gone
group by 1
order by nahodok desc;
