-- 147: оснащение машины — тот же список, что проверяет Abfahrtkontrolle
-- (решение владельца 14.09.2026: «в авто оснащение, не в осмотр — это разное»).
--
-- В карточке машины было три галочки (огнетушитель, сетка, Blaue Mappe), а
-- обход проверяет восемь позиций. Оснащение — что машине положено; обход —
-- что в ней нашли в конкретный день. Недостающие пять добавляем булевыми
-- колонками по образцу 003, а не в jsonb equipment_custom: колонки видит
-- шаблон импорта и выгрузка, jsonb не видит никто. Витрины ai.vehicles
-- оснащение не отдают (там нет и старых has_*) — это отдельное решение.
-- Blaue Mappe и есть папка водителя из обхода — не дублируем.
--
-- Транзакция и lock_timeout (прогон /qa 14.09): см. 146.
begin;
set local lock_timeout = '5s';

alter table public.vehicles
  add column if not exists has_warning_triangle boolean not null default false,
  add column if not exists has_first_aid_kit boolean not null default false,
  add column if not exists has_hand_truck boolean not null default false,
  add column if not exists has_safety_shoes boolean not null default false,
  add column if not exists has_safety_vest boolean not null default false;

commit;
