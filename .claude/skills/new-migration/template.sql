-- supabase/migrations/<YYYYMMDDHHMMSS>_<NNN>_<name>.sql
-- <NNN>. <Одна строка: что это и для какого модуля>.
--
-- Зачем: <симптом или задача, которая привела сюда>.
-- Решение: <что выбрано и почему; что отвергнуто>.
-- Модуль доступа: '<module_key>'. RLS-паттерн как 079/083.

begin;

create table public.<table> (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- поля …
  note text not null default '',
  archived_at timestamptz,                      -- архив вместо удаления
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- История (append-only): отдельная таблица, без update/delete-политик.
-- create table public.<table>_events ( … recorded_by uuid not null references auth.users (id) on delete restrict, created_at … );

create index <table>_org_idx on public.<table> (organization_id, archived_at);

create trigger <table>_set_updated_at
before update on public.<table>
for each row execute function public.set_updated_at();

alter table public.<table> enable row level security;

create policy "<module> can read <table>"
  on public.<table> for select to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_has_module(organization_id, '<module_key>'))
  );

create policy "<module> can insert <table>"
  on public.<table> for insert to authenticated
  with check (public.current_user_can_edit_module(organization_id, '<module_key>'));

create policy "<module> can update <table>"
  on public.<table> for update to authenticated
  using (public.current_user_can_edit_module(organization_id, '<module_key>'))
  with check (public.current_user_can_edit_module(organization_id, '<module_key>'));

-- delete-политики нет намеренно: архив через archived_at.

commit;
