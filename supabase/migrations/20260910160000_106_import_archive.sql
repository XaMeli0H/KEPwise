-- 106. Архив импорта и снимки строк для отката.
--
-- Замысел: docs/superpowers/specs/2026-09-10-import-archive-design.md
--
-- Две разные способности, и их важно не путать:
--   • архив файла — сохранить присланное клиентом, отдать обратно, посмотреть,
--     что он там написал. Хранится 90 дней;
--   • откат — вернуть данные как было. Файла для этого НЕ хватает: он говорит,
--     что мы записали, но не говорит, что было ДО. Поэтому снимки строк.
--
-- Откат доступен 30 дней: он работает, пока данные не «обжились». Без срока
-- кто-нибудь однажды откатит импорт поверх месяцев работы, и это будет хуже
-- любой ошибки в самом импорте.

begin;

/*
 * Загрузка файла. Права разбиты по направлениям, а не «кто угодно из
 * организации»: файл сотрудников содержит адреса и кадровые номера, и видеть
 * сам факт его загрузки должен тот, кто ведёт кадры.
 */
create table if not exists public.import_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  uploaded_by uuid references auth.users (id) on delete set null,
  -- Направление совпадает с листом шаблона. `mixed` — файл сразу с несколькими
  -- листами: так бывает почти всегда, шаблон отдают одной книгой.
  sheet text not null check (sheet in ('employees', 'vehicles', 'cards', 'mixed')),
  file_name text not null,
  file_path text not null,
  file_size integer,
  created_count integer not null default 0,
  updated_count integer not null default 0,
  skipped_count integer not null default 0,
  error_count integer not null default 0,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  -- 90 дней: срок объявляется в политике конфиденциальности. Дальше файл
  -- удаляется ночным кроном, а строка о загрузке остаётся — история не исчезает.
  expires_at timestamptz not null default now() + interval '90 days',
  file_deleted_at timestamptz,
  rolled_back_at timestamptz,
  rolled_back_by uuid references auth.users (id) on delete set null
);

create index if not exists import_runs_org_idx
  on public.import_runs (organization_id, created_at desc);

/*
 * Снимок затронутой строки ДО записи. `before is null` означает, что записи не
 * было — её создал импорт; при откате такая уходит в архив, а не удаляется:
 * в проекте архив вместо удаления, и за созданной строкой уже могли появиться
 * чужие отметки.
 *
 * Строго на добавление: снимок — это улика, править её нельзя.
 */
create table if not exists public.import_row_snapshots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  run_id uuid not null references public.import_runs (id) on delete cascade,
  table_name text not null,
  record_id uuid not null,
  before jsonb,
  seq integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists import_row_snapshots_run_idx
  on public.import_row_snapshots (run_id, seq);

alter table public.import_runs enable row level security;
alter table public.import_row_snapshots enable row level security;

-- Кто ведёт направление, тот и видит его загрузки. Совпадает с гейтом самого
-- импорта (canEditModule в src/lib/actions/import.ts).
create or replace function public.can_use_import_sheet(p_org uuid, p_sheet text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case p_sheet
    when 'employees' then public.current_user_can_edit_module(p_org, 'hr')
    when 'vehicles' then public.current_user_can_edit_module(p_org, 'fleet')
    when 'cards' then public.current_user_can_edit_module(p_org, 'fuel')
    -- Смешанный файл может содержать кадровые данные — значит и право нужно
    -- кадровое. Правило «самый строгий из возможных» здесь безопаснее, чем
    -- разбирать содержимое файла в политике.
    when 'mixed' then public.current_user_can_edit_module(p_org, 'hr')
    else false
  end;
$$;

do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'import_runs' and policyname = 'import_runs read') then
    create policy "import_runs read" on public.import_runs
      for select to authenticated
      using (public.current_user_is_active_member(organization_id)
        and public.can_use_import_sheet(organization_id, sheet));
  end if;

  if not exists (select 1 from pg_policies where tablename = 'import_runs' and policyname = 'import_runs insert') then
    create policy "import_runs insert" on public.import_runs
      for insert to authenticated
      with check (public.current_user_is_active_member(organization_id)
        and public.can_use_import_sheet(organization_id, sheet));
  end if;

  -- Update нужен ровно для двух вещей: дописать итог после разбора и отметить
  -- откат. Поэтому политика есть, но таблица снимков остаётся неизменяемой.
  if not exists (select 1 from pg_policies where tablename = 'import_runs' and policyname = 'import_runs update') then
    create policy "import_runs update" on public.import_runs
      for update to authenticated
      using (public.current_user_is_active_member(organization_id)
        and public.can_use_import_sheet(organization_id, sheet))
      with check (public.current_user_is_active_member(organization_id)
        and public.can_use_import_sheet(organization_id, sheet));
  end if;

  if not exists (select 1 from pg_policies where tablename = 'import_row_snapshots' and policyname = 'import_row_snapshots read') then
    create policy "import_row_snapshots read" on public.import_row_snapshots
      for select to authenticated
      using (exists (
        select 1 from public.import_runs r
        where r.id = run_id
          and public.current_user_is_active_member(r.organization_id)
          and public.can_use_import_sheet(r.organization_id, r.sheet)
      ));
  end if;

  if not exists (select 1 from pg_policies where tablename = 'import_row_snapshots' and policyname = 'import_row_snapshots insert') then
    create policy "import_row_snapshots insert" on public.import_row_snapshots
      for insert to authenticated
      with check (exists (
        select 1 from public.import_runs r
        where r.id = run_id
          and public.current_user_is_active_member(r.organization_id)
          and public.can_use_import_sheet(r.organization_id, r.sheet)
      ));
  end if;
end $$;

-- Второй слой к append-only у снимков: политик на update/delete нет, но и права
-- отзываем — по образцу insurance_premiums и vehicle_odometer_entries.
revoke update, delete on public.import_row_snapshots from authenticated;
-- У загрузок отзываем только удаление: строка о загрузке не исчезает никогда,
-- даже когда файл удалён по сроку.
revoke delete on public.import_runs from authenticated;

/*
 * Бакет исходников. Путь: <org_id>/<sheet>/<run_id>/<имя файла> — направление в
 * пути не для красоты: по нему политика проверяет право на этот лист, не
 * заглядывая в таблицу.
 */
insert into storage.buckets (id, name, public)
values ('imports', 'imports', false)
on conflict (id) do nothing;

do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'objects' and policyname = 'org members read imports') then
    create policy "org members read imports"
      on storage.objects for select to authenticated
      using (
        bucket_id = 'imports'
        and public.can_use_import_sheet(
          public.try_cast_uuid((storage.foldername(name))[1]),
          (storage.foldername(name))[2]
        )
      );
  end if;

  if not exists (select 1 from pg_policies where tablename = 'objects' and policyname = 'org members upload imports') then
    create policy "org members upload imports"
      on storage.objects for insert to authenticated
      with check (
        bucket_id = 'imports'
        and public.can_use_import_sheet(
          public.try_cast_uuid((storage.foldername(name))[1]),
          (storage.foldername(name))[2]
        )
      );
  end if;

  -- Удаление — только по сроку хранения, ночным кроном под служебным ключом.
  -- Человеку удалять исходник нельзя: он улика при разборе спора.
end $$;

comment on table public.import_runs is
  'Загрузки импорта: исходник хранится 90 дней, откат доступен 30. Строка остаётся навсегда, даже когда файл удалён по сроку.';
comment on table public.import_row_snapshots is
  'Состояние строк ДО импорта. before is null — запись создал импорт, при откате она уходит в архив, а не удаляется.';

commit;
