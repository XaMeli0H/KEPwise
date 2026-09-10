-- 107. Настраиваемый онбординг и периоды занятости (стажировка → контракт).
--
-- Замысел: docs/superpowers/specs/2026-09-10-onboarding-and-internship-design.md
--
-- ── Два решения, на которых всё держится ───────────────────────────────────
--
-- 1. КЛЮЧИ НАБОРА ПО УМОЛЧАНИЮ НЕ МЕНЯЮТСЯ. У заведённых сотрудников онбординг
--    лежит плоскими галочками в employees.onboarding с ключами contract, id,
--    clothing, scanner, training, vehicle, card, tour. Набор по умолчанию
--    заводится ПОД ТЕМИ ЖЕ ключами, поэтому переносить данные не нужно вовсе:
--    отметки сохранятся сами. Переименуешь ключ — потеряешь отметки у всех.
--
-- 2. НАШ НАБОР ХРАНИТСЯ ОТДЕЛЬНО ОТ СПИСКА КОМПАНИИ. Компания вправе удалить
--    любой пункт, но «вернуть исходный шаблон» должно быть чем — поэтому
--    эталон живёт в функции ниже, а не только в строках таблицы.

begin;

/*
 * Пункты онбординга. Два независимых свойства — в них весь смысл задачи:
 *   roles     — для каких должностей пункт вообще заводится (пусто = для всех);
 *   responsible_member_id — кто отмечает выполнение и видит пункт.
 *
 * Бухгалтеру не нужны сканер и тур; кладовщик, открыв карточку, видит только
 * свои строки. Оба деления получаются из одной таблицы, а не из двух разных.
 */
create table if not exists public.onboarding_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Ключ совпадает с ключом в employees.onboarding. Для наших восьми — те же
  -- значения, что были до этой миграции.
  key text not null,
  -- Пусто у наших пунктов: название берётся из словаря по ключу. У своих —
  -- текст компании, переводить его нам нечем.
  title text not null default '',
  sort_order integer not null default 0,
  roles text[] not null default '{}',
  responsible_member_id uuid references public.organization_members (id) on delete set null,
  -- Срок в днях от приёма. У набора по умолчанию пусто: навязывать наш темп
  -- («договор в первые 3 дня») чужой компании неправильно, но возможность есть.
  due_days integer check (due_days is null or due_days > 0),
  is_active boolean not null default true,
  -- Наш пункт или заведённый компанией. Влияет только на то, что показывать
  -- при «вернуть исходный набор».
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, key)
);

create index if not exists onboarding_items_org_idx
  on public.onboarding_items (organization_id, sort_order);

drop trigger if exists onboarding_items_set_updated_at on public.onboarding_items;
create trigger onboarding_items_set_updated_at
  before update on public.onboarding_items
  for each row execute function public.set_updated_at();

/*
 * Эталонный набор. Живёт функцией, а не только строками: компания вправе
 * удалить пункт, а кнопка «вернуть исходный» должна знать, что возвращать.
 * Повторный вызов ничего не ломает — уже существующие ключи пропускаются.
 */
create or replace function public.seed_default_onboarding_items(p_org uuid)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.onboarding_items (organization_id, key, sort_order, is_default)
  select p_org, k.key, k.ord, true
  from (values
    ('contract', 1), ('id', 2), ('clothing', 3), ('scanner', 4),
    ('training', 5), ('vehicle', 6), ('card', 7), ('tour', 8)
  ) as k(key, ord)
  on conflict (organization_id, key) do nothing;
$$;

-- Существующим организациям набор нужен сразу: без него карточка сотрудника
-- покажет пустой чек-лист там, где вчера было восемь галочек.
do $$
declare
  o record;
begin
  for o in select id from public.organizations loop
    perform public.seed_default_onboarding_items(o.id);
  end loop;
end $$;

/*
 * И новым — тоже. Триггером, а не вызовом из приложения: организации заводятся
 * тремя путями (регистрация, сид, платформенный кабинет), и в каждом легко
 * забыть строчку. Компания без пунктов онбординга — это пустой чек-лист в
 * карточке первого же сотрудника.
 */
create or replace function public.onboarding_items_for_new_org()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.seed_default_onboarding_items(new.id);
  return new;
end;
$$;

drop trigger if exists organizations_seed_onboarding_items on public.organizations;
create trigger organizations_seed_onboarding_items
  after insert on public.organizations
  for each row execute function public.onboarding_items_for_new_org();

/*
 * Периоды занятости. Метка отвечает, кто человек СЕЙЧАС; просят историю —
 * значит нужны периоды.
 *
 * Отсюда получается само: «стажёр» = есть открытый период вида internship;
 * переход на контракт = закрыли один, открыли другой; повторная стажировка
 * ложится без исключений.
 *
 * document_id — договор, приложенный к периоду. Смысл задачи по словам
 * пользователя: собрать всё о человеке в одном месте, включая договоры.
 */
create table if not exists public.employment_periods (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete cascade,
  kind text not null check (kind in ('internship', 'contract')),
  starts_on date not null,
  -- null — период идёт сейчас.
  ends_on date,
  document_id uuid references public.employee_documents (id) on delete set null,
  note text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint employment_periods_dates check (ends_on is null or ends_on >= starts_on)
);

create index if not exists employment_periods_employee_idx
  on public.employment_periods (employee_id, starts_on);

drop trigger if exists employment_periods_set_updated_at on public.employment_periods;
create trigger employment_periods_set_updated_at
  before update on public.employment_periods
  for each row execute function public.set_updated_at();

alter table public.onboarding_items enable row level security;
alter table public.employment_periods enable row level security;

do $$
begin
  -- Настройка пунктов — дело админа организации: это правила приёма, а не
  -- работа с конкретным человеком.
  if not exists (select 1 from pg_policies where tablename = 'onboarding_items' and policyname = 'onboarding_items read') then
    create policy "onboarding_items read" on public.onboarding_items
      for select to authenticated
      using (public.current_user_is_active_member(organization_id));
  end if;

  if not exists (select 1 from pg_policies where tablename = 'onboarding_items' and policyname = 'onboarding_items write') then
    create policy "onboarding_items write" on public.onboarding_items
      for all to authenticated
      using (public.current_user_is_org_admin(organization_id))
      with check (public.current_user_is_org_admin(organization_id));
  end if;

  -- Периоды — кадровая история, читается по тем же правам, что карточка.
  if not exists (select 1 from pg_policies where tablename = 'employment_periods' and policyname = 'employment_periods read') then
    create policy "employment_periods read" on public.employment_periods
      for select to authenticated
      using (public.current_user_is_active_member(organization_id)
        and (public.current_user_has_module(organization_id, 'hr')
          or public.current_user_has_module(organization_id, 'scheduling')));
  end if;

  if not exists (select 1 from pg_policies where tablename = 'employment_periods' and policyname = 'employment_periods write') then
    create policy "employment_periods write" on public.employment_periods
      for all to authenticated
      using (public.current_user_can_edit_module(organization_id, 'hr'))
      with check (public.current_user_can_edit_module(organization_id, 'hr'));
  end if;
end $$;

-- Историю занятости не удаляют: закрытие периода — это проставленная дата
-- окончания, а не исчезнувшая строка. Ошибку ввода правит update.
revoke delete on public.employment_periods from authenticated;

comment on table public.onboarding_items is
  'Пункты приёма на работу. roles — для каких должностей заводится (пусто = все), responsible_member_id — кто отмечает. Ключи набора по умолчанию совпадают с ключами в employees.onboarding: переименование потеряет отметки.';
comment on table public.employment_periods is
  'История занятости: стажировка и контракт с датами и приложенным договором. Отпуск считается от начала первого периода вида contract, стажировка в стаж не идёт.';
comment on function public.seed_default_onboarding_items(uuid) is
  'Эталонный набор из восьми пунктов. Отдельно от строк компании, чтобы кнопка «вернуть исходный» знала, что возвращать.';

commit;
