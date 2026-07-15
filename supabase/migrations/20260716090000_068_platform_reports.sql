-- supabase/migrations/20260716090000_068_platform_reports.sql
--
-- Еженедельный AI-отчёт владельца платформы по всем организациям.
-- Платформенный уровень: БЕЗ organization_id. Чтение — только платформенная
-- роль (is_platform_admin); запись — только admin client (insert-политики нет).
-- unique(period_start): повторная генерация за период заменяет отчёт (upsert).

create table public.platform_reports (
  id uuid primary key default gen_random_uuid(),
  period_start date not null unique,
  period_end date not null,
  content_md text not null,
  model text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  created_at timestamptz not null default now()
);

create index platform_reports_period_idx on public.platform_reports (period_start desc);

alter table public.platform_reports enable row level security;

create policy "platform reports read"
  on public.platform_reports for select
  to authenticated
  using (public.is_platform_admin());
