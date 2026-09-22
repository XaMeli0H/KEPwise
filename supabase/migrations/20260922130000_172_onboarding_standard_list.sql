-- 172. Онбординг: стандартным набором становится лист, по которому работают на проде.
--
-- Зачем: решение владельца 22.09. Шаблон 125 собирали по бумажной «Einarbeitungs-
-- Checkliste» год назад; с тех пор фирма довела список до девятнадцати пунктов и развела
-- их по смыслу — договоры и кадровые бумаги в «Административные», снаряжение и машину в
-- «Операционные». Владелец прислал этот список как эталон, и новые фирмы должны получать
-- именно его, а не прошлогодние тринадцать пунктов в перепутанных колонках.
--
-- Новые ключи (шесть): внесение изменений к обоим договорам, анкета, инструктажи
-- отдельной строкой, документы по жилью и подтверждение родительства. Прежние ключи
-- сохранены все до одного — в `employees.onboarding` галочка лежит ПО КЛЮЧУ, и
-- переименование ключа стёрло бы отметки у всех уже оформленных людей. `contract`
-- остаётся `contract`, хотя подпись из «Arbeitsvertrag / Unterweisungen» стала просто
-- «Arbeitsvertrag»: инструктажи выделены в свой пункт `briefings`.
--
-- СУЩЕСТВУЮЩИЕ ОРГАНИЗАЦИИ НЕ ТРОГАЕМ, и это главное решение этой миграции. 125 дослала
-- новые пункты всем подряд — тогда это было безопасно, потому что списки ещё никто не
-- вёл. Сейчас фирма ведёт свой: шесть «новых» пунктов она уже завела СВОИМИ строками, с
-- собственными ключами. Вставить рядом наши шесть значило бы показать каждый пункт
-- дважды — и в карточке, и в проценте оформленности. Поэтому новый набор получают:
--   * новые организации (триггер создания зовёт `seed_default_onboarding_items`);
--   * кнопка «Вернуть исходный набор» — по явному нажатию, с видимым результатом.
-- Фирме, которая уже собрала список руками, делать ничего не нужно: у неё он и так такой.
--
-- Модуль доступа не меняется, RLS не трогается: правится только тело служебной функции,
-- которая и раньше была `security definer` и наружу не открыта.
begin;
set local lock_timeout = '5s';

create or replace function public.seed_default_onboarding_items(p_org uuid)
returns void
language sql
security definer
set search_path to 'public'
as $$
  insert into public.onboarding_items (organization_id, key, sort_order, is_default, item_group)
  select p_org, k.key, k.ord, true, k.grp
  from (values
    -- Административные: договоры и кадровые бумаги.
    ('internship_contract', 1, 'field'),
    ('internship_contract_change', 2, 'field'),
    ('contract', 3, 'field'),
    ('contract_change', 4, 'field'),
    ('personnel_questionnaire', 5, 'field'),
    ('briefings', 6, 'field'),
    ('accommodation_docs', 7, 'field'),
    ('parenthood_proof', 8, 'field'),
    -- Операционные: пропуск, снаряжение, машина, карта, учёт времени.
    ('id', 9, 'office'),
    ('scanner', 10, 'office'),
    ('tour', 11, 'office'),
    ('docs', 12, 'office'),
    ('training', 13, 'office'),
    ('sublease', 14, 'office'),
    ('vehicle', 15, 'office'),
    ('card', 16, 'office'),
    ('equipment_instructions', 17, 'office'),
    ('clothing', 18, 'office'),
    ('timesheet', 19, 'office')
  ) as k(key, ord, grp)
  on conflict (organization_id, key) do nothing;
$$;

comment on function public.seed_default_onboarding_items(uuid) is
  'Эталонный набор из 19 пунктов — лист компании в редакции 22.09 (172). СЛУЖЕБНАЯ: вызывается триггером создания организации и обёрткой restore_default_onboarding_items(). Наружу не открывать — параметр-организация делает её межарендной.';

commit;
