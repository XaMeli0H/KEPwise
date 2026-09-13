-- 136. Марка и модель машин к принятому виду (13.09).
--
-- Зачем: после импорта марка часто записана как «MB Sprinter», «VW T6»,
-- «MAN TGE» — сокращение или марка вместе с моделью в одном поле. Логотип
-- по такому не находится, справочник плодит дубли. С этого дня форма и импорт
-- приводят написание сами (src/lib/fleet/make-normalize.ts); эта миграция
-- чинит то, что уже заведено, теми же правилами: сокращение → каноническая
-- марка; модель, начинающаяся с той же марки («VW Crafter» при VW), — без
-- неё, иначе марка удваивается; хвост из поля марки → модель (целиком, если
-- модель пуста; спереди, если его в модели нет целым словом). Неизвестные
-- марки не трогаем. Повторный прогон ничего не меняет (идемпотентно).
begin;
set local lock_timeout = '5s';

create temporary table make_aliases (pattern text, canonical text) on commit drop;
insert into make_aliases values
  ('^(mercedes[ -]?benz|mercedes|merc|mb|daimler|benz)', 'Mercedes-Benz'),
  ('^(volkswagen|vw[ -]?nutzfahrzeuge|vw|vwn)', 'Volkswagen'),
  ('^man', 'MAN'),
  ('^ford', 'Ford'),
  ('^fiat', 'Fiat'),
  ('^renault', 'Renault'),
  ('^peugeot', 'Peugeot'),
  ('^citro[eë]n', 'Citroën'),
  ('^opel', 'Opel'),
  ('^toyota', 'Toyota'),
  ('^nissan', 'Nissan'),
  ('^iveco', 'Iveco'),
  ('^(saic[ -]?maxus|maxus|saic)', 'Maxus'),
  ('^hyundai', 'Hyundai');

with src as (
  -- пробелы из Excel («Mercedes  Benz») — по одному, как в make-normalize.ts
  select id, btrim(regexp_replace(make, E'\\s+', ' ', 'g')) as make, model from public.vehicles
),
matched as (
  select v.id, v.make, v.model, a.canonical,
         -- хвост: всё после марки (и разделителя), пробелы — по одному
         regexp_replace(btrim(regexp_replace(v.make, a.pattern || E'([\\s./-]+|$)', '', 'i')), E'\\s+', ' ', 'g') as rest,
         -- модель с той же маркой впереди — без неё (чужую марку не трогаем:
         -- сверяем только по алиасу, по которому совпала марка)
         case when v.model ~* (a.pattern || E'([\\s./-]|$)')
              then btrim(regexp_replace(v.model, a.pattern || E'([\\s./-]+|$)', '', 'i'))
              else v.model end as model_clean
  from src v
  join make_aliases a on v.make ~* (a.pattern || E'([\\s./-]|$)')
),
fixed as (
  select id, canonical as new_make,
         case
           when rest = '' then model_clean
           when model_clean = '' or model_clean is null then rest
           -- хвост уже есть в модели целым словом («Sprinter» в «Sprinter 316»)
           when position(' ' || lower(rest) || ' ' in ' ' || lower(regexp_replace(model_clean, E'\\s+', ' ', 'g')) || ' ') > 0 then model_clean
           else rest || ' ' || model_clean
         end as new_model,
         make as old_make, model as old_model
  from matched
)
update public.vehicles v
   set make = f.new_make, model = coalesce(f.new_model, '')
  from fixed f
 where f.id = v.id
   and (f.new_make <> v.make or coalesce(f.new_model, '') <> coalesce(v.model, ''));

-- Сокращения в общем справочнике прячем: канонические названия там уже есть
-- или появятся при следующей записи.
update public.vehicle_catalog
   set hidden_at = now()
 where kind = 'make' and hidden_at is null
   and value_key in ('mb', 'merc', 'benz', 'daimler', 'mercedes', 'vw', 'vwn', 'saic', 'saicmaxus');

commit;
