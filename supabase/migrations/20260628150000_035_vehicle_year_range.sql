-- Год выпуска: расширяем диапазон (были 1990–2100) — встречаются и старые авто (напр. 1982).
alter table public.vehicles drop constraint if exists vehicles_year_check;
alter table public.vehicles
  add constraint vehicles_year_check check (year is null or year between 1900 and 2100);
