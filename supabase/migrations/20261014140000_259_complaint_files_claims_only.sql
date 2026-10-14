-- supabase/migrations/20261014140000_259_complaint_files_claims_only.sql
-- 259. Reklamationen GLS: файлы жалоб — только по праву «Рекламации»; снимок номера тура
-- при вставке старым кодом. Модуль доступа: 'claims'.
--
-- Зачем:
-- • Фото бумаг GLS и файлы ленты лежат в documents/<организация>/complaints/. Общая политика
--   чтения бакета «org members read their files» (008 → 256) пускала туда ЛЮБОГО участника
--   организации: водитель или бухгалтер по прямому пути открыл бы бумагу с адресом
--   получателя и рукописной пометкой. Строки жалоб он при этом не видит (RLS complaints —
--   право claims), то есть файл был доступнее записи. Финальное ревью ветки 14.10.
-- • Окно «миграция 257 в облаке → деплой нового кода»: старый код вставляет жалобу с tour_id,
--   но без gls_tour_no (колонки он не знает). Экран и выгрузка нового кода показывают тур по
--   снимку gls_tour_no — у таких строк тур был бы пустым (финальное ревью, minor 3).
--
-- Решения:
-- • Общая политика чтения пересоздана телом из 256 ДОСЛОВНО, в исключения добавлена папка
--   complaints — как раньше incidents, inventory, workshop.
-- • Своя политика чтения папки complaints — по тем же хелперам, что RLS таблиц жалоб (257):
--   участник организации из пути И право claims (просмотр или изменение; владелец и админ
--   проходят — module_org_ids, на verified_uid(), правило 197/2FA). Загрузка не меняется
--   (общая политика вставки 008); ссылки на файлы чужого депо компании подписывает сервер
--   служебным ключом после гарда (files-server.ts) — политика им не нужна.
-- • Снимок номера тура — отдельный маленький BEFORE INSERT триггер, а не правка
--   complaints_sync_legacy (257): тому нужен был бы security definer ради чтения tours,
--   а claims tours не читает (258). Триггер definer, читает ровно tour_number тура ЭТОЙ ЖЕ
--   организации и только когда gls_tour_no пуст, а tour_id задан. Чужой тур не раскрывает:
--   номер другой организации не подставляется (ссылку на чужой тур и так отвергает страж
--   complaints_refs_same_company, 258).
--
-- Отзыва прав у таблиц нет; у функции триггера отозвано всё у public/anon/authenticated.
--
-- Откат: пересоздать «org members read their files» телом из 256;
--   drop policy "claims read complaint files" on storage.objects;
--   drop trigger complaints_fill_tour_no on public.complaints;
--   drop function public.complaints_fill_tour_no().

begin;
set local lock_timeout = '5s';

-- ═══ 1. Хранилище: папка complaints — только по праву claims ════════════════

-- Общее чтение участниками: тело из 256 дословно, в исключения добавлена папка complaints.
drop policy if exists "org members read their files" on storage.objects;
create policy "org members read their files" on storage.objects for select to authenticated
  using (
    bucket_id = any (array['vehicle-photos', 'damage-photos', 'documents', 'invoices'])
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and not (bucket_id = 'documents'
             and (storage.foldername(name))[2] = any (array['employee-docs', 'incidents', 'sick-notes', 'pq', 'pq-restricted', 'inventory', 'workshop', 'complaints']))
  );

-- documents/<организация>/complaints/<файл>: участник этой организации с правом claims.
drop policy if exists "claims read complaint files" on storage.objects;
create policy "claims read complaint files" on storage.objects for select to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[2] = 'complaints'
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('claims'))
  );

-- ═══ 2. Снимок номера тура при вставке ═════════════════════════════════════

create or replace function public.complaints_fill_tour_no()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.tour_id is not null and coalesce(new.gls_tour_no, '') = '' then
    new.gls_tour_no := coalesce(
      (select t.tour_number from public.tours t
        where t.id = new.tour_id and t.organization_id = new.organization_id),
      '');
  end if;
  return new;
end;
$$;

comment on function public.complaints_fill_tour_no() is
  'Жалобы (259): при вставке с tour_id и пустым gls_tour_no подставляет номер тура той же организации (старый код в окне миграции → деплой).';

revoke all on function public.complaints_fill_tour_no() from public, anon, authenticated;

drop trigger if exists complaints_fill_tour_no on public.complaints;
create trigger complaints_fill_tour_no
before insert on public.complaints
for each row execute function public.complaints_fill_tour_no();

commit;

-- Проверка (после применения) — в каждой колонке ожидаемое значение справа:
-- select
--   (select qual like '%complaints%' from pg_policies where schemaname = 'storage' and tablename = 'objects'
--     and policyname = 'org members read their files') as read_excludes_complaints,                 -- true
--   (select qual like '%workshop%' from pg_policies where schemaname = 'storage' and tablename = 'objects'
--     and policyname = 'org members read their files') as read_still_excludes_workshop,             -- true
--   (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects'
--     and policyname = 'claims read complaint files') as claims_read_policy,                        -- 1
--   exists (select 1 from pg_trigger where tgname = 'complaints_fill_tour_no' and not tgisinternal) as fill_trigger,  -- true
--   has_function_privilege('authenticated', 'public.complaints_fill_tour_no()', 'EXECUTE') as fn_auth;               -- false
