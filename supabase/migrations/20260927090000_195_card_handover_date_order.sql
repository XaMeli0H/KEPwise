-- 195. Журнал передач топливной карты: дата новой записи не раньше последней — для ВСЕХ путей.
--
-- Проверка стыков после ночных волн 27.09. Правило «передача не раньше последней записи
-- журнала этой карты» (189) стояло только в мастере передачи (`recordHandover`,
-- `replaceFuelCardInner` в cards.ts) и в функции `replace_fuel_card`. Остальные пути пишут
-- строку сами датой «сегодня»: увольнение (release-server.ts, сервисный ключ, в том числе
-- ночная задача), смена держателя и статуса файлом импорта, откат импорта, переезд
-- сотрудника (depots.ts, сервисный ключ), смена статуса карты. Мастер же разрешает дату на
-- день вперёд (пояс телефона водителя) — и системный возврат «сегодня» после выдачи
-- «завтра» вставал в ленту ПЕРЕД выдачей. Журнал append-only и читается по `occurred_on`:
-- резолвер заправок (`holderAt`) навсегда считал держателем того, у кого карты уже нет.
--
-- Решение — два слоя, как везде:
--   1. Приложение: системные пути берут дату max(сегодня, последняя запись) — общий
--      помощник `systemHandoverDate` в src/lib/cards/journal-date.ts. Возврат при
--      увольнении, переезде, смене статуса проходит всегда, порядок ленты цел.
--   2. База: BEFORE INSERT триггер отвергает строку с `occurred_on` раньше последней записи
--      этой карты этой организации — кодом P0001 и текстом `handover_before_last` (тот же, что
--      у `replace_fuel_card` из 189; приложение переводит его в `errHandoverBeforeLast`).
--      Так любой будущий путь записи — в том числе прямой PostgREST — упирается в то же правило.
--      Тот же день разрешён: внутри дня порядок держит время записи (решения 14, 17).
--
-- Функция триггера — security definer: читает только даты журнала той же карты той же
-- организации, что вставляется, и нужна одинаковой для пользователя (RLS чтения по модулю
-- «Топливо») и сервисного ключа. Индекс `fuel_card_handovers_org_card_idx`
-- (organization_id, card_id, occurred_on desc) из 080 делает проверку одним поиском.
--
-- Параллельные вставки по одной карте не сериализуются здесь намеренно: мастер и
-- `replace_fuel_card` держат свои блокировки, а системные пути пишут датой не раньше
-- последней записи — гонка двух системных записей даёт равные даты, что разрешено.
--
-- Второе (стык ночных волн, находка про audit_log): журнал действий `audit_log`
-- append-only, политик UPDATE/DELETE у него нет, но права UPDATE, DELETE и TRUNCATE у
-- `authenticated` остались от умолчаний схемы — RLS отказывал молча, нулём строк.
-- Снимаем права явно (второй рубеж на случай будущей политики «for all»). Единственное
-- удаление из журнала — стирание по ст. 17 DSGVO (employee-data.ts) — идёт служебным
-- ключом после гарда админа и снимает только строки `sick_leave` стираемого человека.
-- Ни одна функция базы журнал не правит и не удаляет (проверено по миграциям).
--
-- Модуль: 'fuel'. Новых таблиц и политик нет.
begin;
set local lock_timeout = '5s';

create or replace function public.fuel_card_handover_date_order()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.occurred_on is null or exists (
    select 1 from public.fuel_card_handovers h
     where h.organization_id = new.organization_id
       and h.card_id = new.card_id
       and h.occurred_on > new.occurred_on
  ) then
    raise exception 'handover_before_last' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.fuel_card_handover_date_order() from public, anon, authenticated;

drop trigger if exists fuel_card_handovers_date_order on public.fuel_card_handovers;
create trigger fuel_card_handovers_date_order
  before insert on public.fuel_card_handovers
  for each row execute function public.fuel_card_handover_date_order();

comment on function public.fuel_card_handover_date_order() is
  '195: запись журнала передач карты не раньше последней записи этой карты (handover_before_last).';

-- ── audit_log: append-only и правами, а не только отсутствием политик ────────────────
revoke update, delete, truncate on public.audit_log from authenticated, anon;

commit;
