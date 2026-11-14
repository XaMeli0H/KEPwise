-- 287: закрытие находок проверки безопасности 12.11.2026 (docs/OPEN.md, строки 57, 59, 61–63, 66).
--
-- Проверка шла по всему коду прода. Изоляция фирм держит: чужую фирму не читает никто.
-- Всё, что здесь закрывается, — внутри одной фирмы или между фирмой и платформой, и всё
-- доступно только через прямой запрос к API своим токеном, мимо экранов приложения.
-- Каждая находка подтверждена исполнением на локальной базе до миграции; сторож —
-- `npm run qa:rls` (раздел «проверка 12.11»).
--
-- ПОРЯДОК ВЫПУСКА ОБРАТНЫЙ ОБЫЧНОМУ: сначала на прод уходит код, который кладёт снимки
-- актов сервисным ключом (он работает и со старой схемой), и только потом эта миграция
-- применяется в облаке. Наоборот нельзя: пункт 1 снимает у людей право вставки в
-- `reports`, и старый код до деплоя молча сохранял бы акты без снимка и без хэша.
--
-- 1. Бакет `reports` (снимки актов передачи и осмотра). Писать в него мог любой с правом
--    записи в автопарк, осмотры или ДТП — в том числе под именем, которого сервер не
--    создавал (`<акт>.orig.html`). Роут акта отдавал такой файл как страницу kepwise.de,
--    и скрипт из него исполнялся в сессии открывшего. Решение: снимок кладёт только
--    сервер (сервисным ключом после гарда), политики вставки для людей больше нет.
--    Чтение остаётся прежним.
--
-- 2. Бакет `documents`. Общая политика чтения «любой участник фирмы» пропускала папки
--    страховок, документов машин и фото обращений в поддержку, хотя строки этих таблиц
--    закрыты модулем. Решение: файл читает тот же, кто читает строку.
--    Фото обращения — автор и платформа.
--
-- 3. Бакет `signatures`. Подписи читал любой участник фирмы. Решение: по модулю папки —
--    handover → автопарк, briefing → инструктажи, accidents → ДТП, cards → топливо,
--    папка-uuid (осмотр повреждений и акты передачи старой раскладки) → автопарк или
--    осмотры. inventur — как было (сужает своя политика). Неизвестная папка закрыта.
--
-- 4. `telematics_connections`. Политика ALL давала админу фирмы и праву «Телематика»
--    править `config.baseUrl`; сервер после этого слал ключ фирмы от KEPgeo на чужой
--    адрес. Приложение со стороны клиента меняет только `enabled` и отметку ручной
--    синхронизации. Решение: клиенту остаются чтение и UPDATE, а `config` и `provider`
--    меняет только сервисный ключ платформы (триггер); INSERT и DELETE клиенту не нужны.
--
-- 5. `ai_usage`. Политика ALL давала админу фирмы обнулить счётчик расхода ИИ, по
--    которому считается месячный лимит. Пишет счётчик только `increment_ai_usage`
--    (security definer). Решение: людям — только чтение.
--
-- 6. `feedback_messages`. Обращения в поддержку читал любой участник фирмы, включая
--    служебные сообщения платформы о подписке из той же таблицы. Решение: автор и платформа.
--
-- 7. `notifications`. Политики вставки не было, и уведомление «предложена замена» при
--    выводе машины из парка не создавалось никогда (тихий отказ, `fleet.ts`). Решение:
--    вставка — праву «Автопарк: запись». Заодно UPDATE сужен до колонки `is_read`:
--    заголовок и текст чужого уведомления мог переписать любой участник.

begin;

-- ── 1. reports: пишет только сервер ─────────────────────────────────────────────────
drop policy if exists "org members upload reports" on storage.objects;

-- ── 2. documents: файл читает тот, кто читает строку ────────────────────────────────
drop policy if exists "org members read their files" on storage.objects;
create policy "org members read their files" on storage.objects
  for select to authenticated
  using (
    bucket_id = any (array['vehicle-photos', 'damage-photos', 'documents', 'invoices'])
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and not (
      bucket_id = 'documents'
      and (
        (storage.foldername(name))[2] = any (array[
          'employee-docs', 'incidents', 'sick-notes', 'pq', 'pq-restricted',
          'inventory', 'workshop', 'complaints', 'warenschaden',
          'insurance', 'feedback'
        ])
        -- `<фирма>/<uuid машины>/…` — документы машин
        or public.try_cast_uuid((storage.foldername(name))[2]) is not null
      )
    )
  );

drop policy if exists "insurance module reads insurance files" on storage.objects;
create policy "insurance module reads insurance files" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[2] = 'insurance'
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('insurance'))
  );

drop policy if exists "fleet and workshop read vehicle documents" on storage.objects;
create policy "fleet and workshop read vehicle documents" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'documents'
    and public.try_cast_uuid((storage.foldername(name))[2]) is not null
    and public.try_cast_uuid((storage.foldername(name))[1]) in (select public.member_org_ids())
    and (
      public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('fleet'))
      or public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('maintenance'))
    )
  );

drop policy if exists "author and platform read feedback photos" on storage.objects;
create policy "author and platform read feedback photos" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[2] = 'feedback'
    and (
      (select public.is_platform_admin())
      or owner_id = (select public.verified_uid())::text
    )
  );

-- ── 3. signatures: по модулю папки ──────────────────────────────────────────────────
drop policy if exists "org members read signatures" on storage.objects;
drop policy if exists "modules read their signatures" on storage.objects;
create policy "modules read their signatures" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'signatures'
    and case
      when (storage.foldername(name))[2] = 'handover' then
        public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('fleet'))
      when (storage.foldername(name))[2] = 'briefing' then
        public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('compliance'))
      when (storage.foldername(name))[2] = 'accidents' then
        public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('incidents'))
      when (storage.foldername(name))[2] = 'cards' then
        public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('fuel'))
      -- Инвентуру сужает своя ограничивающая политика (237); здесь — прежнее условие.
      when (storage.foldername(name))[2] = 'inventur' then
        public.current_user_is_active_member(public.try_cast_uuid((storage.foldername(name))[1]))
      -- `<фирма>/<uuid>/…`: осмотр повреждений и акты передачи старой раскладки.
      when public.try_cast_uuid((storage.foldername(name))[2]) is not null then
        public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('fleet'))
        or public.try_cast_uuid((storage.foldername(name))[1]) in (select public.module_org_ids('inspection'))
      else false
    end
  );

-- ── 4. telematics_connections: адрес и провайдера меняет только платформа ───────────
drop policy if exists "org admins manage telematics connection" on public.telematics_connections;

drop policy if exists "telematics connection read" on public.telematics_connections;
create policy "telematics connection read" on public.telematics_connections
  for select to authenticated
  using (organization_id in (select public.admin_or_edit_org_ids('telematics')));

drop policy if exists "telematics connection switch" on public.telematics_connections;
create policy "telematics connection switch" on public.telematics_connections
  for update to authenticated
  using (organization_id in (select public.admin_or_edit_org_ids('telematics')))
  with check (organization_id in (select public.admin_or_edit_org_ids('telematics')));

revoke insert, delete on public.telematics_connections from authenticated;

create or replace function public.telematics_connections_platform_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Миграции (без JWT) и сервисный ключ платформы — как в organizations_column_rights.
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  if new.config is distinct from old.config or new.provider is distinct from old.provider then
    raise exception 'forbidden_platform_setting' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.telematics_connections_platform_columns() from public, anon, authenticated;

drop trigger if exists telematics_connections_platform_columns on public.telematics_connections;
create trigger telematics_connections_platform_columns
  before update on public.telematics_connections
  for each row execute function public.telematics_connections_platform_columns();

-- ── 5. ai_usage: людям только чтение ────────────────────────────────────────────────
drop policy if exists "admins can manage ai usage" on public.ai_usage;
revoke insert, update, delete on public.ai_usage from authenticated;

-- ── 6. feedback_messages: автор и платформа ─────────────────────────────────────────
drop policy if exists "read feedback" on public.feedback_messages;
create policy "read feedback" on public.feedback_messages
  for select to authenticated
  using (
    (select public.is_platform_admin())
    or user_id = (select public.verified_uid())
  );

-- ── 7. notifications: вставка праву «Автопарк», правка — только отметка «прочитано» ──
drop policy if exists "fleet editors create notifications" on public.notifications;
create policy "fleet editors create notifications" on public.notifications
  for insert to authenticated
  with check (
    organization_id in (select public.edit_org_ids('fleet'))
    and (
      vehicle_id is null
      or exists (
        select 1 from public.vehicles v
        where v.id = notifications.vehicle_id
          and v.organization_id = notifications.organization_id
      )
    )
  );

revoke update on public.notifications from authenticated;
grant update (is_read) on public.notifications to authenticated;

commit;
