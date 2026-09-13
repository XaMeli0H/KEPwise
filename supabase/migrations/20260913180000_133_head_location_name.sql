-- 133. Имя основной локации (13.09).
--
-- Основная локация — сама строка компании, и её name идёт в акты, письма и
-- Impressum. Владелец хочет называть основную локацию как площадку («Depot
-- Nord»), не трогая имени фирмы. Отдельная колонка: пусто — интерфейс
-- показывает «Основная»; заполнена — её имя. У дочерних локаций не
-- используется (у них name и есть имя локации).
begin;
set local lock_timeout = '5s';

alter table public.organizations
  add column if not exists location_name text
    constraint organizations_location_name_len check (char_length(location_name) between 1 and 80);

comment on column public.organizations.location_name is
  'Имя основной локации для интерфейса; null = «Основная». Имя фирмы — name.';

-- 128 отозвала update целиком и выдала по колонкам — новую колонку надо
-- выдать явно, иначе переименование молча падает в «нет прав» (RLS-то пускает).
grant update (location_name) on public.organizations to authenticated;

commit;
