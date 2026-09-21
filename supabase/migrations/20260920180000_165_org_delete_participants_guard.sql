-- 165. Подписи инструктажа не запирают удаление фирмы.
--
-- Продолжение 164: там появился `delete_organization_cascade` и флаг транзакции
-- `kepwise.org_delete`, под которым стражи удаления пропускают каскад от
-- `organizations`. Стражей на пути каскада оказалось больше двух: кроме ДТП
-- (164) и штрафа (162) удаление фирмы запирали ещё два стража инструктажей
-- (153) — закрытая ведомость и подпись-улика. Ведомость поправлена прямо в 155
-- (в облако ещё не ушла), а страж участников живёт только в 153, которая на
-- проде, — поэтому его тело пересоздаётся здесь целиком.
--
-- Изменена РОВНО одна ветка — `tg_op = 'DELETE'`, первой строкой. Всё остальное
-- перенесено из 153 без единого изменения: подпись под закрытым инструктажем
-- по-прежнему неприкосновенна для человека. Правило одно на продукт: страж
-- защищает ЗАПИСЬ от человека, а не организацию от её собственного удаления —
-- когда фирмы не станет, хранить её подписи не для кого (Löschkonzept).
--
-- Флаг ставит только security definer функция `delete_organization_cascade`:
-- из PostgREST `set_config` недостижим — та же гарантия, что у `kepwise.renumber`
-- (132) и `kepwise.move` (135/150).

begin;
set local lock_timeout = '5s';

create or replace function public.staff_briefing_participants_guard()
returns trigger language plpgsql
security definer set search_path = public
as $$
declare
  briefing_org uuid;
  briefing_status text;
  employee_org uuid;
begin
  select organization_id, status into briefing_org, briefing_status
    from public.staff_briefings
   where id = coalesce(new.briefing_id, old.briefing_id);

  if tg_op = 'DELETE' then
    -- 165: удаление фирмы целиком (delete_organization_cascade, 164).
    if current_setting('kepwise.org_delete', true) = 'on' then
      return old;
    end if;
    if briefing_status is distinct from 'draft' then
      raise exception 'briefing_closed_immutable' using errcode = '42501';
    end if;
    if old.status in ('signed','paper','voided') then
      raise exception 'briefing_signature_immutable' using errcode = '42501';
    end if;
    return old;
  end if;

  select organization_id into employee_org
    from public.employees where id = new.employee_id;

  if tg_op = 'INSERT' then
    if new.organization_id is distinct from briefing_org
       or new.organization_id is distinct from employee_org then
      raise exception 'briefing_org_mismatch' using errcode = '23514';
    end if;
    if briefing_status is distinct from 'draft' then
      raise exception 'briefing_closed_immutable' using errcode = '42501';
    end if;
    if new.status <> 'pending' then
      raise exception 'briefing_closed_immutable' using errcode = '42501';
    end if;
    return new;
  end if;

  -- tg_op = 'UPDATE' далее. Привязка строки к инструктажу и к сотруднику —
  -- улика, её нельзя переносить (подпись из одного инструктажа не может
  -- «стать» подписью под другим).
  if new.briefing_id is distinct from old.briefing_id
     or new.employee_id is distinct from old.employee_id then
    raise exception 'briefing_signature_immutable' using errcode = '42501';
  end if;

  if new.organization_id is distinct from briefing_org
     or new.organization_id is distinct from employee_org then
    raise exception 'briefing_org_mismatch' using errcode = '23514';
  end if;

  if briefing_status is distinct from 'draft' then
    raise exception 'briefing_closed_immutable' using errcode = '42501';
  end if;

  if old.status in ('signed','paper') and new.status not in ('voided', old.status) then
    raise exception 'briefing_signature_immutable' using errcode = '42501';
  end if;
  if old.status in ('signed','paper') and new.status = old.status
     and (new.signature_path, new.signed_at, new.signer_name)
         is distinct from (old.signature_path, old.signed_at, old.signer_name) then
    raise exception 'briefing_signature_immutable' using errcode = '42501';
  end if;
  -- 'voided' — терминальный статус: подпись-улика остаётся навсегда, «подписать
  -- заново» делает НОВУЮ строку в 'pending' (частичный уникальный индекс это
  -- разрешает, т.к. старая voided-строка ему не мешает).
  if old.status = 'voided' and new.status <> old.status then
    raise exception 'briefing_signature_immutable' using errcode = '42501';
  end if;

  return new;
end;
$$;

commit;
