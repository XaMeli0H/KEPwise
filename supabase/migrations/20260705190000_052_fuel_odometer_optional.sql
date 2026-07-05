-- supabase/migrations/20260705190000_052_fuel_odometer_optional.sql
-- Импорт заправок из файлов клиента: одометра в счетах обычно нет.
-- Литраж без км всё равно ценен (расход €, аномалии по л/100км просто
-- не считаются за такие месяцы — математика уже возвращает null).
alter table public.fuel_entries alter column odometer drop not null;
