-- supabase/migrations/20261010220000_244_profile_appearance.sql
-- 244 — Оформление: один стиль Liquid Glass, режим «Авто / Светлая / Тёмная» и
-- тёмный вариант «Тёмно-синий / Чёрный» (спек 2026-10-10-liquid-glass-ios-design,
-- решения Р1–Р3).
--
-- Решение. Классический стиль удаляется. Колонки остаются, меняется смысл:
--   theme    — режим: 'system' (как в телефоне/компьютере) | 'light' | 'dark';
--   ui_style — тёмный вариант: 'liquid' (тёмно-синий) | 'liquid_black' (чёрный).
-- С этого релиза профиль — источник правды (раньше рисовали только куки, профиль
-- не читался), кука `kw-look` — кэш первой отрисовки.
--
-- Нормализация старых значений = то, что человек видел на устройстве без кук
-- (то же правило в коде — lookFromProfile, src/lib/appearance/look.ts):
--   liquid_black (явный выбор или умолчание после 021) → тёмная + чёрный: это
--     стекло было принудительно тёмным, тема в профиле на вид не влияла;
--   classic + dark (бывшее умолчание до 021 — люди видели чёрное) → тёмная + чёрный;
--   classic + light (явный выбор светлой) → светлая + тёмно-синий;
--   liquid → своя тема + тёмно-синий (без изменений).
-- Новый профиль после миграции — 'system' + 'liquid': Авто + тёмно-синий.
--
-- Ограничения — с НОВЫМИ именами: старые (014, 020) остаются в облаке до
-- применения, и сверка `qa:cloud` по имени отличит «применено» от «старое есть».
begin;

-- Нормализация — ТОЛЬКО при первом применении: пока стоит старое ограничение
-- стиля (020). Повторный запуск через неделю иначе перетёр бы законный новый
-- выбор «Авто/Светлая + Чёрный» в «Тёмная». Старые значения проходят старые
-- ограничения, поэтому данные правим до их снятия.
update public.profiles set theme = 'dark'
 where ui_style = 'liquid_black' and theme <> 'dark'
   and exists (select 1 from pg_constraint where conname = 'profiles_ui_style_check' and conrelid = 'public.profiles'::regclass);
update public.profiles set ui_style = 'liquid_black', theme = 'dark'
 where ui_style = 'classic' and theme = 'dark';
update public.profiles set ui_style = 'liquid'
 where ui_style = 'classic';

alter table public.profiles drop constraint if exists profiles_theme_check;
alter table public.profiles drop constraint if exists profiles_ui_style_check;

-- Повторный запуск в SQL Editor не падает на «already exists».
alter table public.profiles drop constraint if exists profiles_appearance_mode_check;
alter table public.profiles drop constraint if exists profiles_dark_variant_check;
alter table public.profiles
  add constraint profiles_appearance_mode_check check (theme in ('system', 'light', 'dark'));
alter table public.profiles
  add constraint profiles_dark_variant_check check (ui_style in ('liquid', 'liquid_black'));

alter table public.profiles alter column theme set default 'system';
alter table public.profiles alter column ui_style set default 'liquid';

comment on column public.profiles.theme is
  'Оформление (244): system — как в ОС, light, dark. Источник правды; кука kw-look — кэш отрисовки.';
comment on column public.profiles.ui_style is
  'Тёмный вариант Liquid Glass (244): liquid — тёмно-синий, liquid_black — чёрный.';

commit;
