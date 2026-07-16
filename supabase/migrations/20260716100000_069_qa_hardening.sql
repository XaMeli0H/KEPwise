-- 069: харденинг по итогам QA (2026-07-16).

-- BUG-006 — postal_zones: RLS-политики записи стояли `with check (true)`, то есть
-- ЛЮБОЙ аутентифицированный пользователь любого тенанта мог вставлять/перезаписывать
-- строки общего кэша геозон (cache poisoning, кросс-тенант). Таблица не используется
-- напрямую из приложения. Убираем политики записи — чтение общего кэша оставляем,
-- запись (если понадобится фоновому процессу) идёт через service-role в обход RLS.
drop policy if exists "authenticated can upsert postal zones cache" on public.postal_zones;
drop policy if exists "authenticated can update postal zones cache" on public.postal_zones;

-- BUG-007 — leaves/sick_leaves: не было CHECK на порядок дат, БД принимала отпуск с
-- концом раньше начала. Приложение теперь валидирует (scheduling.addLeave /
-- personnel.addSickLeave), добавляем и БД-бэкстоп. sick_leaves.ends_on опционален.
--
-- Сначала чиним исторические строки с перепутанным порядком дат: перестановка
-- сохраняет обе даты и сам диапазон (границы [позже..раньше] → [раньше..позже]),
-- иначе CHECK не наложится на существующие данные.
update public.leaves
  set starts_on = ends_on, ends_on = starts_on
  where ends_on < starts_on;
update public.sick_leaves
  set starts_on = ends_on, ends_on = starts_on
  where ends_on is not null and ends_on < starts_on;

alter table public.leaves
  add constraint leaves_dates_order check (ends_on >= starts_on);
alter table public.sick_leaves
  add constraint sick_leaves_dates_order check (ends_on is null or ends_on >= starts_on);
