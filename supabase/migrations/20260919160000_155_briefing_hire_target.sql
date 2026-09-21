-- 155: приёмный инструктаж — ведомость, прикреплённая к ОДНОМУ человеку.
--
-- Зачем признак в схеме, а не в коде. Состав обычной ведомости считается ПО
-- ДОЛЖНОСТЯМ (`participantsFor`), и отличить «ведомость на одного новичка» от
-- ролевой в рантайме нечем: ни числом участников (у маленькой фирмы водитель
-- ровно один), ни названием, ни должностями — должность у новичка та же самая.
-- Без признака кнопка «Пересобрать состав» добавляет в приёмную ведомость всех
-- водителей фирмы, а это документ, в котором уже стоит живая подпись: исправить
-- его нельзя, удалить нельзя (стражи 153), остаётся только аннулировать.
--
-- Второе следствие того же признака: `uncoveredRoles` — строка «по этой
-- должности не было ни одного инструктажа» — не должна гаснуть по всей фирме
-- из-за одного приёмного инструктажа одного человека.
--
-- null = обычная ведомость по должностям. `on delete restrict` — как у
-- участников: сотрудника с подписью не удаляют, его архивируют.
-- Одной транзакцией и с таймаутом блокировки (образец — 116): `add column ...
-- references employees` берёт лок и на `employees`, а её задевает почти каждый
-- экран. Лучше упасть на таймауте и повторить, чем встать поперёк рабочего дня.
begin;
set local lock_timeout = '5s';

alter table public.staff_briefings
  add column if not exists hire_employee_id uuid references public.employees (id) on delete restrict;

comment on column public.staff_briefings.hire_employee_id is
  'Приёмный инструктаж: ведомость на одного сотрудника. null — обычная ведомость по должностям.';

-- Частичный индекс: приёмных ведомостей со временем становится много (каждый
-- новичок × темы), и карточка сотрудника спрашивает их по человеку.
create index if not exists staff_briefings_hire_idx
  on public.staff_briefings (organization_id, hire_employee_id)
  where hire_employee_id is not null;

-- Страж 1 пересоздаётся ровно ради одной новой строки: `hire_employee_id`
-- неизменен после создания. В кортежи сравнения закрытой записи колонку
-- добавлять не нужно — менять её нельзя вообще никогда, ни у черновика, ни у
-- закрытой. Иначе признак сняли бы с черновика и тут же пересобрали состав,
-- получив ровно то, от чего эта миграция защищает.
create or replace function public.staff_briefings_guard()
returns trigger language plpgsql
security definer set search_path = public
as $$
declare
  pending_count integer;
begin
  if tg_op = 'DELETE' then
    -- Удаление ФИРМЫ целиком (delete_organization_cascade, 164) страж не
    -- держит: он защищает закрытую ведомость от человека, а не организацию от
    -- её собственного удаления. organization_id — on delete cascade, и без
    -- этой строки фирму с первым же закрытым инструктажем удалить было бы
    -- нельзя (и кнопка «удалить компанию» молча переставала бы работать).
    -- Флаг ставит только security definer функция: из PostgREST set_config
    -- недостижим.
    if current_setting('kepwise.org_delete', true) = 'on' then
      return old;
    end if;
    if old.status <> 'draft' then
      raise exception 'briefing_closed_immutable' using errcode = '42501';
    end if;
    return old;
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'draft' then
      raise exception 'briefing_closed_immutable' using errcode = '42501';
    end if;
    -- Привязка к человеку — тоже привязка к сущности, и сверять организацию
    -- обязательно: FK на `employees` глобальный, а политика записи смотрит
    -- только на `organization_id` самой ведомости. Без этой проверки к своей
    -- ведомости можно прикрепить чужого сотрудника: прочитать его не выйдет
    -- (RLS), но ведомость станет незакрываемой навсегда (страж участников
    -- потребует своего, а эта колонка уже иммутабельна), и чужая строка
    -- заблокирует стирание того человека по ст. 17 DSGVO.
    -- Проверять только здесь достаточно: после вставки колонку менять нельзя.
    if new.hire_employee_id is not null
       and (select organization_id from public.employees where id = new.hire_employee_id)
           is distinct from new.organization_id then
      raise exception 'briefing_org_mismatch' using errcode = '23514';
    end if;
    return new;
  end if;

  -- tg_op = 'UPDATE' далее.
  if new.hire_employee_id is distinct from old.hire_employee_id then
    raise exception 'briefing_hire_target_immutable' using errcode = '42501';
  end if;

  if old.status = 'annulled' then
    raise exception 'briefing_closed_immutable' using errcode = '42501';
  end if;

  if old.status = 'closed' then
    if new.status = 'annulled' then
      -- Аннулирование меняет только статус и его собственные поля; остальное
      -- должно остаться таким же, каким было закрыто (иначе запись сначала
      -- переписывают, а потом замораживают переписанной).
      if (new.id, new.organization_id, new.category, new.title, new.content_summary,
          new.briefing_date, new.duration_minutes, new.instructor_name, new.instructor_role,
          new.job_roles, new.material_path, new.material_name, new.delivery_mode,
          new.comprehension_checked, new.comprehension_note, new.questions_logged,
          new.closed_at, new.created_by)
         is distinct from
         (old.id, old.organization_id, old.category, old.title, old.content_summary,
          old.briefing_date, old.duration_minutes, old.instructor_name, old.instructor_role,
          old.job_roles, old.material_path, old.material_name, old.delivery_mode,
          old.comprehension_checked, old.comprehension_note, old.questions_logged,
          old.closed_at, old.created_by) then
        raise exception 'briefing_closed_immutable' using errcode = '42501';
      end if;
      new.annulled_at := now();
      new.annulled_by := auth.uid();
      return new;
    end if;
    -- Материал ДОГРУЖАЮТ после закрытия — это разрешено, — но подменить уже
    -- приложенный нельзя: его имя печатается в Nachweis как то, по чему учили,
    -- и подмена задним числом меняет смысл документа.
    if (old.material_path is not null and new.material_path is distinct from old.material_path)
       or (old.material_name is not null and new.material_name is distinct from old.material_name) then
      raise exception 'briefing_closed_immutable' using errcode = '42501';
    end if;
    -- `closed_at` и `comprehension_note` тоже в кортеже: оба печатаются в
    -- Nachweis (время закрытия и пометка о проверке понимания), а значит
    -- переписать их после закрытия — переписать доказательство.
    if (new.id, new.organization_id, new.category, new.title, new.content_summary, new.briefing_date,
        new.duration_minutes, new.instructor_name, new.instructor_role, new.job_roles, new.delivery_mode,
        new.comprehension_checked, new.comprehension_note, new.questions_logged, new.status,
        new.closed_at, new.annul_reason, new.created_by)
       is distinct from
       (old.id, old.organization_id, old.category, old.title, old.content_summary, old.briefing_date,
        old.duration_minutes, old.instructor_name, old.instructor_role, old.job_roles, old.delivery_mode,
        old.comprehension_checked, old.comprehension_note, old.questions_logged, old.status,
        old.closed_at, old.annul_reason, old.created_by) then
      raise exception 'briefing_closed_immutable' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Аннулирование черновика: единственный обратный путь для черновика,
  -- который уже нельзя удалить (в нём есть подписи) — DELETE такого черновика
  -- сам наткнётся на 'briefing_signature_immutable' через каскад. Тот же
  -- страж, что и closed → annulled: меняются только status/annul_reason и
  -- собственные поля отметки, остальное обязано совпасть с тем, что было.
  if old.status = 'draft' and new.status = 'annulled' then
    if (new.id, new.organization_id, new.category, new.title, new.content_summary,
        new.briefing_date, new.duration_minutes, new.instructor_name, new.instructor_role,
        new.job_roles, new.material_path, new.material_name, new.delivery_mode,
        new.comprehension_checked, new.comprehension_note, new.questions_logged,
        new.created_by)
       is distinct from
       (old.id, old.organization_id, old.category, old.title, old.content_summary,
        old.briefing_date, old.duration_minutes, old.instructor_name, old.instructor_role,
        old.job_roles, old.material_path, old.material_name, old.delivery_mode,
        old.comprehension_checked, old.comprehension_note, old.questions_logged,
        old.created_by) then
      raise exception 'briefing_closed_immutable' using errcode = '42501';
    end if;
    new.annulled_at := now();
    new.annulled_by := auth.uid();
    return new;
  end if;

  -- Страж 3: шлагбаум закрытия.
  if old.status = 'draft' and new.status = 'closed' then
    if new.delivery_mode is null then
      raise exception 'briefing_proof_incomplete' using errcode = '23514';
    end if;
    if new.category = 'gefahrstoffe' and new.delivery_mode <> 'praesenz' then
      raise exception 'briefing_oral_required' using errcode = '23514';
    end if;
    if new.delivery_mode <> 'praesenz'
       and not (new.comprehension_checked and new.questions_logged) then
      raise exception 'briefing_proof_incomplete' using errcode = '23514';
    end if;
    select count(*) into pending_count
      from public.staff_briefing_participants
     where briefing_id = new.id and status = 'pending';
    if pending_count > 0 then
      raise exception 'briefing_participants_pending' using errcode = '23514';
    end if;
    if not exists (select 1 from public.staff_briefing_participants
                    where briefing_id = new.id and status <> 'voided') then
      raise exception 'briefing_no_participants' using errcode = '23514';
    end if;
    new.closed_at := now();
  end if;

  return new;
end;
$$;

-- Страж 4: в приёмную ведомость не попадает никто, кроме её человека.
-- Отдельным триггером, а не правкой стража участников: тот работает и его
-- незачем переписывать ради одной проверки. SECURITY DEFINER — по той же
-- причине, что у стражей 153: родительская запись должна быть видна стражу
-- независимо от того, что видит вызывающий, иначе невидимая строка даст NULL и
-- проверка тихо пропустится.
create or replace function public.staff_briefing_hire_participant_guard()
returns trigger language plpgsql
security definer set search_path = public
as $$
declare
  target uuid;
begin
  select hire_employee_id into target
    from public.staff_briefings
   where id = new.briefing_id;

  if target is not null and new.employee_id is distinct from target then
    raise exception 'briefing_hire_single_employee' using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists staff_briefing_hire_participant_guard_trg
  on public.staff_briefing_participants;

create trigger staff_briefing_hire_participant_guard_trg
  before insert or update on public.staff_briefing_participants
  for each row execute function public.staff_briefing_hire_participant_guard();

commit;
