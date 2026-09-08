-- 086: должность сотрудника. До этой миграции у человека был единственный
-- признак `is_driver`, и вся не-водительская часть штата (диспетчер, бухгалтер,
-- кадры, механик, склад) в системе выглядела одинаково — «не водитель».
--
-- Почему `is_driver` остаётся, а не заменяется ролью: по нему фильтруют полтора
-- десятка мест (топливные карты, жалобы, замена авто, напоминания об Ausweis,
-- Marktzugang, ассистент). Ломать их ради одного поля незачем, поэтому флаг
-- становится производным: триггер держит его равным `job_role = 'driver'`.
-- Одна должность на человека — решение пользователя; совместительство
-- по-прежнему пишется в заметки.
--
-- Файл рассчитан на повторное применение: миграции в облако вставляют руками
-- через SQL Editor, журнала применённых файлов там нет, и второй прогон не
-- должен ничего испортить. Поэтому колонка сначала nullable, заполняется только
-- там, где пусто, и лишь затем закрепляется — безусловный UPDATE схлопнул бы
-- все должности обратно в «водитель/офис» без единой ошибки.

begin;

alter table public.employees
  add column if not exists job_role text;

-- Разовое заполнение по текущему флагу: водители остаются водителями, все
-- прочие уезжают в «офис» — самая безобидная из не-водительских должностей.
-- `where job_role is null` и делает повторный прогон безвредным.
update public.employees
set job_role = case when is_driver then 'driver' else 'office' end
where job_role is null;

alter table public.employees alter column job_role set default 'driver';
alter table public.employees alter column job_role set not null;

-- Список закрытый: он же питает выпадающий список в карточке и импорт xlsx.
-- Ставится после заполнения — до него в колонке ещё есть NULL.
alter table public.employees
  drop constraint if exists employees_job_role_check;
alter table public.employees
  add constraint employees_job_role_check check (job_role in (
    'driver',        -- Fahrer
    'dispatcher',    -- Disponent
    'fleet_manager', -- Fuhrparkleiter
    'mechanic',      -- Werkstatt / Mechaniker
    'warehouse',     -- Lager / Sortierung
    'accountant',    -- Buchhaltung
    'hr',            -- Personal
    'office',        -- Büro / Verwaltung
    'management',    -- Geschäftsführung
    'other'
  ));

comment on column public.employees.job_role is
  'Должность. is_driver держится в согласии триггером employees_sync_is_driver.';
comment on column public.employees.is_driver is
  'Производное от job_role. Не писать напрямую — на UPDATE триггер поднимет ошибку.';

create or replace function public.employees_sync_is_driver()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  -- Попытка поменять флаг мимо должности — не «молча перетереть», а упасть.
  -- Иначе `update employees set is_driver = false` возвращал бы UPDATE 1 и не
  -- менял ничего: ровно тот класс тихих отказов, что описан в AGENTS.md.
  if tg_op = 'UPDATE'
     and new.is_driver is distinct from old.is_driver
     and new.job_role is not distinct from old.job_role then
    raise exception 'is_driver производный: меняйте job_role (сотрудник %)', new.id;
  end if;
  new.is_driver := (new.job_role = 'driver');
  return new;
end;
$$;

-- Гигиена грантов как в 084/085: триггерную функцию не должен уметь звать никто.
revoke all on function public.employees_sync_is_driver() from public;
revoke all on function public.employees_sync_is_driver() from anon;
revoke all on function public.employees_sync_is_driver() from authenticated;

drop trigger if exists employees_sync_is_driver on public.employees;
create trigger employees_sync_is_driver
before insert or update of job_role, is_driver on public.employees
for each row execute function public.employees_sync_is_driver();

-- Списки водителей строятся по is_driver (жалобы, карты, замена авто,
-- Marktzugang) — индекс кладём под этот предикат, а не под должность.
drop index if exists public.employees_job_role_idx;
create index if not exists employees_drivers_idx
  on public.employees (organization_id)
  where is_driver;

commit;
