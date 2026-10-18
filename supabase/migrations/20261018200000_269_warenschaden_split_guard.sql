-- supabase/migrations/20261018200000_269_warenschaden_split_guard.sql
-- 269. Warenschaden / UHB — решение о долях держит база (после 268). Модуль доступа: 'claims'.
--
-- Зачем (повторное ревью безопасности 18.10): 268 проверяла «кто решил доли» только при
-- СМЕНЕ split_decided_by. Прямым PostgREST у «Потеряно» можно было переписать доли, не
-- трогая split_decided_by, — подпись оставалась прежнего человека, события не было;
-- обнулить обе доли без смены статуса («Потеряно» без долей); fault_level база не
-- проверяла вовсе. Плюс два хвоста 268: created_by клиент мог сбросить в null, а срок
-- поиска (search_due_at) — передвинуть без даты поступления.
--
-- Решения (триггер warenschaden_claims_split_guard, before insert or update, только authenticated / anon;
-- служебный ключ, крон, сид и definer-функции идут мимо):
-- • Колонки решения: company_eur, driver_eur, fault_level, split_comment, split_file_paths,
--   split_decided_at, split_decided_by. Меняется любая — split_decided_by обязан стать
--   auth.uid() (решил тот, кто пишет), либо всё решение очищается вместе с переходом в open
--   («Вернуть в поиск»: доли, вина, решивший и дата — null, комментарий и файлы пустые).
--   Отказ — warenschaden_split_actor (action переводит в invalid_payload: это подделка, не
--   ошибка формы). Теперь «кто решил доли — только сам человек сессии» правда.
-- • У status = 'lost' обе доли заданы всегда (а не только при переходе, как в 268):
--   warenschaden_split_mismatch.
-- • Вина: driver_eur = 0 ⇒ fault_level null (warenschaden_split_mismatch); driver_eur > 0 и
--   правило головной «Степень вины обязательна» ⇒ fault_level задан
--   (warenschaden_fault_required). Проверяется, когда меняются доли, вина или статус.
--   Правило читается definer-хелпером warenschaden_fault_required_for(org): триггер работает
--   под ролью клиента (на этом стоит проверка current_user), а строку головной организации
--   участник депо под RLS может не видеть. Хелпер отвечает только по организациям, где
--   человек состоит (member_org_ids), иначе — true (строже).
-- • Дата решения (split_decided_at) при изменённом решении ставит база — now(); решение о
--   долях бывает только у lost: у других статусов колонки решения пусты
--   (warenschaden_split_mismatch). Оба пункта — по желательным находкам migration-guard.
--   Не закрыто: срок поиска можно поставить любой, если одновременно сдвинуть received_on
--   (action считает срок от даты сам; для прямого запроса — риск точности карточки).
-- • INSERT клиентом — без решения: все колонки решения пусты (warenschaden_split_mismatch);
--   иначе вставка обходила бы правило подписи (автопроверка безопасности 18.10).
-- • driver_id у «Потеряно» клиент не меняет (warenschaden_split_locked, как updateWarenschaden):
--   доля водителя иначе уходила бы другому человеку под старой подписью.
-- • created_by клиент не меняет никак, и в null тоже (268 разрешала null ради on delete
--   set null — но то действие выполняет владелец таблицы, не клиент): warenschaden_immutable.
-- • search_due_at клиент меняет только вместе с received_on или при переходе в open
--   (бумага пришла, «Вернуть в поиск»): иначе срок двигался бы без причины —
--   warenschaden_immutable.
-- Законные пути приложения сверены: closeWarenschaden «Потеряно» (decided_by = сессия),
-- setWarenschadenSplit (то же), reopenWarenschaden (решение очищено + open), updateWarenschaden
-- (решение не трогает; срок — только со сменой даты поступления), addWarenschaden к ожидаемому
-- (expected/no_consequence → open вместе с датой и сроком). Смоук — секции 269.
--
-- Откат (до записи новых данных):
--   drop trigger warenschaden_claims_split_guard on public.warenschaden_claims;
--   drop function public.warenschaden_claims_split_guard(), public.warenschaden_fault_required_for(uuid);

begin;
set local lock_timeout = '5s';

-- ═══ 1. Правило вины головной организации — для триггера под ролью клиента ═══

create function public.warenschaden_fault_required_for(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select h.warenschaden_fault_required
      from public.organizations o
      join public.organizations h on h.id = coalesce(o.parent_id, o.id)
     where o.id = p_org
       and p_org in (select public.member_org_ids())
  ), true);
$$;

comment on function public.warenschaden_fault_required_for(uuid) is
  'Правило 269: «Степень вины обязательна» головной организации p_org — только для своих организаций (иначе true). Нужен триггеру warenschaden_claims_split_guard.';

revoke all on function public.warenschaden_fault_required_for(uuid) from public, anon;
grant execute on function public.warenschaden_fault_required_for(uuid) to authenticated, service_role;

-- ═══ 2. Страж решения о долях, created_by и срока поиска ═════════════════════

create function public.warenschaden_claims_split_guard()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_decision_changed boolean;
  v_cleared boolean;
  v_reopen boolean;
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  -- Вставка клиентом — без решения: требование рождается expected / open (268), решение
  -- о долях появляется только итогом «Потеряно» своей подписью.
  if tg_op = 'INSERT' then
    if new.company_eur is not null or new.driver_eur is not null or new.fault_level is not null
       or coalesce(new.split_comment, '') <> '' or cardinality(coalesce(new.split_file_paths, '{}')) > 0
       or new.split_decided_by is not null or new.split_decided_at is not null then
      raise exception 'warenschaden_split_mismatch'
        using errcode = '23514', detail = 'insert: решение о долях только итогом lost';
    end if;
    return new;
  end if;

  -- Водитель у «Потеряно» не меняется: доля водителя ушла бы другому человеку под старой
  -- подписью. Сначала «Вернуть в поиск» (то же правило у updateWarenschaden).
  if old.status = 'lost' and new.status = 'lost' and new.driver_id is distinct from old.driver_id then
    raise exception 'warenschaden_split_locked'
      using errcode = '23514', detail = 'lost: driver_id не меняется — сначала «Вернуть в поиск»';
  end if;

  if new.created_by is distinct from old.created_by then
    raise exception 'warenschaden_immutable'
      using errcode = '42501', detail = 'warenschaden_claims.created_by не меняется';
  end if;

  v_reopen := new.status = 'open' and old.status is distinct from 'open';

  if new.search_due_at is distinct from old.search_due_at
     and new.received_on is not distinct from old.received_on
     and not v_reopen then
    raise exception 'warenschaden_immutable'
      using errcode = '42501', detail = 'search_due_at: только вместе с received_on или при переходе в open';
  end if;

  v_decision_changed :=
       new.company_eur is distinct from old.company_eur
    or new.driver_eur is distinct from old.driver_eur
    or new.fault_level is distinct from old.fault_level
    or new.split_comment is distinct from old.split_comment
    or new.split_file_paths is distinct from old.split_file_paths
    or new.split_decided_at is distinct from old.split_decided_at
    or new.split_decided_by is distinct from old.split_decided_by;

  if v_decision_changed then
    v_cleared := new.company_eur is null and new.driver_eur is null and new.fault_level is null
             and coalesce(new.split_comment, '') = '' and cardinality(coalesce(new.split_file_paths, '{}')) = 0
             and new.split_decided_at is null and new.split_decided_by is null;
    -- «is not distinct from»: при null-подписи сравнение «=» дало бы NULL, и отказ бы не сработал.
    if not ((v_uid is not null and new.split_decided_by is not distinct from v_uid) or (v_cleared and v_reopen)) then
      raise exception 'warenschaden_split_actor'
        using errcode = '42501',
              detail = 'решение о долях: split_decided_by = auth.uid(), либо очистка вместе с переходом в open';
    end if;
    -- Дата решения — от базы, а не из запроса (сторож миграций 18.10): подпись своя, но
    -- дата задним числом увела бы решение в прошлый месяц.
    if not v_cleared then
      new.split_decided_at := now();
    end if;
  end if;

  -- Решение о долях бывает только у «Потеряно» (сторож миграций 18.10): у open, found,
  -- rejected, no_consequence доли и вина пусты — иначе выгрузка и итог месяца, не
  -- фильтрующие по статусу, считали бы их.
  if new.status <> 'lost' and (v_decision_changed or new.status is distinct from old.status)
     and (new.company_eur is not null or new.driver_eur is not null or new.fault_level is not null
          or coalesce(new.split_comment, '') <> '' or cardinality(coalesce(new.split_file_paths, '{}')) > 0
          or new.split_decided_by is not null or new.split_decided_at is not null) then
    raise exception 'warenschaden_split_mismatch'
      using errcode = '23514', detail = 'решение о долях — только у lost';
  end if;

  if new.status = 'lost' and (new.company_eur is null or new.driver_eur is null) then
    raise exception 'warenschaden_split_mismatch'
      using errcode = '23514', detail = 'lost: обе доли обязаны быть заданы';
  end if;

  if new.status = 'lost' and (v_decision_changed or new.status is distinct from old.status) then
    if coalesce(new.driver_eur, 0) = 0 and new.fault_level is not null then
      raise exception 'warenschaden_split_mismatch'
        using errcode = '23514', detail = 'fault_level без доли водителя';
    end if;
    if coalesce(new.driver_eur, 0) > 0 and new.fault_level is null
       and public.warenschaden_fault_required_for(new.organization_id) then
      raise exception 'warenschaden_fault_required'
        using errcode = '23514', detail = 'доля водителя без степени вины (правило головной организации)';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.warenschaden_claims_split_guard() from public, anon, authenticated;

create trigger warenschaden_claims_split_guard
before insert or update on public.warenschaden_claims
for each row execute function public.warenschaden_claims_split_guard();

commit;

-- Проверка ДО (в облаке; 267 и 268 уже применены) — ожидается true:
-- select to_regprocedure('public.warenschaden_claims_status_rules()') is not null
--    and to_regprocedure('public.warenschaden_claims_split_guard()') is null as ready_for_269;

-- Проверка ПОСЛЕ — в каждой колонке ожидаемое значение справа:
-- select
--   (select count(*) from pg_trigger where not tgisinternal
--     and tgname = 'warenschaden_claims_split_guard'
--     and (tgtype & 4) <> 0 and (tgtype & 16) <> 0) as split_guard_insert_update,                   -- 1
--   has_function_privilege('anon', 'public.warenschaden_fault_required_for(uuid)', 'execute') as anon_exec, -- false
--   has_function_privilege('authenticated', 'public.warenschaden_claims_split_guard()', 'execute') as trg_exec; -- false
