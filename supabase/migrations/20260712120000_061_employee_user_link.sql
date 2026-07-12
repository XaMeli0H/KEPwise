-- 061: связь кадровой записи с аккаунтом (auth.users). Один аккаунт — максимум
-- одна кадровая запись в организации. Удаление auth-пользователя рвёт связь.

begin;

alter table public.employees
  add column if not exists user_id uuid references auth.users (id) on delete set null;

create unique index if not exists employees_org_user_unique
  on public.employees (organization_id, user_id)
  where user_id is not null;

commit;
