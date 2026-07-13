-- supabase/migrations/20260713180000_064_tours_first_class.sql
--
-- Туры как полноценная связка: сотрудник ↔ тур, жалоба ↔ тур, FLEX-туры.
-- Идемпотентно (if not exists / on conflict) — безопасно для повторного запуска.
--
-- 1. tours.assigned_employee_id — ответственный за тур. Зеркалит паттерн
--    vehicles.assigned_employee_id; БЕЗ unique-индекса: один сотрудник может
--    держать несколько туров (решение от 2026-07-13), на туре — один человек.
-- 2. employees.is_flex — FLEX-водитель («универсальный»): перемещается по
--    разным турам со своей машиной. Свойство ВОДИТЕЛЯ, не тура/машины
--    (уточнение от 2026-07-13); туры остаются чистыми маршрутами.
-- 3. complaints.tour_id — привязка рекламации к туру (Vision извлекает
--    Tour-Nr с бумаги, форма предзаполняет).
-- 4. Бэкфилл: Fleet UI до сих пор писал только легаси-текст
--    vehicles.gls_tour_number — заводим недостающие туры и проставляем
--    vehicles.tour_id. Сам текстовый столбец остаётся (dual-write), его
--    снос — отдельной миграцией после полного перевода чтения (ROADMAP).
--
-- RLS: новые колонки покрыты существующими политиками строк tours (011,
-- scheduling/fleet/admin) и complaints (017, claims) — новых политик не нужно.

alter table public.tours
  add column if not exists assigned_employee_id uuid references public.employees (id) on delete set null;

create index if not exists tours_assigned_employee_idx
  on public.tours (assigned_employee_id);

alter table public.employees
  add column if not exists is_flex boolean not null default false;

alter table public.complaints
  add column if not exists tour_id uuid references public.tours (id) on delete set null;

create index if not exists complaints_tour_id_idx
  on public.complaints (tour_id);

-- Бэкфилл из легаси-текста: недостающие туры…
insert into public.tours (organization_id, tour_number)
select distinct v.organization_id, trim(v.gls_tour_number)
from public.vehicles v
where v.gls_tour_number is not null
  and trim(v.gls_tour_number) <> ''
on conflict (organization_id, tour_number) do nothing;

-- …и связка vehicles.tour_id там, где её ещё нет.
update public.vehicles v
set tour_id = t.id
from public.tours t
where v.tour_id is null
  and v.gls_tour_number is not null
  and trim(v.gls_tour_number) <> ''
  and t.organization_id = v.organization_id
  and t.tour_number = trim(v.gls_tour_number);
