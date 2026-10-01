-- 215. Personalfragebogen: новые поля сотрудника, hr-only здоровье, адрес тремя
-- полями, перевод между депо переносит отпуск по годам и здоровье.
--
-- Зачем: бухгалтер требует Personalfragebogen (анкета при приёме), а карточка не
-- держит половины граф: адрес одной строкой, нет Geburtsname/-ort, пола,
-- гражданства, Probezeit, «weitere Beschäftigung» и Schwerbehinderung.
--
-- Решения (спек 2026-10-01-personalfragebogen-resturlaub, «Часть 2»):
--   • Адрес — три колонки (улица / PLZ / Ort). Старую `address` НЕ удаляем и не
--     трогаем: код перестаёт её читать в следующем шаге, откат кода покажет
--     старую строку; удаление — отдельной миграцией после выпуска.
--   • Перенос старого адреса — split_address_line() по СТРОГОМУ правилу: строка
--     разобрана, только если улица непуста, PLZ ровно 5 цифр по границе слова
--     (допустим префикс «D-»), в Ort нет цифр. Иначе вся строка — в улицу, PLZ и
--     Ort пустые (пробел попадёт в список «нет для бухгалтера» — человек поправит).
--     Перевод строки — разделитель, как запятая. Та же функция есть в TS
--     (src/lib/personnel/address.ts — импорт старого формата одной строкой), тест-строки
--     общие (src/lib/personnel/address-cases.ts); расхождение = один адрес разобран по-разному в двух местах.
--   • PLZ — без CHECK на 5 цифр: бывают зарубежные адреса; проверка в коде.
--   • gender m/w/d и nationality ISO-2 — CHECK; null = не указано.
--   • probation / other_employment — boolean null: null = «не указано», не «нет».
--   • Schwerbehinderung — данные ст. 9 DSGVO — в отдельной таблице
--     employee_hr_health, только модуль hr. Платформенный админ явно отрезан
--     (`not is_platform_admin()`): member_org_ids()/module_org_ids() пропускают
--     провайдера с сессией поддержки, как в 038 для больничных.
--     Таблица не попадает ни в витрины ai.*, ни в досье; правка — в audit_log
--     без значения (решение 27.09).
--   • move_employee_to_location — последняя версия (174) целиком + перенос
--     employee_vacation_years (214) и employee_hr_health. Порядок: сначала
--     employees.organization_id, потом дочерние строки — same-org-триггеры
--     сверяют организацию сотрудника уже после переезда. Страж смены
--     организации (194) definer-функцию пропускает (current_user = postgres).

begin;
set local lock_timeout = '5s';

-- ═══ Поля сотрудника ════════════════════════════════════════════════════════

alter table public.employees
  add column address_street text not null default '',
  add column address_postal_code text not null default '',
  add column address_city text not null default '',
  add column birth_name text not null default '',
  add column birth_place text not null default '',
  add column gender text check (gender in ('m', 'w', 'd')),
  add column nationality text check (nationality ~ '^[A-Z]{2}$'),
  add column probation boolean,
  add column probation_months integer check (probation_months between 1 and 6),
  add column other_employment boolean,
  add column other_employment_marginal boolean;

comment on column public.employees.address_street is 'Straße und Hausnummer inkl. Zusatz (215).';
comment on column public.employees.address_postal_code is 'PLZ; 5 цифр для DE — проверка в коде, не в CHECK (зарубежные адреса) (215).';
comment on column public.employees.address_city is 'Ort (215).';
comment on column public.employees.birth_name is 'Geburtsname, если отличается (215).';
comment on column public.employees.birth_place is 'Geburtsort, -land свободным текстом (215).';
comment on column public.employees.gender is 'm / w / d; null — не указано (215).';
comment on column public.employees.nationality is 'Staatsangehörigkeit, ISO-2 (список как licence_country); null — не указано (215).';
comment on column public.employees.probation is 'Probezeit: null — не указано (215).';
comment on column public.employees.probation_months is 'Длительность Probezeit, 1–6 месяцев (215).';
comment on column public.employees.other_employment is 'Weitere Beschäftigung: null — не указано (215).';
comment on column public.employees.other_employment_marginal is 'Weitere Beschäftigung geringfügig; осмысленно при other_employment (215).';

-- ═══ Разбор адреса одной строкой ════════════════════════════════════════════
-- «<улица>[,] [D-]<5 цифр> <город>». Перевод строки = запятая. Не разобралось —
-- вся (нормализованная) строка в улицу, PLZ и Ort пустые.
create or replace function public.split_address_line(p_line text)
returns table (street text, postal_code text, city text)
language plpgsql
immutable
set search_path = public
as $$
declare
  v_line text;
  v_m text[];
  v_street text;
  v_city text;
begin
  -- Неразрывные пробелы (U+00A0, U+202F из Word/Excel) → обычный: в разных
  -- локалях [[:space:]] ловит их по-разному; TS-двойник использует ASCII-класс —
  -- нормализуем явно на обеих сторонах. Перевод строки (с окружающими пробелами
  -- и запятыми) → «, ».
  v_line := replace(replace(coalesce(p_line, ''), chr(160), ' '), chr(8239), ' ');
  v_line := btrim(regexp_replace(v_line, '[[:space:],]*[\r\n]+[[:space:],]*', ', ', 'g'));
  -- Жадно: последняя пятёрка цифр, перед которой пробел/запятая, а после — пробел.
  v_m := regexp_match(v_line, '^(.+)[[:space:],]+(D-)?([0-9]{5})[[:space:]]+(.+)$');
  if v_m is not null then
    v_street := regexp_replace(v_m[1], '[[:space:],]+$', '');
    v_city := regexp_replace(btrim(v_m[4]), '[[:space:],]+$', '');
    if v_street <> '' and v_city <> '' and v_city !~ '[0-9]' then
      return query select v_street, v_m[3], v_city;
      return;
    end if;
  end if;
  return query select v_line, ''::text, ''::text;
end;
$$;

comment on function public.split_address_line(text) is
  'Разбор старого адреса одной строкой (215): улица / PLZ / Ort по строгому правилу; не разобралось — всё в улицу. Двойник в TS, тест-строки общие.';

revoke all on function public.split_address_line(text) from public, anon, authenticated;

update public.employees e
   set (address_street, address_postal_code, address_city) =
       (select s.street, s.postal_code, s.city from public.split_address_line(e.address) s)
 where e.address <> '';

-- ═══ Здоровье (ст. 9 DSGVO), только hr ═════════════════════════════════════

create table public.employee_hr_health (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  employee_id uuid not null unique references public.employees (id) on delete cascade,
  severe_disability boolean,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.employee_hr_health is
  'Данные здоровья сотрудника (ст. 9 DSGVO), только модуль hr, провайдеру закрыто (215). Не в ai.*, не в досье.';
comment on column public.employee_hr_health.severe_disability is
  'Schwerbehinderung: null — не указано, не «нет».';

create index employee_hr_health_org_employee_idx
  on public.employee_hr_health (organization_id, employee_id);

create trigger employee_hr_health_set_updated_at
before update on public.employee_hr_health
for each row execute function public.set_updated_at();

-- Сотрудник строки — из той же организации (образец 214): иначе член фирмы A,
-- зная UUID сотрудника B, занял бы единственный слот unique(employee_id).
create or replace function public.employee_hr_health_same_org()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  v_employee_org uuid;
begin
  select organization_id into v_employee_org from public.employees where id = new.employee_id;
  if v_employee_org is null or v_employee_org <> new.organization_id then
    raise exception 'employee_cross_org' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.employee_hr_health_same_org() from public, anon, authenticated;

create trigger employee_hr_health_same_org
  before insert or update of employee_id, organization_id on public.employee_hr_health
  for each row execute function public.employee_hr_health_same_org();

-- Страж смены организации (194).
create trigger zzz_org_change_guard before update on public.employee_hr_health
  for each row when (old.organization_id is distinct from new.organization_id)
  execute function public.guard_org_change();

alter table public.employee_hr_health enable row level security;

create policy "employee hr health select" on public.employee_hr_health
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
         and organization_id in (select public.module_org_ids('hr'))
         and not (select public.is_platform_admin()));

create policy "employee hr health write" on public.employee_hr_health
  for all to authenticated
  using (organization_id in (select public.member_org_ids())
         and organization_id in (select public.edit_org_ids('hr'))
         and not (select public.is_platform_admin()))
  with check (organization_id in (select public.member_org_ids())
              and organization_id in (select public.edit_org_ids('hr'))
              and not (select public.is_platform_admin()));

revoke all on public.employee_hr_health from anon, authenticated;
grant select, insert, update, delete on public.employee_hr_health to authenticated;

-- ═══ Перевод в другое депо ═════════════════════════════════════════════════
-- Версия 174 целиком; добавлено (215): employee_vacation_years и
-- employee_hr_health — сразу за employees.organization_id.
CREATE OR REPLACE FUNCTION public.move_employee_to_location(p_employee uuid, p_target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_source uuid;
  v_company uuid;
  v_target_company uuid;
  v_code text;
  v_code_cleared boolean := false;
  v_vehicles integer := 0;
  v_cards integer := 0;
  v_plan_removed integer := 0;
  v_complaints integer := 0;
  v_tour_taken text;
begin
  select organization_id, employee_code into v_source, v_code
    from public.employees where id = p_employee for update;
  if v_source is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  if v_source = p_target then raise exception 'same_location' using errcode = '22023'; end if;
  select coalesce(parent_id, id) into v_company from public.organizations where id = v_source;
  select coalesce(parent_id, id) into v_target_company from public.organizations where id = p_target;
  if v_target_company is null or v_target_company <> v_company then
    raise exception 'other_company' using errcode = '42501';
  end if;
  perform public.company_admin_or_raise(v_company);

  if v_code is not null and exists (
    select 1 from public.employees where organization_id = p_target and employee_code = v_code
  ) then
    v_code_cleared := true;
  end if;

  -- 150: машины старой локации остаются без него — закрываем и открытые закрепления,
  -- чтобы история водителей машины не держала висящую строку.
  with u as (
    update public.vehicles set assigned_employee_id = null
     where assigned_employee_id = p_employee and organization_id <> p_target
    returning id
  ), closed as (
    update public.vehicle_assignments a
       set released_at = now()
      from u
     where a.vehicle_id = u.id and a.employee_id = p_employee and a.released_at is null
    returning 1
  )
  select count(*) into v_vehicles from u;
  with c as (
    update public.fuel_cards set current_holder_id = null
     where current_holder_id = p_employee and organization_id <> p_target
    returning 1
  ) select count(*) into v_cards from c;

  update public.employees
     set organization_id = p_target,
         employee_code = case when v_code_cleared then null else employee_code end
   where id = p_employee;
  update public.employee_documents set organization_id = p_target where employee_id = p_employee;
  update public.employment_periods set organization_id = p_target where employee_id = p_employee;
  update public.leaves set organization_id = p_target where employee_id = p_employee;
  update public.sick_leaves set organization_id = p_target where employee_id = p_employee;
  update public.employee_ausweis_notices set organization_id = p_target where employee_id = p_employee;
  -- 215: отпуск по годам (214) и здоровье — после employees, same-org-триггеры
  -- сверяют с уже новой организацией сотрудника.
  update public.employee_vacation_years set organization_id = p_target where employee_id = p_employee;
  update public.employee_hr_health set organization_id = p_target where employee_id = p_employee;
  with cm as (
    update public.complaints set organization_id = p_target
     where driver_id = p_employee and organization_id <> p_target
    returning 1
  ) select count(*) into v_complaints from cm;
  -- Занятый номер тура в целевой локации (174). Проверяем ДО переноса: иначе
  -- `unique (organization_id, tour_number)` уронит весь переезд человека на 23505,
  -- и он прочитает «Такая запись уже есть» без единого намёка, что именно занято.
  -- Архивные туры тоже считаются: ограничение на них распространяется.
  select t.tour_number into v_tour_taken
    from public.tours t
   where t.assigned_employee_id = p_employee
     and t.organization_id <> p_target
     and exists (
       select 1 from public.tours x
        where x.organization_id = p_target
          and x.tour_number = t.tour_number
          and x.assigned_employee_id is distinct from p_employee
     )
   order by t.tour_number
   limit 1;
  if v_tour_taken is not null then
    raise exception 'tour_number_taken:%', v_tour_taken using errcode = '23505';
  end if;

  -- Туры человека и план по ним (135); переезд записей — только под флагом.
  perform set_config('kepwise.move', 'on', true);
  update public.tour_plan_entries set organization_id = p_target
   where tour_id in (select id from public.tours where assigned_employee_id = p_employee);
  update public.tours set organization_id = p_target where assigned_employee_id = p_employee;
  update public.tour_plan_entries set organization_id = p_target
   where kind = 'intern' and employee_id = p_employee;
  -- Что осталось живым в старой локации с ним в роли замены/flex — на чужих
  -- турах: отменяем. removed_by триггер сам берёт из сессии, если она есть.
  with r as (
    update public.tour_plan_entries
       set removed_at = now(), removed_by = auth.uid()
     where employee_id = p_employee and removed_at is null and kind <> 'intern'
       and organization_id <> p_target
    returning 1
  ) select count(*) into v_plan_removed from r;
  perform set_config('kepwise.move', 'off', true);

  return jsonb_build_object(
    'from', v_source, 'to', p_target,
    'code_cleared', v_code_cleared,
    -- Прежний табельный номер (174): стирая его, обязаны сказать, что стёрли.
    -- Приложение кладёт весь ответ в audit_log обеих локаций.
    'employee_code_before', v_code,
    'vehicles_unassigned', v_vehicles,
    'cards_released', v_cards,
    'plan_entries_removed', v_plan_removed,
    'complaints_moved', v_complaints
  );
end;
$function$;

commit;
