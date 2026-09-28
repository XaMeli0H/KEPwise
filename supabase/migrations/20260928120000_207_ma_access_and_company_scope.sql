-- supabase/migrations/20260928120000_207_ma_access_and_company_scope.sql
-- 207. Marktzugang v2, шаг 1 из 4: своё право `marktzugang`, хелперы уровня
--      компании, статус регистрации «не указано».
--
-- Зачем (ТЗ v2 Victorin 28.09, спек `2026-09-28-marktzugang-v2-design.md` § 7–9):
--   * документы Marktzugang выдаются ЮРЛИЦУ — справка Finanzamt, PQ-KEP,
--     регистрация BNetzA. До 207 реестр жил на активной организации, и депо
--     вело «свой» реестр, которого по закону нет. С v2 реестр — у компании
--     (головной организации), депо видит реестр своей компании;
--   * право `compliance` общее с инструктажами: бригадир, которому дали его ради
--     инструктажей, увидел бы Steuerbescheinigung и Lohnsumme BG всей компании.
--     Поэтому у Marktzugang свой ключ права (решение владельца 28.09, В1).
--
-- Решения:
--   * ключ `marktzugang` — обычный ключ `module_access` (как `kepgeo`, 183):
--     «нет / просмотр / изменять». Перенос: его получают нынешние держатели
--     `compliance`, состоящие в ГОЛОВНОЙ организации (там жил реестр компании);
--     держатели `compliance` только в депо — нет (им нужны инструктажи, не
--     налоговые справки). Админы и владельцы проходят хелперами и так. Каждая
--     выдача — строка в `audit_log` (`ma_access_migrated`): кто получил и откуда;
--   * хелперы возвращают ID КОМПАНИЙ (головных организаций):
--       - `ma_read_company_ids()`  — право marktzugang (view/edit) или админ в
--         ЛЮБОЙ организации компании; провайдер — только в сеансе поддержки
--         (правило S8, 197);
--       - `ma_edit_company_ids()`  — то же с `edit`;
--       - `ma_admin_company_ids()` — админ/владелец ГОЛОВНОЙ организации:
--         удаление, документы высокой чувствительности, оборот;
--     все — через `verified_uid()` (197: на aal1 при включённом факторе — ноль);
--   * `ma_company_of(org)` — компания организации (для путей файлов и переноса);
--   * статус регистрации `unknown` («не указано») — новое умолчание в 209: до
--     v2 умолчанием было `not_submitted`, и КАЖДАЯ новая фирма видела красный
--     «штраф до 500 000 €» (прогулка, M5). Значение enum добавляется здесь,
--     отдельной миграцией: в той же транзакции его использовать нельзя.

-- Значение enum — вне транзакции-блока миграции ниже (Postgres не даёт
-- использовать новое значение в той же транзакции; используем его в 209).
alter type public.ma_registration_status add value if not exists 'unknown' before 'not_submitted';

-- Свой ответственный за Marktzugang (ревью среза 29.09): напоминания о справках
-- компании уходили ответственному за «Compliance» (инструктажи) — бригадиру без
-- права `marktzugang` база не отдаёт реестр, и строку не видел никто. Значение
-- совпадает с ключом модуля — на этом стоит правило маршрутизации (139): без
-- права на модуль напоминание уходит владельцу.
alter type public.responsibility_category add value if not exists 'marktzugang';

begin;

-- ── Хелперы уровня компании ───────────────────────────────────────────────────

create or replace function public.ma_company_of(p_org uuid)
returns uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(o.parent_id, o.id) from public.organizations o where o.id = p_org;
$$;

create or replace function public.ma_read_company_ids()
returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(o.parent_id, o.id)
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
   where m.user_id = public.verified_uid() and m.is_active
     and (m.is_owner or (m.module_access ->> 'admin') = 'edit'
          or (m.module_access ->> 'marktzugang') in ('view', 'edit'))
  union
  select coalesce(o.parent_id, o.id)
    from public.platform_support_sessions s
    join public.organizations o on o.id = s.organization_id
   where public.is_platform_admin()
     and s.admin_user_id = public.verified_uid() and s.ended_at is null and s.expires_at > now();
$$;

create or replace function public.ma_edit_company_ids()
returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(o.parent_id, o.id)
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id
   where m.user_id = public.verified_uid() and m.is_active
     and (m.is_owner or (m.module_access ->> 'admin') = 'edit'
          or (m.module_access ->> 'marktzugang') = 'edit')
  union
  select coalesce(o.parent_id, o.id)
    from public.platform_support_sessions s
    join public.organizations o on o.id = s.organization_id
   where public.is_platform_admin()
     and s.admin_user_id = public.verified_uid() and s.ended_at is null and s.expires_at > now();
$$;

-- Админ головной организации: не депо. Админ депо — не админ юрлица.
create or replace function public.ma_admin_company_ids()
returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  select m.organization_id
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id and o.parent_id is null
   where m.user_id = public.verified_uid() and m.is_active
     and (m.is_owner or (m.module_access ->> 'admin') = 'edit')
  union
  select coalesce(o.parent_id, o.id)
    from public.platform_support_sessions s
    join public.organizations o on o.id = s.organization_id
   where public.is_platform_admin()
     and s.admin_user_id = public.verified_uid() and s.ended_at is null and s.expires_at > now();
$$;

-- Документы высокой чувствительности (Führungszeugnis, справки на GF) — только
-- админ головной организации, БЕЗ сеанса поддержки (спек П8: «провайдеру —
-- закрыто, со словами почему»; решение владельца 29.09). Отдельно от
-- `ma_admin_company_ids`: удалять обычные записи и помогать с оборотом
-- провайдер в сеансе поддержки по-прежнему может.
create or replace function public.ma_restricted_company_ids()
returns setof uuid language sql stable security definer set search_path = public, pg_temp as $$
  select m.organization_id
    from public.organization_members m
    join public.organizations o on o.id = m.organization_id and o.parent_id is null
   where m.user_id = public.verified_uid() and m.is_active
     and (m.is_owner or (m.module_access ->> 'admin') = 'edit');
$$;

revoke all on function public.ma_company_of(uuid) from public, anon;
revoke all on function public.ma_read_company_ids() from public, anon;
revoke all on function public.ma_edit_company_ids() from public, anon;
revoke all on function public.ma_admin_company_ids() from public, anon;
revoke all on function public.ma_restricted_company_ids() from public, anon;
grant execute on function public.ma_company_of(uuid) to authenticated;
grant execute on function public.ma_read_company_ids() to authenticated;
grant execute on function public.ma_edit_company_ids() to authenticated;
grant execute on function public.ma_admin_company_ids() to authenticated;
grant execute on function public.ma_restricted_company_ids() to authenticated;

-- ── Перенос права: compliance головной организации → marktzugang ─────────────

with granted as (
  update public.organization_members m
     set module_access = m.module_access || jsonb_build_object('marktzugang', m.module_access ->> 'compliance')
    from public.organizations o
   where o.id = m.organization_id
     and o.parent_id is null
     and (m.module_access ->> 'compliance') in ('view', 'edit')
     and not (m.module_access ? 'marktzugang')
  returning m.organization_id, m.user_id, m.module_access ->> 'marktzugang' as level
)
insert into public.audit_log (organization_id, entity_type, entity_id, action, actor_id, payload)
select organization_id, 'organization_member', user_id, 'ma_access_migrated', null,
       jsonb_build_object('marktzugang', level, 'from', 'compliance', 'migration', '207')
  from granted;

commit;

-- Проверка (после применения):
-- select
--   (select count(*) from pg_enum e join pg_type t on t.oid = e.enumtypid
--     where t.typname = 'ma_registration_status' and e.enumlabel = 'unknown') as enum_unknown,
--   (select count(*) from pg_proc where proname in
--     ('ma_company_of','ma_read_company_ids','ma_edit_company_ids','ma_admin_company_ids',
--      'ma_restricted_company_ids')) as helpers,
--   (select count(*) from public.organization_members where module_access ? 'marktzugang') as granted,
--   (select count(*) from public.audit_log where action = 'ma_access_migrated') as logged,
--   (select count(*) from pg_enum e join pg_type t on t.oid = e.enumtypid
--     where t.typname = 'responsibility_category' and e.enumlabel = 'marktzugang') as resp_category;
-- Ожидается: 1 | 5 | N | N (granted = logged) | 1.
