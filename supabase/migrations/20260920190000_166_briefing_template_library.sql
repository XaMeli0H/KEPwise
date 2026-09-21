-- 166. Библиотека материалов инструктажей: платформенный бакет + реестр редакций.
--
-- Зачем: владелец дал шесть готовых бланков под подпись в четырёх языках
-- (DE/RU/EN/RO), редакция 2026.1 — три годовых Gesamtunterweisung по рабочему
-- месту (доставка, мастерская, офис) и три разовых при приёме
-- (Datenschutzvereinbarung, Gleichbehandlung/AGG, Ausweispflicht). Решение
-- владельца 19.09: материалы ОБЩИЕ для всех фирм, программа ими делится. До
-- сих пор человек должен был принести материал с диска и сам знать, какая тема
-- кому положена и как часто.
--
-- ВНИМАНИЕ: briefing_templates — вторая прикладная таблица без organization_id
-- (первая — vehicle_catalog, 084), и это осознанное исключение из правила
-- мультиарендности. Обоснование то же, что в 084:
--   * здесь лежат ТОЛЬКО ссылки на общие бланки-образцы, одинаковые для всех
--     фирм, — не данные клиента;
--   * смысл таблицы именно в общности: редакцию выкладывает платформа один
--     раз, и её видят все фирмы.
-- Всё, что является данными компании (кто подписал, когда, какой файл ушёл в
-- ведомость), лежит в staff_briefings / staff_briefing_participants под RLS
-- своей организации. Сюда не попадает ничего.
--
-- Доступ к таблице закрыт наглухо: RLS включена, политик нет — через PostgREST
-- её не прочитать никакой пользовательской ролью (паттерн 050/084). Читают
-- приложения через security definer функцию briefing_templates_list(), которая
-- отдаёт только описание редакции (пути в приватном бакете без подписанной
-- ссылки бесполезны). Пишет ТОЛЬКО сервисный ключ после requirePlatform().
--
-- Бакет briefing-templates — приватный, без единой политики на storage.objects
-- для authenticated/anon (паттерн report-exports из 150): ни одна фирма не
-- имеет права записи в него по построению, а скачивание идёт подписанной
-- ссылкой, которую выдаёт сервер после проверки права `compliance`.
--
-- Append-only по замыслу: платформа НИКОГДА не удаляет и не переписывает
-- редакцию — новая редакция кладёт НОВЫЙ объект и НОВУЮ строку, старая
-- остаётся. Причина не в аккуратности: на старую редакцию ссылаются копии
-- материалов, уже вшитые в закрытые ведомости фирм (material_template_id
-- ниже), а закрытая ведомость неизменяема (страж 153). Перезаписать редакцию
-- «на месте» означало бы, что у двух фирм один и тот же номер редакции стоит
-- под разными текстами, и в базе об этом нет ни следа, — поэтому загрузка из
-- кабинета отказывает, если путь уже занят, и просит новую дату или версию.
-- Права insert/update/delete у authenticated и anon отозваны ниже: писать
-- может только сервисный ключ.

begin;
set local lock_timeout = '5s';

-- ── Бакет: только сервисный ключ, клиентских политик нет ─────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('briefing-templates', 'briefing-templates', false, 20971520, array['application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = 20971520,
      allowed_mime_types = excluded.allowed_mime_types;

-- ── Реестр редакций ──────────────────────────────────────────────────────────
create table if not exists public.briefing_templates (
  id uuid primary key default gen_random_uuid(),
  -- Тот же список, что у staff_briefings.category (153/154): материал берут в
  -- ведомость, и расхождение списков означало бы материал без темы.
  category text not null check (category in (
    'gesamtunterweisung',
    'datenschutz',
    'gleichbehandlung',
    'ausweispflicht',
    'arbeitsschutz',
    'fahrer_uvv',
    'ladungssicherung',
    'brandschutz',
    'gefahrstoffe'
  )),
  -- Вариант годовой темы по рабочему месту. Пустая строка (а не null) — тема
  -- без вариантов: так уникальный индекс по storage_path и сравнения в коде
  -- работают без тройственной логики.
  variant text not null default '' check (variant in ('', 'driver', 'workshop', 'office')),
  -- tr и pl в списке есть, хотя материалов на них нет: словарь программы знает
  -- шесть языков, и появись перевод — строка ляжет без миграции.
  locale text not null check (locale in ('de', 'ru', 'ro', 'en', 'tr', 'pl')),
  -- Дата редакции: печатается человеку и входит в имя объекта. По ней фирма
  -- видит, что её копия старее выложенной.
  edition_date date not null,
  -- Человеческая метка версии из самого бланка, «2026.1».
  version_label text not null,
  -- <category>/<variant|'-'>/<locale>/<edition>-v<label>.pdf в бакете
  -- briefing-templates. Уникален: занятый путь — это уже выложенная редакция,
  -- и загрузка из кабинета на нём отказывает (новая дата или версия).
  storage_path text not null unique,
  -- Имя для скачивания — как его ждёт человек, по-немецки.
  file_name text not null,
  -- Основание одной строкой (немецкое): печатается на карточке библиотеки.
  law_note text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

comment on table public.briefing_templates is
  'Общие для всех фирм образцы материалов инструктажей (решение владельца 19.09). Без organization_id намеренно — исключение как у vehicle_catalog (084). Append-only: новая редакция = новая строка, старую не трогаем (на неё ссылаются закрытые ведомости).';

-- Порядок выборки библиотеки: тема → вариант → язык → свежая редакция сверху.
create index if not exists briefing_templates_pick_idx
  on public.briefing_templates (category, variant, locale, edition_date desc);

alter table public.briefing_templates enable row level security; -- политик нет намеренно

-- Список редакций для приложения. security definer, потому что политик нет:
-- сама таблица недоступна никому, кроме сервисного ключа.
--
-- Колонки перечислены поимённо, а не `select *`: тип, привязанный к таблице,
-- отдавал бы наружу КАЖДУЮ будущую колонку без единой строки миграции. По той
-- же причине `created_by` наружу не уходит — это id платформенного админа, а
-- не факт о материале (084 так же прячет `first_seen_org`).
--
-- Гард внутри функции — это тот самый второй слой в БД, без которого security
-- definer отдавал бы реестр любому живому токену, включая уволенного с ещё не
-- истёкшим access_token. Право то же, что у библиотеки на экране: модуль
-- `compliance` хотя бы в одной организации (спек § 6).
create or replace function public.briefing_templates_list()
returns table (
  id uuid,
  category text,
  variant text,
  locale text,
  edition_date date,
  version_label text,
  storage_path text,
  file_name text,
  law_note text,
  created_at timestamptz
)
language sql
security definer
set search_path = public, pg_temp
stable
as $$
  select t.id, t.category, t.variant, t.locale, t.edition_date, t.version_label,
         t.storage_path, t.file_name, t.law_note, t.created_at
    from public.briefing_templates t
   where exists (select 1 from public.module_org_ids('compliance'))
   order by t.category, t.variant, t.locale, t.edition_date desc;
$$;

revoke all on function public.briefing_templates_list() from public, anon;
grant execute on function public.briefing_templates_list() to authenticated;

-- Писать в реестр может только сервисный ключ. «RLS включена, политик нет» —
-- защита второго порядка: одна будущая политика, написанная `for all`, открыла
-- бы запись всем сразу. Отзыв права закрывает этот путь навсегда (правило 114).
revoke insert, update, delete on public.briefing_templates from authenticated, anon;

-- ── След в ведомости: откуда взят материал ───────────────────────────────────
-- on delete restrict, а не set null: строка реестра не удаляется никогда, и
-- ограничение — страховка на случай, если кто-то попробует это руками в SQL
-- Editor. Потеряв ссылку, Nachweis перестал бы отвечать на вопрос «по какому
-- образцу инструктировали».
alter table public.staff_briefings
  add column if not exists material_template_id uuid
  references public.briefing_templates (id) on delete restrict;

-- Индекс под FK и под вопрос «какие ведомости взяты из этой редакции» (нужен
-- пометке «есть редакция новее»): без него оба идут seq scan по всей таблице.
create index if not exists staff_briefings_material_template_idx
  on public.staff_briefings (material_template_id)
  where material_template_id is not null;

comment on column public.staff_briefings.material_template_id is
  'Редакция образца KEPwise, из которой скопирован material_path (166). Ставится при создании ведомости; после закрытия неизменяема вместе с material_path (страж 153). null — материал свой или его нет.';

-- Страж 153 заморозил у закрытой ведомости material_path и material_name, но
-- новой колонки он знать не может (править применённую миграцию нельзя).
-- Отдельный страж рядом: у закрытой или аннулированной ведомости ссылка на
-- редакцию образца неизменяема — иначе Nachweis начнёт ссылаться на редакцию,
-- по которой не учили. Имя триггера позже алфавитно, чем у 153, поэтому он
-- срабатывает последним и видит уже проверенный NEW.
create or replace function public.staff_briefings_template_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- Догрузить материал к уже закрытой ведомости 153 РАЗРЕШАЕТ намеренно
  -- (бланк приносят позже) — значит, и ссылку на его редакцию тоже: иначе
  -- Nachweis остался бы без ответа «по какому образцу учили» именно там, ради
  -- чего колонка и заведена. Запрещена ПОДМЕНА уже проставленной ссылки.
  if old.status in ('closed', 'annulled')
     and old.material_template_id is not null
     and new.material_template_id is distinct from old.material_template_id then
    raise exception 'briefing_closed_immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists zz_staff_briefings_template_guard on public.staff_briefings;
create trigger zz_staff_briefings_template_guard
  before update on public.staff_briefings
  for each row execute function public.staff_briefings_template_guard();

commit;
