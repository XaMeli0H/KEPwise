-- 186. Больничный без скана; сканы Krankenschein — отдельной таблицей.
--
-- Зачем: решение владельца 26.09, через сутки после 182. Правило «без скана
-- больничный не сохраняется» (182) на практике заставляло кадровика ждать фото
-- от водителя, а пока его нет — не записывать больничный вовсе: Tourenplanung
-- и календарь не знали, что человек болен. Теперь запись заводится сразу, скан
-- прикладывают потом, а о пропавшем скане напоминает лента (с четвёртого
-- календарного дня болезни — «Krankenschein fehlt»; AU нужна с четвёртого дня).
--
-- Решения (спек владельца 26.09, прогулка по спеку — в тот же день):
--   • сканов у больничного НЕСКОЛЬКО: первичный (Erstbescheinigung) и
--     продления (Folgebescheinigung) — таблица sick_leave_certificates, вид
--     kind = 'initial' | 'follow_up'. Колонка sick_leaves.certificate_path
--     (182) остаётся в схеме, но код её больше не читает и не пишет:
--     существующие пути перенесены сюда (backfill ниже), а мост-триггер
--     подхватывает путь, записанный старым кодом в окне «миграция уже в
--     облаке, новый код ещё не выехал» — иначе ночная уборка (она сверяется с
--     таблицей) сняла бы свежий скан через сутки;
--   • отметка «Скана не будет» (no_certificate_*) с причиной из списка:
--     eau — пришла электронная AU от кассы (eAU, с 2023 бумаги работодателю
--     нет), original_in_office — бумажный оригинал в офисе, not_required —
--     справка не нужна (первые дни по договору), other — иное, словами
--     (необязательный текст 1–300 знаков только у 'other'). Медицинского
--     текста здесь нет и быть не должно: в audit_log уходит только код причины;
--   • автор отметки — по узору 185 (`*_author`), НЕ пара «время ⇔ автор»:
--     `on delete set null` обнуляет автора при удалении учётной записи, и
--     check-пара уронила бы само удаление пользователя;
--   • скан следует за больничным при переезде человека в другое депо
--     (move_employee_to_location меняет organization_id у sick_leaves — триггер
--     ниже переносит и строки сканов). Сменить organization_id больничного
--     может только сам переезд (security definer, current_user = postgres):
--     прямой UPDATE от человека из двух фирм отсекает общий страж 194, иначе
--     definer-триггер ниже унёс бы сканы (ст. 9 DSGVO) в чужую фирму. Файл остаётся под префиксом старого
--     депо: путь проверяется по списку локаций компании, а не по текущей
--     организации строки. Ссылки на такой скан подписывает служебный ключ после
--     гарда (как фото ДТП, 185) — политика бакета sick-notes пустила бы только
--     членов старого депо. ПОЛИТИКИ STORAGE НЕ МЕНЯЮТСЯ.
--
-- Права — как у самих больничных (038/116), но уже: скан — данные о здоровье
-- (ст. 9 DSGVO), поэтому читают только hr и scheduling, НЕ fleet (он видит лишь
-- «кто болен») и никогда провайдер (module_org_ids отдаёт платформенному
-- админу все организации — запрет явный). Вставка — hr|scheduling: edit, автор
-- — сам вошедший, первый сегмент пути — своя организация. Update и delete —
-- никому: открепление идёт действием служебным ключом после гарда вместе с
-- файлом и записью в audit_log (удаление скана мимо действия — потеря данных
-- ст. 9 без следа, как и в 182).
--
-- Default ACL схемы public раздаёт новой таблице ВСЕ права (authenticated =
-- arwdxtm) — сначала отзываем всё, потом выдаём ровно нужное (образец 185).
begin;
set local lock_timeout = '5s';

-- ── Сканы ────────────────────────────────────────────────────────────────────
create table public.sick_leave_certificates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  -- Каскад от больничного: удалить больничный (заведён по ошибке) можно только
  -- действием, и оно же снимает файлы. Строка скана без больничного — сирота.
  sick_leave_id uuid not null references public.sick_leaves (id) on delete cascade,
  file_path text not null,
  kind text not null default 'initial' check (kind in ('initial', 'follow_up')),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),

  -- Один файл — одна строка: повтор после потерянного ответа не плодит дубль,
  -- а удаление одного больничного не сотрёт файл другого.
  constraint sick_leave_certificates_file_unique unique (file_path),
  -- Форма пути: <org>/sick-notes/<employee>/<одно имя>. Что это папка ИМЕННО
  -- сотрудника этого больничного и организация ЭТОЙ компании — держит триггер
  -- ниже (check не видит других таблиц).
  constraint sick_leave_certificates_path_shape check (
    file_path ~ '^[0-9a-f-]{36}/sick-notes/[0-9a-f-]{36}/[A-Za-z0-9._-]+$'
    and file_path !~ '/\.\.?$'
  )
);

create index sick_leave_certificates_org_idx on public.sick_leave_certificates (organization_id);
create index sick_leave_certificates_leave_idx
  on public.sick_leave_certificates (organization_id, sick_leave_id, created_at);
-- Под FK: каскад от sick_leaves без него шёл бы сканом.
create index sick_leave_certificates_leave_fk_idx on public.sick_leave_certificates (sick_leave_id);

comment on table public.sick_leave_certificates is
  'Сканы Krankenschein (186): первичный и продления. Данные о здоровье (ст. 9): читают hr|scheduling, не fleet, никогда провайдер. Открепление — только действием служебным ключом вместе с файлом.';
comment on column public.sick_leave_certificates.kind is
  'initial — Erstbescheinigung, follow_up — Folgebescheinigung (продление).';

-- ── Страж пути и организации ─────────────────────────────────────────────────
-- Срабатывает и под service_role (backfill, мост, переезд):
--   • организация строки = организация больничного;
--   • третий сегмент пути = сотрудник больничного;
--   • первый сегмент — локация ТОЙ ЖЕ компании (после переезда файл законно
--     лежит под старым депо);
--   • update меняет только organization_id (переезд) — путь, больничный, вид,
--     автор (кроме обнуления каскадом) и время неизменны. Путь при update не
--     перепроверяется (он неизменен и был проверен при вставке): иначе исчезнувшее
--     старое депо уронило бы и удаление учётной записи, и следующий переезд
--     (находка сторожа миграций 26.09).
create or replace function public.sick_leave_certificates_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_employee uuid;
  v_company uuid;
  v_path_company uuid;
begin
  if tg_op = 'UPDATE' then
    if new.file_path is distinct from old.file_path
       or new.sick_leave_id is distinct from old.sick_leave_id
       or new.kind is distinct from old.kind
       or (new.created_by is distinct from old.created_by and new.created_by is not null)
       or new.created_at is distinct from old.created_at then
      raise exception 'sick_certificate_immutable' using errcode = '42501';
    end if;
    select organization_id into v_org from public.sick_leaves where id = new.sick_leave_id;
    if v_org is null or new.organization_id <> v_org then
      raise exception 'sick_certificate_org' using errcode = '42501';
    end if;
    return new;
  end if;

  select organization_id, employee_id into v_org, v_employee
    from public.sick_leaves where id = new.sick_leave_id;
  if v_org is null then
    raise exception 'sick_leave_not_found' using errcode = 'P0002';
  end if;
  if new.organization_id <> v_org then
    raise exception 'sick_certificate_org' using errcode = '42501';
  end if;
  if split_part(new.file_path, '/', 3) <> v_employee::text then
    raise exception 'sick_certificate_path' using errcode = '42501';
  end if;
  select coalesce(parent_id, id) into v_company from public.organizations where id = v_org;
  select coalesce(parent_id, id) into v_path_company
    from public.organizations where id::text = split_part(new.file_path, '/', 1);
  if v_path_company is null or v_path_company <> v_company then
    raise exception 'sick_certificate_path' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.sick_leave_certificates_guard() from public, anon, authenticated;

drop trigger if exists sick_leave_certificates_guard on public.sick_leave_certificates;
create trigger sick_leave_certificates_guard
  before insert or update on public.sick_leave_certificates
  for each row execute function public.sick_leave_certificates_guard();

-- ── Права ────────────────────────────────────────────────────────────────────
alter table public.sick_leave_certificates enable row level security;

revoke all on public.sick_leave_certificates from anon, authenticated;
grant select, insert on public.sick_leave_certificates to authenticated;

create policy "sick leave certificates select" on public.sick_leave_certificates
  for select to authenticated
  using (
    not (select public.is_platform_admin())
    and organization_id in (select public.member_org_ids())
    and (
      organization_id in (select public.module_org_ids('hr'))
      or organization_id in (select public.module_org_ids('scheduling'))
    )
  );

create policy "sick leave certificates insert" on public.sick_leave_certificates
  for insert to authenticated
  with check (
    not (select public.is_platform_admin())
    and organization_id in (select public.member_org_ids())
    and (
      organization_id in (select public.edit_org_ids('hr'))
      or organization_id in (select public.edit_org_ids('scheduling'))
    )
    -- Новый скан — только в папку своей организации; старое депо в пути
    -- бывает лишь у перенесённых строк (переезд делает update служебно).
    and split_part(file_path, '/', 1) = organization_id::text
    and created_by = auth.uid()
  );

-- ── Перенос путей 182 ────────────────────────────────────────────────────────
-- Только пути правильной формы: строка, не прошедшая стража, уронила бы всю
-- миграцию. Сверка после применения сравнивает счётчики (запрос-проверка).
insert into public.sick_leave_certificates
  (organization_id, sick_leave_id, file_path, kind, created_by, created_at)
select s.organization_id, s.id, s.certificate_path, 'initial', s.created_by, s.created_at
  from public.sick_leaves s
 where s.certificate_path is not null
   and s.certificate_path ~ '^[0-9a-f-]{36}/sick-notes/[0-9a-f-]{36}/[A-Za-z0-9._-]+$'
   and split_part(s.certificate_path, '/', 3) = s.employee_id::text
on conflict (file_path) do nothing;

comment on column public.sick_leaves.certificate_path is
  'УСТАРЕЛО с 186: сканы живут в sick_leave_certificates. Код не читает и не пишет; мост-триггер переносит путь, записанный старым кодом.';

-- ── Мост для старого кода ────────────────────────────────────────────────────
-- Между «186 применена» и «новый код выехал» старый addSickLeave ещё пишет путь
-- в колонку. Переносим его в таблицу, иначе уборка (новый код сверяется с
-- таблицей) сняла бы свежий скан. Путь не той формы — молча пропускаем:
-- лучше без строки, чем уроненная запись больничного. Автор строки скана — тот,
-- кто пишет путь (auth.uid()), а не заведший больничный: колонку через PostgREST
-- может переписать любой hr|scheduling: edit, и скан не должен уходить в журнал
-- под чужим именем (находка сторожа миграций). Мост нужен только на окно
-- выкатки — убрать его следующей миграцией после выхода кода.
create or replace function public.sick_leaves_certificate_bridge()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.certificate_path is not null
     and new.certificate_path ~ '^[0-9a-f-]{36}/sick-notes/[0-9a-f-]{36}/[A-Za-z0-9._-]+$'
     and split_part(new.certificate_path, '/', 3) = new.employee_id::text
     and split_part(new.certificate_path, '/', 1) = new.organization_id::text then
    insert into public.sick_leave_certificates (organization_id, sick_leave_id, file_path, kind, created_by)
    values (new.organization_id, new.id, new.certificate_path, 'initial', coalesce(auth.uid(), new.created_by))
    on conflict (file_path) do nothing;
  end if;
  return null;
end;
$$;
revoke all on function public.sick_leaves_certificate_bridge() from public, anon, authenticated;

drop trigger if exists sick_leaves_certificate_bridge on public.sick_leaves;
create trigger sick_leaves_certificate_bridge
  after insert or update of certificate_path on public.sick_leaves
  for each row execute function public.sick_leaves_certificate_bridge();

-- ── Переезд человека между депо ──────────────────────────────────────────────
-- move_employee_to_location (174) переносит sick_leaves; сканы едут следом
-- триггером, а не правкой функции — её тело длинное, и переписывать его
-- целиком ради одной строки значит рисковать остальными (как 185 с машиной).
-- Триггер доверяет смене организации больничного: её делает только переезд.
-- Роль клиента (authenticated) organization_id у sick_leaves не меняет —
-- это держит страж zzz_org_change_guard (194), а не политика «sick leaves
-- write»: та проверяет лишь, что и старая, и новая фирма — «мои».
create or replace function public.sick_leaves_move_certificates()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.sick_leave_certificates
     set organization_id = new.organization_id
   where sick_leave_id = new.id;
  return null;
end;
$$;
revoke all on function public.sick_leaves_move_certificates() from public, anon, authenticated;

drop trigger if exists sick_leaves_move_certificates on public.sick_leaves;
create trigger sick_leaves_move_certificates
  after update of organization_id on public.sick_leaves
  for each row
  when (old.organization_id is distinct from new.organization_id)
  execute function public.sick_leaves_move_certificates();

-- ── «Скана не будет» ─────────────────────────────────────────────────────────
-- Права — как у остального больничного: «sick leaves write» (116) пускает
-- hr|scheduling: edit на update всей строки. Пишет действие
-- setSickLeaveNoCertificate пользовательским клиентом.
alter table public.sick_leaves
  add column if not exists no_certificate_at timestamptz,
  add column if not exists no_certificate_by uuid references auth.users (id) on delete set null,
  add column if not exists no_certificate_reason text,
  add column if not exists no_certificate_note text,
  add constraint sick_leaves_no_certificate_reason
    check (no_certificate_reason is null
           or no_certificate_reason in ('eau', 'original_in_office', 'not_required', 'other')),
  -- Время и причина — вместе; без времени нет и автора (автор может исчезнуть
  -- вместе с аккаунтом, узор 185); текст — только у «иное», 1–300 знаков.
  add constraint sick_leaves_no_certificate_mark check (
    (no_certificate_at is null) = (no_certificate_reason is null)
    and (no_certificate_at is not null or no_certificate_by is null)
    and (no_certificate_note is null
         or (no_certificate_reason = 'other' and length(btrim(no_certificate_note)) between 1 and 300))
  );

-- Автор и время отметки ставит база, а не клиент (находка сторожа миграций):
-- «sick leaves write» (116) отдаёт update всей строки, и без стража в
-- no_certificate_by можно было бы вписать коллегу, а время — любое. Под
-- пользовательской сессией: отметка поставлена или изменена — время now(), автор
-- auth.uid(); снята — автора нет; подменить одного автора при прежней отметке
-- нельзя. Служебный ключ (auth.uid() пуст) и каскад `on delete set null` не
-- трогаем.
create or replace function public.sick_leaves_no_certificate_author()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if new.no_certificate_at is distinct from old.no_certificate_at
     or new.no_certificate_reason is distinct from old.no_certificate_reason
     or new.no_certificate_note is distinct from old.no_certificate_note then
    if new.no_certificate_reason is null then
      new.no_certificate_at := null;
      new.no_certificate_by := null;
    else
      new.no_certificate_at := now();
      new.no_certificate_by := auth.uid();
    end if;
  -- Автора нельзя ни подменить, ни стереть при живой отметке (сторож миграций 27.09).
  -- Каскад `on delete set null` от удаления учётной записи идёт служебным ключом
  -- (auth.uid() пуст — выход выше) и на глубине > 1.
  elsif new.no_certificate_by is distinct from old.no_certificate_by and pg_trigger_depth() = 1 then
    new.no_certificate_by := old.no_certificate_by;
  end if;
  return new;
end;
$$;
revoke all on function public.sick_leaves_no_certificate_author() from public, anon, authenticated;

drop trigger if exists sick_leaves_no_certificate_author on public.sick_leaves;
create trigger sick_leaves_no_certificate_author
  -- INSERT тоже: политика «sick leaves write» — for all, и прямой вставкой можно было
  -- положить отметку с чужим автором и любой датой (на INSERT old.* = NULL).
  before insert or update on public.sick_leaves
  for each row execute function public.sick_leaves_no_certificate_author();

comment on column public.sick_leaves.no_certificate_at is
  'Отметка «Скана не будет» (186): гасит напоминание «Krankenschein fehlt». Вместе с no_certificate_reason.';
comment on column public.sick_leaves.no_certificate_reason is
  'eau | original_in_office | not_required | other. Без медицинского текста.';
comment on column public.sick_leaves.no_certificate_note is
  'Пояснение только к other, 1–300 знаков. Не диагноз.';

-- ── Удаление больничного — в журнал всегда ───────────────────────────────────
-- «sick leaves write» (116) — политика `for all` для hr|scheduling: edit, то есть
-- удалить строку можно и прямым запросом к PostgREST, мимо deleteSickLeave. Сканы
-- уходят каскадом (выше), и без этого триггера исчезновение данных ст. 9 не
-- оставило бы следа (находка ревью 27.09). Поэтому запись в audit_log делает
-- база, а действие своей больше не пишет — одна запись на удаление, откуда бы
-- оно ни шло.
--
-- BEFORE, а не AFTER: каскад по FK — это AFTER-триггер самой базы, и к моменту
-- AFTER-триггера строки сканов уже сняты — посчитать их было бы нечем. Запись в
-- журнал живёт в той же транзакции: если удаление сорвётся, откатится и она.
--
-- Только факт: сотрудник, даты, число снятых сканов, кто (auth.uid(); у
-- служебного ключа — пусто). Ни заметки, ни пояснения к «Скана не будет», ни
-- путей файлов — в имени файла бывает диагноз («AU_Grippe.pdf»), а журнал
-- читает любой член фирмы (116).
--
-- Каскад от удаления сотрудника или организации (pg_trigger_depth() > 1) не
-- пишем: у тех удалений свой след, а сотня строк «больничный удалён» про
-- стёртого по ст. 17 человека оставила бы в журнале те самые даты болезни.
--
-- Файлы Storage прямое удаление не трогает: строк больше нет, и ночная уборка
-- снимает такие сканы как сирот через сутки (sick-notes-sweep-server.ts).
--
-- Два удаления идут НЕ через этот след, а через sick_leaves_delete_quiet ниже
-- (ночной аудит 27.09): стирание по ст. 17 при обезличивании (строка человека
-- остаётся ради актов, больничные удаляются явно — глубина 1, и без отметки в
-- журнал ушли бы те самые даты болезни стёртого) и откат только что заведённой
-- записи, к которой не прикрепился скан (в журнале появлялось «удалён» о
-- больничном, которого никто не видел). Отметку ставит функция в своей
-- транзакции (set_config … true); PostgREST произвольный set_config не
-- исполняет, поэтому снаружи её не подделать.
create or replace function public.sick_leaves_audit_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_certificates integer;
  v_mode text := coalesce(current_setting('kepwise.sick_leave_delete', true), '');
begin
  if pg_trigger_depth() > 1 then
    return old;
  end if;
  -- Стирание по ст. 17: следа с датами болезни не оставляем вовсе.
  if v_mode = 'dsgvo_erase' then
    return old;
  end if;
  select count(*) into v_certificates
    from public.sick_leave_certificates where sick_leave_id = old.id;
  insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
  values (
    old.organization_id,
    'sick_leave',
    old.id,
    'deleted',
    auth.uid(),
    case
      -- Откат несостоявшейся записи: факт и пометка, без дат.
      when v_mode = 'rollback' then jsonb_build_object(
        'employee_id', old.employee_id,
        'rollback', true,
        'certificates_removed', v_certificates
      )
      else jsonb_build_object(
        'employee_id', old.employee_id,
        -- Дат болезни в журнале нет (ст. 9 DSGVO; журнал читает вся фирма):
        -- только факт и число снятых сканов (ночь 27.09, стыки).
        'certificates_removed', v_certificates
      )
    end
  );
  return old;
end;
$$;
revoke all on function public.sick_leaves_audit_delete() from public, anon, authenticated;

-- Удаление больничных с отметкой для журнала — ТОЛЬКО служебным ключом, после
-- гарда действия: стирание по ст. 17 (deleteEmployeeData, админ с правом
-- записи) и откат addSickLeave (hr|scheduling: edit). authenticated права нет:
-- иначе любой кадровик удалял бы больничные без следа.
--   p_ids = null — все больничные человека в организации (стирание);
--   p_ids = [...] — только эти (откат).
create or replace function public.sick_leaves_delete_quiet(
  p_org uuid,
  p_employee uuid,
  p_ids uuid[],
  p_reason text
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if p_reason not in ('dsgvo_erase', 'rollback') then
    raise exception 'sick_leaves_delete_quiet: reason' using errcode = '22023';
  end if;
  if p_reason = 'rollback' and p_ids is null then
    raise exception 'sick_leaves_delete_quiet: rollback needs ids' using errcode = '22023';
  end if;
  perform set_config('kepwise.sick_leave_delete', p_reason, true);
  delete from public.sick_leaves
   where organization_id = p_org
     and employee_id = p_employee
     and (p_ids is null or id = any (p_ids));
  get diagnostics v_count = row_count;
  perform set_config('kepwise.sick_leave_delete', '', true);
  return v_count;
end;
$$;
revoke all on function public.sick_leaves_delete_quiet(uuid, uuid, uuid[], text) from public, anon, authenticated;
grant execute on function public.sick_leaves_delete_quiet(uuid, uuid, uuid[], text) to service_role;

drop trigger if exists sick_leaves_audit_delete on public.sick_leaves;
create trigger sick_leaves_audit_delete
  before delete on public.sick_leaves
  for each row execute function public.sick_leaves_audit_delete();

commit;
