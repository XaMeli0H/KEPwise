-- 103. Водительское удостоверение, число детей; BIC убран.
--
-- По отзыву кадровой службы клиента (10.09.2026):
--   • нужны категории прав и страна выдачи — по ним решают, кого можно посадить
--     за конкретный фургон, а сейчас в системе этого нет вовсе: удостоверение
--     хранится только как файл в employee_documents (тип drivers_license);
--   • нужно число детей — от него зависят Kinderfreibeträge и надбавка к
--     Pflegeversicherung у бездетных;
--   • BIC не нужен никому: для SEPA внутри ЕС банк определяется по IBAN.
--
-- Разделение по чувствительности сделано сознательно:
--   licence_* — рабочие данные, их видит тот, кто ставит людей на туры;
--   children_count — кадровые: в самой таблице RLS общая (как у Steuer-ID и
--   IBAN — решение 081), поэтому сужает доступ приложение, а не база. Колонка
--   не попадает в выгрузку без права кадров (withPersonalIds в export-rows.ts).
--
-- Одной транзакцией: в SQL Editor каждый оператор коммитится сам, и падение на
-- последнем шаге оставило бы колонки добавленными, а bic — на месте. Проверка
-- «новые колонки есть» тогда сказала бы «применено», а это неправда.

begin;

alter table public.employees
  -- Категории по директиве 2006/126/EG. Массив, а не строка: по нему отвечают
  -- на вопрос «кто может водить C1», а разбирать текст в запросе — путь к
  -- пропущенному водителю.
  add column if not exists licence_categories text[] not null default '{}',
  -- Код ISO 3166-1 alpha-2. Белого списка стран нет намеренно: водитель может
  -- приехать откуда угодно, и перечень «знакомых» стран однажды не даст завести
  -- человека (см. isValidLicenceCountry).
  add column if not exists licence_country text,
  -- null — «не указано». Ноль детей и неизвестность — разные вещи, и путать их
  -- в кадрах нельзя.
  add column if not exists children_count integer;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.employees'::regclass and conname = 'employees_licence_categories_known'
  ) then
    alter table public.employees
      add constraint employees_licence_categories_known
      check (
        licence_categories <@ array[
          'AM','A1','A2','A',
          'B','BE',
          'C1','C1E','C','CE',
          'D1','D1E','D','DE',
          'L','T'
        ]::text[]
      );
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.employees'::regclass and conname = 'employees_licence_country_iso2'
  ) then
    alter table public.employees
      add constraint employees_licence_country_iso2
      check (licence_country is null or licence_country ~ '^[A-Z]{2}$');
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.employees'::regclass and conname = 'employees_children_count_sane'
  ) then
    alter table public.employees
      add constraint employees_children_count_sane
      check (children_count is null or (children_count >= 0 and children_count <= 20));
  end if;
end $$;

comment on column public.employees.licence_categories is
  'Категории водительского удостоверения (2006/126/EG). Рабочие данные: доступны тем, кто ставит людей на туры.';
comment on column public.employees.licence_country is
  'Страна выдачи удостоверения, ISO 3166-1 alpha-2.';
comment on column public.employees.children_count is
  'Число детей (Kinderfreibeträge, надбавка Pflegeversicherung). Кадровые данные: тот же гейт, что Steuer-ID и IBAN. null — не указано.';

-- BIC: значения отбрасываются вместе с колонкой. Это осознанно — для SEPA внутри
-- ЕС он выводится из IBAN, отдельного смысла в нём нет, и восстанавливать нечего.
alter table public.employees drop column if exists bic;

commit;
