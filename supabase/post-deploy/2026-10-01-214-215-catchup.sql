-- Догон после выпуска 214 (отпуск по годам) и 215 (анкета, адрес тремя полями).
-- Решение 18 (.superpowers/sdd/2026-10-01-personalfragebogen-resturlaub/progress.md).
--
-- ЗАЧЕМ. Миграции применяются в облаке руками ДО пуша кода, и между «применил»
-- и «Vercel выкатил новый код» на проде работает СТАРЫЙ код. Он пишет только
-- старые колонки:
--   • employees.address одной строкой — а 215 разобрала адреса в три поля
--     один раз, в момент применения; человек, заведённый или поправленный в
--     окне, останется с пустыми address_street / address_postal_code /
--     address_city, и анкета покажет «нет адреса» при заполненном адресе;
--   • employees.vacation_days_adjustment / vacation_adjustment_year — а 214
--     скопировала поправки в employee_vacation_years тоже один раз; новая
--     поправка из окна в отпуск по годам не попадёт.
--
-- КОГДА. Один раз в SQL Editor сразу после того, как деплой с кодом 214/215
-- стал Ready (старый код больше не пишет). Повторный запуск ничего не меняет:
-- оба шага трогают только то, что ещё не перенесено.
--
-- Это НЕ миграция: в supabase/migrations её нет намеренно — локальный
-- db:reset и так получает всё из 214/215, а в облаке нужен ровно один догон.

begin;

-- (a) Адрес: старая строка есть, новых полей нет — разбираем той же функцией,
-- что и 215 (строгое правило; не разобралось — всё в улицу).
update public.employees e
   set (address_street, address_postal_code, address_city) =
       (select s.street, s.postal_code, s.city from public.split_address_line(e.address) s)
 where e.address <> ''
   and e.address_street = ''
   and e.address_postal_code = ''
   and e.address_city = '';

-- (b) Поправка отпуска: строки за этот год ещё нет — копируем, как 214.
-- Есть — не трогаем (do nothing): новый код мог уже вписать туда якорь.
insert into public.employee_vacation_years (organization_id, employee_id, year, adjustment)
select organization_id, id, vacation_adjustment_year, vacation_days_adjustment
  from public.employees
 where vacation_days_adjustment <> 0
   and vacation_adjustment_year is not null
on conflict (employee_id, year) do nothing;

commit;

-- ═══ Проверка ═══════════════════════════════════════════════════════════════
-- Ожидается одна строка, все нули:
--   address_not_split | address_differs | adjustments_missing | adjustments_differ | adjustments_without_year
--   ------------------+-----------------+---------------------+--------------------+-------------------------
--                   0 |               0 |                   0 |                  0 |                        0
--
-- address_differs > 0 — старая строка `address` разбирается иначе, чем лежит в
-- трёх полях. Догон (a) такие не трогает: поля уже не пустые. Две причины:
--   • старый код в окне поправил `address` у человека, которого 215 уже разобрала,
--     — в трёх полях устаревший адрес;
--   • новый код уже поправил три поля (он `address` не пишет, старая строка
--     осталась прежней) — тогда верны три поля, и делать ничего не надо.
-- Поэтому запускать сразу после деплоя, пока правок новым кодом мало, и смотреть
-- списком (запрос ниже): в карточке поправить те, где три поля устарели.
-- adjustments_differ > 0 — строка года уже была, а старый код в окне сменил
-- поправку; догон её намеренно не перезаписал. Показать владельцу списком
-- (запрос ниже), решение — вручную в карточке («Urlaub übrig heute»).
-- adjustments_without_year > 0 — поправка без года: ни 214, ни догон её не
-- переносят (некуда), она пропадёт из остатка. Список — запрос ниже, решение —
-- вручную в карточке («Urlaub übrig heute»).
select
  (select count(*) from public.employees e
    where e.address <> ''
      and e.address_street = '' and e.address_postal_code = '' and e.address_city = '')
    as address_not_split,
  (select count(*) from public.employees e
     cross join lateral public.split_address_line(e.address) s
    where e.address <> ''
      and (s.street, s.postal_code, s.city)
          is distinct from (e.address_street, e.address_postal_code, e.address_city))
    as address_differs,
  (select count(*) from public.employees e
    where e.vacation_days_adjustment <> 0 and e.vacation_adjustment_year is not null
      and not exists (select 1 from public.employee_vacation_years y
                       where y.employee_id = e.id and y.year = e.vacation_adjustment_year))
    as adjustments_missing,
  (select count(*) from public.employees e
     join public.employee_vacation_years y
       on y.employee_id = e.id and y.year = e.vacation_adjustment_year
    where e.vacation_days_adjustment <> 0
      and y.adjustment is distinct from e.vacation_days_adjustment)
    as adjustments_differ,
  (select count(*) from public.employees e
    where e.vacation_days_adjustment <> 0 and e.vacation_adjustment_year is null)
    as adjustments_without_year;

-- Список адресов (если address_differs > 0):
-- select e.organization_id, e.full_name, e.address as old_line,
--        e.address_street, e.address_postal_code, e.address_city,
--        s.street as split_street, s.postal_code as split_postal_code, s.city as split_city
--   from public.employees e
--   cross join lateral public.split_address_line(e.address) s
--  where e.address <> ''
--    and (s.street, s.postal_code, s.city)
--        is distinct from (e.address_street, e.address_postal_code, e.address_city);

-- Список расхождений поправок (если adjustments_differ > 0):
-- select e.organization_id, e.full_name, e.vacation_adjustment_year,
--        e.vacation_days_adjustment as old_column, y.adjustment as in_years_table
--   from public.employees e
--   join public.employee_vacation_years y
--     on y.employee_id = e.id and y.year = e.vacation_adjustment_year
--  where e.vacation_days_adjustment <> 0
--    and y.adjustment is distinct from e.vacation_days_adjustment;

-- Поправки без года (если adjustments_without_year > 0):
-- select e.organization_id, e.full_name, e.vacation_days_adjustment
--   from public.employees e
--  where e.vacation_days_adjustment <> 0 and e.vacation_adjustment_year is null;
