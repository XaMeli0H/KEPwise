-- supabase/migrations/20261114160000_290_workshop_replace_only_by_functions.sql
-- 290. Мастерская: пометку «заменяет закупку» пишут только функции; право вызова у
-- функции-триггера суммы строки снято (модуль 'maintenance').
--
-- Зачем (docs/OPEN.md, вопросы 84 и 80а; решение владельца 14.11.2026 — закрыть сейчас).
--
-- 1. Журнал склада. Колонка workshop_movements.replaces_id означает «эта строка заменяет
--    приход» — её ставят правка закупки (workshop_purchase_edit, 279/282) и восстановление
--    удалённой закупки (workshop_purchase_restore, 280/282). Страж 279 проверял только цель:
--    приход без ремонта той же фирмы и позиции, у которого уже есть сторно. Поэтому человек с
--    правом «Мастерская: изменять» мог прямым запросом к API, мимо экранов, вставить приход
--    с такой пометкой на удалённую закупку — с ЛЮБЫМИ количеством и ценой. В журнале это
--    выглядело как восстановление, а настоящая кнопка «Восстановить» у той закупки после
--    этого отвечала отказом (восстановить можно один раз — частичный уникальный индекс).
--    Чужую фирму это не задевало, и приход без пометки тот же человек записать вправе —
--    страдала только достоверность журнала. Найдено 14.11 при расширении смоука мастерской.
--
--    Решение: страж становится функцией вызывающего (security invoker) и первым делом
--    смотрит, КТО пишет строку. Обе функции — security definer: внутри них current_user —
--    владелец функции, а не роль клиента. Прямой запрос клиента идёт под ролью
--    authenticated (или anon) — ему пометка запрещена всегда. Тот же приём уже стоит в 265,
--    267, 268 и 269. Служебный ключ (сиды, платформа) пишет как раньше. Остальные проверки
--    стража — без изменений, тело ниже повторяет 279.
--
--    Почему не новый флаг сеанса, как у правки ('kepwise.purchase_replace'): тот флаг ещё и
--    переключает разбор партий в режим «перенос» (workshop_lot_allocate, 279), для
--    восстановления он не годится; отдельный флаг потребовал бы пересоздать функцию
--    восстановления и шлюз ассистента (список флагов в ai.run_query) ради одного слова.
--
-- 2. Функция-триггер repair_parts_line_total (279) считает сумму строки запчасти. Право
--    вызова у неё осталось у всех ролей: 279 его не отозвала. Вызвать её напрямую нельзя
--    («trigger functions can only be called as triggers»), к таблицам она не обращается —
--    это неопрятность, а не дыра; отзыв приводит её к правилу проекта «служебная функция
--    клиенту не выдана». На срабатывание триггера отзыв не влияет: право на функцию-триггер
--    проверяется при создании триггера, а не при вставке строки.
--
-- Что не меняется: таблицы, политики, права таблиц, сами функции правки и восстановления.
--
-- Сверка после применения (SQL Editor, одна строка, ждём false | false | false):
--   select p.prosecdef as guard_is_definer,
--          has_function_privilege('authenticated', 'public.repair_parts_line_total()', 'execute') as line_total_for_users,
--          has_function_privilege('anon', 'public.repair_parts_line_total()', 'execute') as line_total_for_anon
--     from pg_proc p where p.oid = 'public.workshop_movement_replace_integrity()'::regprocedure;
--
-- Откат: применить заново блок «Страж замены» из 279 (security definer) и
--   grant execute on function public.repair_parts_line_total() to public;

begin;

do $$
begin
  if to_regprocedure('public.workshop_purchase_restore(uuid)') is null
     or to_regprocedure('public.workshop_movement_replace_integrity()') is null
     or to_regprocedure('public.repair_parts_line_total()') is null then
    raise exception 'migration_290_needs_280';
  end if;
end;
$$;

-- ── 1. Страж замены: пометку пишут только функции правки и восстановления ───────────
-- security invoker — намеренно: только так current_user внутри стража говорит, кто пишет
-- строку. Чтение цели ниже идёт уже от имени владельца функции правки или восстановления
-- (либо служебного ключа): клиент до него не доходит.
create or replace function public.workshop_movement_replace_integrity()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  t record;
begin
  if tg_op = 'UPDATE' then
    if new.replaces_id is distinct from old.replaces_id then
      raise exception 'workshop_replace_invalid' using errcode = '23514',
        detail = 'workshop_movements.replaces_id не меняется: журнал только дописывается';
    end if;
    return new;
  end if;
  if new.replaces_id is null then
    return new;
  end if;
  if current_user in ('authenticated', 'anon') then
    raise exception 'workshop_replace_invalid' using errcode = '23514',
      detail = 'замену и восстановление закупки записывают только функции правки и восстановления';
  end if;
  select m.company_id, m.item_id, m.kind, m.repair_part_id into t
    from public.workshop_movements m where m.id = new.replaces_id;
  if not found
     or t.company_id is distinct from new.company_id
     or t.item_id is distinct from new.item_id
     or t.kind <> 'in' or t.repair_part_id is not null then
    raise exception 'workshop_replace_invalid' using errcode = '23514',
      detail = 'замена относится к приходу без ремонта той же фирмы и позиции';
  end if;
  if coalesce(current_setting('kepwise.purchase_replace', true), '') <> 'on'
     and not exists (select 1 from public.workshop_movements s where s.reverses_id = new.replaces_id) then
    raise exception 'workshop_replace_invalid' using errcode = '23514',
      detail = 'замена без сторно заменяемого прихода';
  end if;
  return new;
end;
$$;

revoke all on function public.workshop_movement_replace_integrity() from public, anon, authenticated;

-- ── 2. Функция-триггер суммы строки: клиенту не выдана ──────────────────────────────
revoke all on function public.repair_parts_line_total() from public, anon, authenticated;

commit;
