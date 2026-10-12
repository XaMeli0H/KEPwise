-- supabase/migrations/20261012130000_256_workshop_equipment_files.sql
-- 256 — Мастерская: документы покупки у оборудования (инвойс, чек).
--
-- Зачем: у предмета «Оборудования и инвестиций» есть дата покупки, цена и поставщик, но
-- сам документ приложить некуда — в нужный момент (гарантия, проверка, продажа) его ищут
-- в папках. Запрос владельца 12.10: «чтобы могли загрузить и вытащить в нужный момент».
--
-- Решения (владелец, 12.10, после прогулки по спеку):
--  1. ХРАНИМ, НЕ ЗАМЕНЯЕМ. Одной колонки `receipt_path` не будет: при замене прежний
--     документ покупки пропадал бы без следа. Файлы — отдельный журнал, который только
--     дописывается; нужен ещё один документ — его добавляют вторым файлом.
--  2. ОТМЕНЫ ФАЙЛА НЕТ (владелец 12.10, после показа на стенде: «уберём „это ошибка“ и
--     просто дадим догружать или архивировать всё целиком»). Приложили не тот файл — рядом
--     прикладывают верный; из работы убирают предмет целиком («Списать»), его документы
--     остаются при нём. Строк-отмен, причин и пометок в схеме поэтому нет.
--  3. ПУТЬ ПРИВЯЗАН К ПРЕДМЕТУ CHECK-ом: `<фирма>/workshop/equipment/<предмет>/<имя>`.
--     Ссылку на файл выдаёт служебный ключ, поэтому строка не должна уметь сослаться на
--     чужой объект — ни через действие, ни прямой вставкой в PostgREST (урок 25.09).
--  4. ПАПКА ЗАКРЫТА ОТ ОБЩЕГО ЧТЕНИЯ участниками организации (как incidents, inventory):
--     файл отдаётся временной ссылкой после проверки права на мастерскую. Иначе цену
--     покупки по прямому пути увидел бы любой сотрудник головной фирмы.
--  5. ЗАГРУЗКА — ПО ПРАВУ В ФИРМЕ, а не по членству в головной: мастер из депо правит
--     оборудование через `edit_company_ids('maintenance')`, а общая политика бакета (008)
--     пускает в папку головной только её членов. Поэтому своя разрешающая политика и своя
--     ограничивающая — образец 241 (`inventory_item_file_editable`).
--  6. Удаления объектов клиентом нет: несохранённую загрузку убирает сервер служебным
--     ключом после проверки, что на путь не ссылается ни одна строка. Общая политика
--     удаления админом организации (209) пересоздана с папкой workshop в исключениях.
--
-- Отзыв прав: у новой таблицы отозваны UPDATE, DELETE и TRUNCATE (журнал). Таблица новая,
-- экранов, которые раньше правили бы её, нет — прохода по экранам отзыв не требует.
-- Модуль доступа: 'maintenance'. RLS-паттерн как 246 (company_id, а не organization_id:
-- мастерская общая на фирму и лежит на головной организации).

begin;

-- ── 1. Журнал файлов ─────────────────────────────────────────────────────────
create table public.workshop_equipment_files (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.organizations (id) on delete cascade,
  equipment_id uuid not null references public.workshop_equipment (id) on delete cascade,
  file_path text not null,
  file_name text not null default '' check (char_length(file_name) <= 200),
  recorded_by uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint workshop_equipment_files_path_check check (
    char_length(file_path) <= 500
        -- Имя — ровно один непустой сегмент после папки предмета, не «.» и не «..».
        and file_path like company_id::text || '/workshop/equipment/' || equipment_id::text || '/_%'
        and position('/' in substr(file_path, char_length(company_id::text || '/workshop/equipment/' || equipment_id::text || '/') + 1)) = 0
        and substr(file_path, char_length(company_id::text || '/workshop/equipment/' || equipment_id::text || '/') + 1) not in ('.', '..')
  )
);

comment on table public.workshop_equipment_files is
  'Документы покупки оборудования мастерской (256): журнал, только дописывается. Файл не заменяют и не отменяют — новый прикладывают рядом; объект в хранилище не стирается.';

create index workshop_equipment_files_company_eq_idx
  on public.workshop_equipment_files (company_id, equipment_id, created_at);

-- Один объект — одна строка.
create unique index workshop_equipment_files_path_key
  on public.workshop_equipment_files (file_path);

-- ── 2. Страж журнала ─────────────────────────────────────────────────────────
-- security definer: мастер из депо не член головной и её строку в organizations под своей
-- ролью не прочтёт (как workshop_company_integrity, 246).
create or replace function public.workshop_equipment_file_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'workshop_file_append_only' using errcode = '42501',
      detail = 'workshop_equipment_files только дописывается';
  end if;
  if not exists (select 1 from public.organizations where id = new.company_id and parent_id is null) then
    raise exception 'workshop_head_only' using errcode = '23514',
      detail = 'workshop_equipment_files.company_id: строки мастерской лежат на головной организации фирмы';
  end if;
  if not exists (
    select 1 from public.workshop_equipment q
     where q.id = new.equipment_id and q.company_id = new.company_id
  ) then
    raise exception 'other_company' using errcode = '42501';
  end if;
  return new;
end;
$$;

comment on function public.workshop_equipment_file_integrity() is
  'Страж файлов оборудования (256): фирма — головная, предмет — этой фирмы; UPDATE запрещён.';

revoke all on function public.workshop_equipment_file_integrity() from public, anon, authenticated;

create trigger workshop_equipment_file_integrity
before insert or update on public.workshop_equipment_files
for each row execute function public.workshop_equipment_file_integrity();

-- ── 3. RLS и права ───────────────────────────────────────────────────────────
alter table public.workshop_equipment_files enable row level security;

create policy "maintenance can read equipment files"
  on public.workshop_equipment_files for select to authenticated
  using (company_id in (select public.module_company_ids('maintenance')));

create policy "maintenance can insert equipment files"
  on public.workshop_equipment_files for insert to authenticated
  with check (
    company_id in (select public.edit_company_ids('maintenance'))
    and recorded_by = public.verified_uid()
  );

-- Журнал: update/delete-политик нет намеренно, и табличные права отозваны.
revoke update, delete, truncate on public.workshop_equipment_files from anon, authenticated;
revoke all on public.workshop_equipment_files from anon;

-- ── 4. Хранилище: documents/<фирма>/workshop/equipment/<предмет>/<имя> ───────
-- Definer: в подзапросе политики `name` спутался бы с workshop_equipment.name (см. 241).
create or replace function public.workshop_equipment_file_uploadable(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(cardinality(storage.foldername(p_name)) = 4, false)
     and (storage.foldername(p_name))[2] = 'workshop'
     and (storage.foldername(p_name))[3] = 'equipment'
     and exists (select 1 from public.workshop_equipment q
                  where q.id = public.try_cast_uuid((storage.foldername(p_name))[4])
                    and q.company_id = public.try_cast_uuid((storage.foldername(p_name))[1])
                    and q.company_id in (select public.edit_company_ids('maintenance')));
$$;

comment on function public.workshop_equipment_file_uploadable(text) is
  '256: путь documents/<фирма>/workshop/equipment/<предмет>/<имя> — предмет есть, лежит на этой фирме, и у человека право изменять мастерскую фирмы.';

revoke all on function public.workshop_equipment_file_uploadable(text) from public, anon, authenticated;
grant execute on function public.workshop_equipment_file_uploadable(text) to authenticated;

-- Разрешающая: мастер из депо не член головной, общая политика 008 его не пускает.
drop policy if exists "workshop uploads equipment files" on storage.objects;
create policy "workshop uploads equipment files" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and public.workshop_equipment_file_uploadable(name));

-- Ограничивающая: член головной без права мастерской в папку workshop не пишет.
drop policy if exists "documents workshop uploads need maintenance edit" on storage.objects;
create policy "documents workshop uploads need maintenance edit" on storage.objects
  as restrictive
  for insert to authenticated
  with check (
    bucket_id <> 'documents'
    or (storage.foldername(name))[2] is distinct from 'workshop'
    or public.workshop_equipment_file_uploadable(name)
  );

-- Общее чтение участниками: тело из 223 дословно, в исключения добавлена папка workshop.
drop policy if exists "org members read their files" on storage.objects;
create policy "org members read their files" on storage.objects for select to authenticated
  using (
    bucket_id = any (array['vehicle-photos', 'damage-photos', 'documents', 'invoices'])
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and not (bucket_id = 'documents'
             and (storage.foldername(name))[2] = any (array['employee-docs', 'incidents', 'sick-notes', 'pq', 'pq-restricted', 'inventory', 'workshop']))
  );

-- Удаление объектов админом организации: тело из 209 дословно, в исключения добавлена
-- папка workshop. Без этого удаление инвойса держалось бы на побочном эффекте — папка
-- скрыта от чтения, поэтому DELETE по имени находит ноль строк; появись позже читающая
-- политика, админ головной стёр бы файл, на который ссылается строка журнала.
drop policy if exists "org admins delete their files" on storage.objects;
create policy "org admins delete their files" on storage.objects for delete to authenticated
  using (
    bucket_id = any (array['vehicle-photos', 'damage-photos', 'documents', 'invoices'])
    and public.current_user_is_org_admin(public.try_cast_uuid((storage.foldername(name))[1]))
    and not (bucket_id = 'documents' and (storage.foldername(name))[2] = any (array['sick-notes', 'pq', 'pq-restricted', 'workshop']))
  );

commit;

-- Проверка (после применения) — в каждой колонке ожидаемое значение справа:
-- select
--   to_regclass('public.workshop_equipment_files') is not null as table_ok,                                    -- true
--   (select relrowsecurity from pg_class where oid = to_regclass('public.workshop_equipment_files')) as rls_on, -- true
--   (select count(*) from pg_policies where tablename = 'workshop_equipment_files') as table_policies,          -- 2
--   has_table_privilege('authenticated', 'public.workshop_equipment_files', 'SELECT') as can_select,            -- true
--   has_table_privilege('authenticated', 'public.workshop_equipment_files', 'INSERT') as can_insert,            -- true
--   has_table_privilege('authenticated', 'public.workshop_equipment_files', 'UPDATE') as can_update,            -- false
--   has_table_privilege('authenticated', 'public.workshop_equipment_files', 'DELETE') as can_delete,            -- false
--   has_table_privilege('anon', 'public.workshop_equipment_files', 'SELECT') as anon_select,                    -- false
--   exists (select 1 from pg_trigger where tgname = 'workshop_equipment_file_integrity' and not tgisinternal) as trigger_ok,  -- true
--   exists (select 1 from pg_constraint where conname = 'workshop_equipment_files_path_check') as path_check_ok,             -- true
--   has_function_privilege('authenticated', 'public.workshop_equipment_file_uploadable(text)', 'EXECUTE') as fn_auth,        -- true
--   has_function_privilege('anon', 'public.workshop_equipment_file_uploadable(text)', 'EXECUTE') as fn_anon,                 -- false
--   (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
--     and policyname = 'workshop uploads equipment files') as upload_policy,                                    -- 1
--   (select permissive from pg_policies where schemaname = 'storage' and tablename = 'objects'
--     and policyname = 'documents workshop uploads need maintenance edit') as restrictive_policy,               -- RESTRICTIVE
--   (select qual like '%workshop%' from pg_policies where schemaname = 'storage' and tablename = 'objects'
--     and policyname = 'org members read their files') as read_excludes_workshop,                               -- true
--   (select qual like '%workshop%' from pg_policies where schemaname = 'storage' and tablename = 'objects'
--     and policyname = 'org admins delete their files') as delete_excludes_workshop;                            -- true
