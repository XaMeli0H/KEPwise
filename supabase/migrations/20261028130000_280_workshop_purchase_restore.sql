-- supabase/migrations/20261028130000_280_workshop_purchase_restore.sql
-- 280. Мастерская: восстановить удалённую закупку (модуль 'maintenance').
--
-- Зачем: решение владельца 28.10 вечером — удалённые закупки лежат внизу «Закупок» свёрнутым
-- блоком «Удалённые», и у каждой есть «Восстановить». 279 к этому моменту уже была применена
-- в облаке, поэтому функция — отдельной миграцией.
-- Решение: журнал только дописывается (079/252/279), поэтому восстановление — новая строка-
-- копия удалённого прихода со ссылкой replaces_id на него (страж 279 принимает цель со сторно;
-- частичный уникальный индекс — восстановить можно один раз). Новая партия разбирается как
-- обычный приход (триггер 279): сначала гасит списания, оставшиеся без закупки после удаления,
-- и возвращает им цену. Восстанавливают только удалённую («Удалить»), не исправленную (у той
-- сторно с reason = 'replaced' и уже есть замена). Позиция в архиве — отказ, как у прихода.
-- Политики и права таблиц не меняются; функция security definer, право —
-- edit_company_ids('maintenance'), отказ 'repair_no_access' без раскрытия существования.

begin;

do $$
begin
  if to_regclass('public.workshop_lot_takes') is null
     or not exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'workshop_movements' and column_name = 'replaces_id') then
    raise exception 'migration_280_needs_279';
  end if;
end;
$$;

-- Восстановить удалённую закупку (решение владельца 28.10: удалённые лежат внизу списка
-- свёрнутыми, с «Восстановить»). Журнал только дописывается: восстановление — новая строка-
-- копия со ссылкой replaces_id на удалённую (та восстанавливается один раз — частичный
-- уникальный индекс). Новая партия разбирается как обычный приход: сначала гасит списания,
-- оставшиеся без закупки после удаления, и возвращает им цену.
create or replace function public.workshop_purchase_restore(p_old uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.workshop_movements;
  v_uid uuid := public.verified_uid();
  v_new uuid;
begin
  if v_uid is null then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  select * into o from public.workshop_movements where id = p_old for update;
  if o.id is null or o.kind <> 'in' or o.repair_part_id is not null
     or not (o.company_id in (select public.edit_company_ids('maintenance'))) then
    raise exception 'repair_no_access' using errcode = 'P0001';
  end if;
  -- Восстанавливают только удалённую («Удалить», не правку) и ещё не восстановленную.
  if not exists (select 1 from public.workshop_movements s where s.reverses_id = o.id and s.reason <> 'replaced')
     or exists (select 1 from public.workshop_movements n where n.replaces_id = o.id) then
    raise exception 'workshop_purchase_gone' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.workshop_items i where i.id = o.item_id and i.archived_at is not null) then
    raise exception 'workshop_item_archived' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtext(o.item_id::text));
  insert into public.workshop_movements
    (company_id, item_id, kind, quantity, unit_price, occurred_on, note, reason, recorded_by,
     supplier, is_adjustment, replaces_id)
  values (o.company_id, o.item_id, 'in', o.quantity, o.unit_price, o.occurred_on, o.note, '', v_uid,
          o.supplier, o.is_adjustment, o.id)
  returning id into v_new;
  return v_new;
end;
$$;

revoke all on function public.workshop_purchase_restore(uuid) from public, anon, authenticated;
grant execute on function public.workshop_purchase_restore(uuid) to authenticated;

commit;
