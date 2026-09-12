-- 116. Политики RLS считаются один раз на запрос, а не на каждую строку.
--
-- 12.09 клиент с 5+ людьми онлайн получил TTFB до 2,8 с. Замер под ролью
-- authenticated: select 322 сотрудников = 20 мс и 2174 обращения к буферам,
-- потому что `current_user_is_active_member(organization_id)` и до шести
-- `current_user_has_module(...)` — SECURITY DEFINER-функции, и планировщик
-- зовёт их на КАЖДУЮ строку. Та же выборка с политикой вида
-- `organization_id in (select public.member_org_ids())` — 1,3 мс и 144
-- буфера: подзапрос без ссылки на строку становится hashed SubPlan и
-- считается один раз. Видимых строк ровно столько же — это держат два сторожа:
-- scripts/qa-rls-counts.mjs (счёт под пятью аккаунтами до/после) и
-- scripts/qa-rls-equivalence.mjs (старый и новый текст каждой политики, включая
-- with_check и ветку сессии поддержки, на одних строках).
--
-- Решение: семь функций-множеств «организации, где текущий пользователь …»
-- и перепись всех политик через них. Тело сгенерировано
-- scripts/gen-rls-policies.mjs из pg_policies (drop policy if exists + create
-- policy; имена, команды и роли сохранены) и прочитано руками. Старые булевы
-- хелперы остаются: их зовут функции импорта, учёт ИИ и две политики
-- import_row_snapshots с r.organization_id. `is_platform_admin()` и
-- `auth.uid()` в политиках обёрнуты в `(select …)` по той же причине.
--
-- Каждый drop policy берёт AccessExclusiveLock на таблицу; в рабочее время
-- клиента он встанет за живой выгрузкой и остановит всех. Лучше упасть и
-- повториться, чем заморозить прод: применять вне рабочих часов.

begin;
set local lock_timeout = '5s';

create or replace function public.member_org_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
  where m.user_id = auth.uid() and m.is_active
  union all
  select o.id from public.organizations o where public.is_platform_admin();
$$;

create or replace function public.member_org_ids_direct()
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
  where m.user_id = auth.uid() and m.is_active;
$$;

create or replace function public.module_org_ids(p_module text)
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
  where m.user_id = auth.uid() and m.is_active
    and (m.is_owner or (m.module_access ->> 'admin') = 'edit'
         or (m.module_access ->> p_module) in ('view', 'edit'))
  union all
  select o.id from public.organizations o where public.is_platform_admin();
$$;

create or replace function public.support_org_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select s.organization_id from public.platform_support_sessions s
  where s.admin_user_id = auth.uid() and s.ended_at is null and s.expires_at > now();
$$;

create or replace function public.edit_org_ids(p_module text)
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
  where m.user_id = auth.uid() and m.is_active
    and (m.is_owner or (m.module_access ->> 'admin') = 'edit'
         or (m.module_access ->> p_module) = 'edit')
  union all
  select s.organization_id from public.platform_support_sessions s
  where public.is_platform_admin()
    and s.admin_user_id = auth.uid() and s.ended_at is null and s.expires_at > now();
$$;

create or replace function public.admin_org_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
  where m.user_id = auth.uid() and m.is_active
    and (m.is_owner or (m.module_access ->> 'admin') = 'edit')
  union all
  select s.organization_id from public.platform_support_sessions s
  where public.is_platform_admin()
    and s.admin_user_id = auth.uid() and s.ended_at is null and s.expires_at > now();
$$;

create or replace function public.admin_org_ids_direct()
returns setof uuid language sql stable security definer set search_path = public as $$
  select m.organization_id from public.organization_members m
  where m.user_id = auth.uid() and m.is_active
    and (m.is_owner or (m.module_access ->> 'admin') = 'edit');
$$;

grant execute on function public.member_org_ids() to authenticated;
grant execute on function public.member_org_ids_direct() to authenticated;
grant execute on function public.module_org_ids(text) to authenticated;
grant execute on function public.support_org_ids() to authenticated;
grant execute on function public.edit_org_ids(text) to authenticated;
grant execute on function public.admin_org_ids() to authenticated;
grant execute on function public.admin_org_ids_direct() to authenticated;

-- ниже: вывод scripts/gen-rls-policies.mjs (drop policy if exists + create policy)

drop policy if exists "ai feedback insert" on public.ai_feedback;
create policy "ai feedback insert" on public.ai_feedback
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids_direct()) OR ((select public.is_platform_admin()) AND organization_id in (select public.support_org_ids()))));

drop policy if exists "ai feedback select" on public.ai_feedback;
create policy "ai feedback select" on public.ai_feedback
  for select to authenticated
  using (organization_id in (select public.admin_org_ids()));

drop policy if exists "ai_query_log insert" on public.ai_query_log;
create policy "ai_query_log insert" on public.ai_query_log
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND (user_id = (select auth.uid()))));

drop policy if exists "ai_query_log read" on public.ai_query_log;
create policy "ai_query_log read" on public.ai_query_log
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND ((user_id = (select auth.uid())) OR organization_id in (select public.admin_org_ids()))));

drop policy if exists "admins can manage ai usage" on public.ai_usage;
create policy "admins can manage ai usage" on public.ai_usage
  for all to authenticated
  using (organization_id in (select public.admin_org_ids()))
  with check (organization_id in (select public.admin_org_ids()));

drop policy if exists "members can read ai usage" on public.ai_usage;
create policy "members can read ai usage" on public.ai_usage
  for select to authenticated
  using (organization_id in (select public.member_org_ids()));

drop policy if exists "ai usage events read" on public.ai_usage_events;
create policy "ai usage events read" on public.ai_usage_events
  for select to authenticated
  using ((organization_id in (select public.admin_org_ids()) OR organization_id in (select public.module_org_ids('ai_usage'))));

drop policy if exists "members can append audit log" on public.audit_log;
create policy "members can append audit log" on public.audit_log
  for insert to authenticated
  with check (((organization_id in (select public.member_org_ids_direct()) OR ((select public.is_platform_admin()) AND organization_id in (select public.support_org_ids()))) AND (actor_id = (select auth.uid()))));

drop policy if exists "members can read audit log" on public.audit_log;
create policy "members can read audit log" on public.audit_log
  for select to authenticated
  using (organization_id in (select public.member_org_ids()));

drop policy if exists "complaints delete" on public.complaints;
create policy "complaints delete" on public.complaints
  for delete to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('claims'))));

drop policy if exists "complaints insert" on public.complaints;
create policy "complaints insert" on public.complaints
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('claims')) AND (recorded_by = (select auth.uid()))));

drop policy if exists "complaints select" on public.complaints;
create policy "complaints select" on public.complaints
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('claims'))));

drop policy if exists "complaints update" on public.complaints;
create policy "complaints update" on public.complaints
  for update to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('claims'))))
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('claims'))));

drop policy if exists "platform reads redemptions" on public.coupon_redemptions;
create policy "platform reads redemptions" on public.coupon_redemptions
  for select to authenticated
  using ((select public.is_platform_admin()));

drop policy if exists "platform reads coupons" on public.coupons;
create policy "platform reads coupons" on public.coupons
  for select to authenticated
  using ((select public.is_platform_admin()));

drop policy if exists "platform writes coupons" on public.coupons;
create policy "platform writes coupons" on public.coupons
  for all to authenticated
  using ((select public.is_platform_admin()))
  with check ((select public.is_platform_admin()));

drop policy if exists "ausweis notices insert" on public.employee_ausweis_notices;
create policy "ausweis notices insert" on public.employee_ausweis_notices
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('compliance')) OR organization_id in (select public.edit_org_ids('hr')))));

drop policy if exists "ausweis notices select" on public.employee_ausweis_notices;
create policy "ausweis notices select" on public.employee_ausweis_notices
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('compliance')) OR organization_id in (select public.module_org_ids('hr')))));

drop policy if exists "employee documents select" on public.employee_documents;
create policy "employee documents select" on public.employee_documents
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('fleet')) OR organization_id in (select public.module_org_ids('hr')) OR organization_id in (select public.module_org_ids('scheduling')))));

drop policy if exists "employee documents select for compliance" on public.employee_documents;
create policy "employee documents select for compliance" on public.employee_documents
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('compliance'))));

drop policy if exists "employee documents write" on public.employee_documents;
create policy "employee documents write" on public.employee_documents
  for all to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('fleet')) OR organization_id in (select public.edit_org_ids('hr')))))
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('fleet')) OR organization_id in (select public.edit_org_ids('hr')))));

drop policy if exists "employees select" on public.employees;
create policy "employees select" on public.employees
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('fleet')) OR organization_id in (select public.module_org_ids('hr')) OR organization_id in (select public.module_org_ids('scheduling')) OR organization_id in (select public.module_org_ids('fuel')) OR organization_id in (select public.module_org_ids('maintenance')))));

drop policy if exists "employees select for compliance" on public.employees;
create policy "employees select for compliance" on public.employees
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('compliance'))));

drop policy if exists "employees write" on public.employees;
create policy "employees write" on public.employees
  for all to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('fleet')) OR organization_id in (select public.edit_org_ids('hr')))))
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('fleet')) OR organization_id in (select public.edit_org_ids('hr')))));

drop policy if exists "employment_periods read" on public.employment_periods;
create policy "employment_periods read" on public.employment_periods
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('hr')) OR organization_id in (select public.module_org_ids('scheduling')))));

drop policy if exists "employment_periods write" on public.employment_periods;
create policy "employment_periods write" on public.employment_periods
  for all to authenticated
  using (organization_id in (select public.edit_org_ids('hr')))
  with check (organization_id in (select public.edit_org_ids('hr')));

drop policy if exists "read feedback" on public.feedback_messages;
create policy "read feedback" on public.feedback_messages
  for select to authenticated
  using (((select public.is_platform_admin()) OR organization_id in (select public.member_org_ids())));

drop policy if exists "submit feedback" on public.feedback_messages;
create policy "submit feedback" on public.feedback_messages
  for insert to authenticated
  with check (((organization_id in (select public.member_org_ids_direct()) OR ((select public.is_platform_admin()) AND organization_id in (select public.support_org_ids()))) AND (user_id = (select auth.uid()))));

drop policy if exists "fuel can insert card handovers" on public.fuel_card_handovers;
create policy "fuel can insert card handovers" on public.fuel_card_handovers
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.edit_org_ids('fuel')))));

drop policy if exists "fuel can read card handovers" on public.fuel_card_handovers;
create policy "fuel can read card handovers" on public.fuel_card_handovers
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.module_org_ids('fuel')))));

drop policy if exists "fuel can read pin access log" on public.fuel_card_pin_access;
create policy "fuel can read pin access log" on public.fuel_card_pin_access
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.module_org_ids('fuel')))));

drop policy if exists "fuel can insert cards" on public.fuel_cards;
create policy "fuel can insert cards" on public.fuel_cards
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.edit_org_ids('fuel')))));

drop policy if exists "fuel can read cards" on public.fuel_cards;
create policy "fuel can read cards" on public.fuel_cards
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.module_org_ids('fuel')))));

drop policy if exists "fuel can update cards" on public.fuel_cards;
create policy "fuel can update cards" on public.fuel_cards
  for update to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.edit_org_ids('fuel')))))
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.edit_org_ids('fuel')))));

drop policy if exists "fuel delete" on public.fuel_entries;
create policy "fuel delete" on public.fuel_entries
  for delete to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('fuel'))));

drop policy if exists "fuel insert" on public.fuel_entries;
create policy "fuel insert" on public.fuel_entries
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('fuel')) AND (recorded_by = (select auth.uid()))));

drop policy if exists "fuel select" on public.fuel_entries;
create policy "fuel select" on public.fuel_entries
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('fuel'))));

drop policy if exists "fuel update" on public.fuel_entries;
create policy "fuel update" on public.fuel_entries
  for update to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('fuel'))))
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('fuel'))));

drop policy if exists "import_runs insert" on public.import_runs;
create policy "import_runs insert" on public.import_runs
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND can_use_import_sheet(organization_id, sheet) AND (uploaded_by = (select auth.uid())) AND (created_count = 0) AND (updated_count = 0) AND (skipped_count = 0) AND (error_count = 0) AND (finished_at IS NULL) AND (rolled_back_at IS NULL) AND (rolled_back_by IS NULL) AND (file_deleted_at IS NULL) AND ((created_at >= (now() - '01:00:00'::interval)) AND (created_at <= (now() + '01:00:00'::interval))) AND ((expires_at >= (now() + '89 days'::interval)) AND (expires_at <= (now() + '91 days'::interval)))));

drop policy if exists "import_runs read" on public.import_runs;
create policy "import_runs read" on public.import_runs
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND can_use_import_sheet(organization_id, sheet)));

drop policy if exists "insurance files delete" on public.insurance_files;
create policy "insurance files delete" on public.insurance_files
  for delete to authenticated
  using (organization_id in (select public.admin_org_ids()));

drop policy if exists "insurance files insert" on public.insurance_files;
create policy "insurance files insert" on public.insurance_files
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('insurance')));

drop policy if exists "insurance files select" on public.insurance_files;
create policy "insurance files select" on public.insurance_files
  for select to authenticated
  using (organization_id in (select public.module_org_ids('insurance')));

drop policy if exists "insurance policies delete" on public.insurance_policies;
create policy "insurance policies delete" on public.insurance_policies
  for delete to authenticated
  using (organization_id in (select public.admin_org_ids()));

drop policy if exists "insurance policies insert" on public.insurance_policies;
create policy "insurance policies insert" on public.insurance_policies
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('insurance')));

drop policy if exists "insurance policies select" on public.insurance_policies;
create policy "insurance policies select" on public.insurance_policies
  for select to authenticated
  using (organization_id in (select public.module_org_ids('insurance')));

drop policy if exists "insurance policies update" on public.insurance_policies;
create policy "insurance policies update" on public.insurance_policies
  for update to authenticated
  using (organization_id in (select public.edit_org_ids('insurance')))
  with check (organization_id in (select public.edit_org_ids('insurance')));

drop policy if exists "insurance premiums delete" on public.insurance_premiums;
create policy "insurance premiums delete" on public.insurance_premiums
  for delete to authenticated
  using (organization_id in (select public.admin_org_ids()));

drop policy if exists "insurance premiums insert" on public.insurance_premiums;
create policy "insurance premiums insert" on public.insurance_premiums
  for insert to authenticated
  with check (organization_id in (select public.edit_org_ids('insurance')));

drop policy if exists "insurance premiums select" on public.insurance_premiums;
create policy "insurance premiums select" on public.insurance_premiums
  for select to authenticated
  using (organization_id in (select public.module_org_ids('insurance')));

drop policy if exists "leaves select" on public.leaves;
create policy "leaves select" on public.leaves
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('scheduling')) OR organization_id in (select public.module_org_ids('hr')) OR organization_id in (select public.module_org_ids('fleet')))));

drop policy if exists "leaves write" on public.leaves;
create policy "leaves write" on public.leaves
  for all to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('scheduling')) OR organization_id in (select public.edit_org_ids('hr')))))
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('scheduling')) OR organization_id in (select public.edit_org_ids('hr')))));

drop policy if exists "ma profiles select" on public.ma_company_profiles;
create policy "ma profiles select" on public.ma_company_profiles
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('compliance'))));

drop policy if exists "ma profiles write" on public.ma_company_profiles;
create policy "ma profiles write" on public.ma_company_profiles
  for all to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('compliance'))))
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('compliance'))));

drop policy if exists "ma documents select" on public.ma_documents;
create policy "ma documents select" on public.ma_documents
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('compliance'))));

drop policy if exists "ma documents write" on public.ma_documents;
create policy "ma documents write" on public.ma_documents
  for all to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('compliance'))))
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('compliance'))));

drop policy if exists "ma subcontractors select" on public.ma_subcontractors;
create policy "ma subcontractors select" on public.ma_subcontractors
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('compliance'))));

drop policy if exists "ma subcontractors write" on public.ma_subcontractors;
create policy "ma subcontractors write" on public.ma_subcontractors
  for all to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('compliance'))))
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('compliance'))));

drop policy if exists "members can read notifications" on public.notifications;
create policy "members can read notifications" on public.notifications
  for select to authenticated
  using (organization_id in (select public.member_org_ids()));

drop policy if exists "members can update notifications" on public.notifications;
create policy "members can update notifications" on public.notifications
  for update to authenticated
  using ((organization_id in (select public.member_org_ids_direct()) OR ((select public.is_platform_admin()) AND organization_id in (select public.support_org_ids()))))
  with check ((organization_id in (select public.member_org_ids_direct()) OR ((select public.is_platform_admin()) AND organization_id in (select public.support_org_ids()))));

drop policy if exists "onboarding_items read" on public.onboarding_items;
create policy "onboarding_items read" on public.onboarding_items
  for select to authenticated
  using (organization_id in (select public.member_org_ids()));

drop policy if exists "onboarding_items write" on public.onboarding_items;
create policy "onboarding_items write" on public.onboarding_items
  for all to authenticated
  using (organization_id in (select public.admin_org_ids()))
  with check (organization_id in (select public.admin_org_ids()));

drop policy if exists "admins can manage responsibilities" on public.org_responsibilities;
create policy "admins can manage responsibilities" on public.org_responsibilities
  for all to authenticated
  using (organization_id in (select public.admin_org_ids()))
  with check (organization_id in (select public.admin_org_ids()));

drop policy if exists "members can read responsibilities" on public.org_responsibilities;
create policy "members can read responsibilities" on public.org_responsibilities
  for select to authenticated
  using (organization_id in (select public.member_org_ids()));

drop policy if exists "admins can manage org members" on public.organization_members;
create policy "admins can manage org members" on public.organization_members
  for all to authenticated
  using (organization_id in (select public.admin_org_ids()))
  with check (organization_id in (select public.admin_org_ids()));

drop policy if exists "members can read org members" on public.organization_members;
create policy "members can read org members" on public.organization_members
  for select to authenticated
  using (organization_id in (select public.member_org_ids()));

drop policy if exists "admins can update their organizations" on public.organizations;
create policy "admins can update their organizations" on public.organizations
  for update to authenticated
  using (id in (select public.admin_org_ids()))
  with check (id in (select public.admin_org_ids()));

drop policy if exists "members can read their organizations" on public.organizations;
create policy "members can read their organizations" on public.organizations
  for select to authenticated
  using (((select public.is_platform_admin()) OR (EXISTS ( SELECT 1
   FROM organization_members m
  WHERE ((m.organization_id = organizations.id) AND (m.user_id = (select auth.uid())) AND m.is_active)))));

drop policy if exists "platform admin creates orgs" on public.organizations;
create policy "platform admin creates orgs" on public.organizations
  for insert to authenticated
  with check ((select public.is_platform_admin()));

drop policy if exists "org admins read provider access to their org" on public.platform_access_log;
create policy "org admins read provider access to their org" on public.platform_access_log
  for select to authenticated
  using (((organization_id IS NOT NULL) AND organization_id in (select public.admin_org_ids())));

drop policy if exists "platform admin reads access log" on public.platform_access_log;
create policy "platform admin reads access log" on public.platform_access_log
  for select to authenticated
  using ((select public.is_platform_admin()));

drop policy if exists "platform admin writes access log" on public.platform_access_log;
create policy "platform admin writes access log" on public.platform_access_log
  for insert to authenticated
  with check (((select public.is_platform_admin()) AND (admin_user_id = (select auth.uid()))));

drop policy if exists "org admins decide their access requests" on public.platform_access_requests;
create policy "org admins decide their access requests" on public.platform_access_requests
  for update to authenticated
  using ((organization_id in (select public.admin_org_ids_direct()) AND (status = 'pending'::text)))
  with check ((organization_id in (select public.admin_org_ids_direct()) AND (status = ANY (ARRAY['approved'::text, 'rejected'::text])) AND (decided_by = (select auth.uid()))));

drop policy if exists "org admins read their access requests" on public.platform_access_requests;
create policy "org admins read their access requests" on public.platform_access_requests
  for select to authenticated
  using (organization_id in (select public.admin_org_ids_direct()));

drop policy if exists "platform admin creates access requests" on public.platform_access_requests;
create policy "platform admin creates access requests" on public.platform_access_requests
  for insert to authenticated
  with check (((select public.is_platform_admin()) AND (requested_by = (select auth.uid())) AND (status = 'pending'::text) AND (decided_by IS NULL) AND (decided_at IS NULL)));

drop policy if exists "platform admin reads access requests" on public.platform_access_requests;
create policy "platform admin reads access requests" on public.platform_access_requests
  for select to authenticated
  using ((select public.is_platform_admin()));

drop policy if exists "self read platform_admins" on public.platform_admins;
create policy "self read platform_admins" on public.platform_admins
  for select to authenticated
  using ((user_id = (select auth.uid())));

drop policy if exists "platform reports read" on public.platform_reports;
create policy "platform reports read" on public.platform_reports
  for select to authenticated
  using ((select public.is_platform_admin()));

drop policy if exists "platform admin ends own support sessions" on public.platform_support_sessions;
create policy "platform admin ends own support sessions" on public.platform_support_sessions
  for update to authenticated
  using (((select public.is_platform_admin()) AND (admin_user_id = (select auth.uid()))))
  with check (((select public.is_platform_admin()) AND (admin_user_id = (select auth.uid()))));

drop policy if exists "platform admin reads own support sessions" on public.platform_support_sessions;
create policy "platform admin reads own support sessions" on public.platform_support_sessions
  for select to authenticated
  using (((select public.is_platform_admin()) AND (admin_user_id = (select auth.uid()))));

drop policy if exists "platform admin starts own support sessions" on public.platform_support_sessions;
create policy "platform admin starts own support sessions" on public.platform_support_sessions
  for insert to authenticated
  with check (((select public.is_platform_admin()) AND (admin_user_id = (select auth.uid()))));

drop policy if exists "members can read co-member profiles" on public.profiles;
create policy "members can read co-member profiles" on public.profiles
  for select to authenticated
  using ((EXISTS ( SELECT 1
   FROM (organization_members me
     JOIN organization_members them ON ((them.organization_id = me.organization_id)))
  WHERE ((me.user_id = (select auth.uid())) AND me.is_active AND (them.user_id = profiles.id) AND them.is_active))));

drop policy if exists "platform admin reads all profiles" on public.profiles;
create policy "platform admin reads all profiles" on public.profiles
  for select to authenticated
  using ((select public.is_platform_admin()));

drop policy if exists "users can read own profile" on public.profiles;
create policy "users can read own profile" on public.profiles
  for select to authenticated
  using ((id = (select auth.uid())));

drop policy if exists "users can update own profile" on public.profiles;
create policy "users can update own profile" on public.profiles
  for update to authenticated
  using ((id = (select auth.uid())))
  with check ((id = (select auth.uid())));

drop policy if exists "repair parts delete" on public.repair_parts;
create policy "repair parts delete" on public.repair_parts
  for delete to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('maintenance'))));

drop policy if exists "repair parts insert" on public.repair_parts;
create policy "repair parts insert" on public.repair_parts
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('maintenance'))));

drop policy if exists "repair parts select" on public.repair_parts;
create policy "repair parts select" on public.repair_parts
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('maintenance'))));

drop policy if exists "repairs delete" on public.repairs;
create policy "repairs delete" on public.repairs
  for delete to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('maintenance'))));

drop policy if exists "repairs insert" on public.repairs;
create policy "repairs insert" on public.repairs
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('maintenance')) AND (recorded_by = (select auth.uid()))));

drop policy if exists "repairs select" on public.repairs;
create policy "repairs select" on public.repairs
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('maintenance'))));

drop policy if exists "repairs update" on public.repairs;
create policy "repairs update" on public.repairs
  for update to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('maintenance'))))
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('maintenance'))));

drop policy if exists "sick leaves select" on public.sick_leaves;
create policy "sick leaves select" on public.sick_leaves
  for select to authenticated
  using (((NOT (select public.is_platform_admin())) AND organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('hr')) OR organization_id in (select public.module_org_ids('scheduling')) OR organization_id in (select public.module_org_ids('fleet')))));

drop policy if exists "sick leaves write" on public.sick_leaves;
create policy "sick leaves write" on public.sick_leaves
  for all to authenticated
  using (((NOT (select public.is_platform_admin())) AND organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('hr')) OR organization_id in (select public.edit_org_ids('scheduling')))))
  with check (((NOT (select public.is_platform_admin())) AND organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('hr')) OR organization_id in (select public.edit_org_ids('scheduling')))));

drop policy if exists "admins read charges" on public.subscription_charges;
create policy "admins read charges" on public.subscription_charges
  for select to authenticated
  using (organization_id in (select public.admin_org_ids()));

drop policy if exists "admins read subscription events" on public.subscription_events;
create policy "admins read subscription events" on public.subscription_events
  for select to authenticated
  using (organization_id in (select public.admin_org_ids()));

drop policy if exists "members read subscription" on public.subscriptions;
create policy "members read subscription" on public.subscriptions
  for select to authenticated
  using (organization_id in (select public.member_org_ids()));

drop policy if exists "org admins manage telematics connection" on public.telematics_connections;
create policy "org admins manage telematics connection" on public.telematics_connections
  for all to authenticated
  using (organization_id in (select public.admin_org_ids()))
  with check (organization_id in (select public.admin_org_ids()));

drop policy if exists "tours select" on public.tours;
create policy "tours select" on public.tours
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('fleet')) OR organization_id in (select public.module_org_ids('scheduling')))));

drop policy if exists "tours write" on public.tours;
create policy "tours write" on public.tours
  for all to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('fleet')) OR organization_id in (select public.edit_org_ids('scheduling')))))
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('fleet')) OR organization_id in (select public.edit_org_ids('scheduling')))));

drop policy if exists "assignments select" on public.vehicle_assignments;
create policy "assignments select" on public.vehicle_assignments
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('fleet')) OR organization_id in (select public.module_org_ids('scheduling')))));

drop policy if exists "assignments write" on public.vehicle_assignments;
create policy "assignments write" on public.vehicle_assignments
  for all to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('fleet')) OR organization_id in (select public.edit_org_ids('scheduling')))))
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('fleet')) OR organization_id in (select public.edit_org_ids('scheduling')))));

drop policy if exists "damage inspection completions insert" on public.vehicle_damage_inspection_completions;
create policy "damage inspection completions insert" on public.vehicle_damage_inspection_completions
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('inspection')) OR organization_id in (select public.edit_org_ids('fleet')))));

drop policy if exists "damage inspection completions select" on public.vehicle_damage_inspection_completions;
create policy "damage inspection completions select" on public.vehicle_damage_inspection_completions
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('inspection')) OR organization_id in (select public.module_org_ids('fleet')))));

drop policy if exists "damage inspections delete draft" on public.vehicle_damage_inspections;
create policy "damage inspections delete draft" on public.vehicle_damage_inspections
  for delete to authenticated
  using (((status = 'draft'::text) AND organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('inspection')) OR organization_id in (select public.edit_org_ids('fleet')))));

drop policy if exists "damage inspections insert" on public.vehicle_damage_inspections;
create policy "damage inspections insert" on public.vehicle_damage_inspections
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('inspection')) OR organization_id in (select public.edit_org_ids('fleet')))));

drop policy if exists "damage inspections select" on public.vehicle_damage_inspections;
create policy "damage inspections select" on public.vehicle_damage_inspections
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('inspection')) OR organization_id in (select public.module_org_ids('fleet')))));

drop policy if exists "damage inspections update draft" on public.vehicle_damage_inspections;
create policy "damage inspections update draft" on public.vehicle_damage_inspections
  for update to authenticated
  using (((status = 'draft'::text) AND organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('inspection')) OR organization_id in (select public.edit_org_ids('fleet')))))
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('inspection')) OR organization_id in (select public.edit_org_ids('fleet')))));

drop policy if exists "damage marks insert" on public.vehicle_damage_marks;
create policy "damage marks insert" on public.vehicle_damage_marks
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('inspection')) OR organization_id in (select public.edit_org_ids('fleet')))));

drop policy if exists "damage marks select" on public.vehicle_damage_marks;
create policy "damage marks select" on public.vehicle_damage_marks
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('inspection')) OR organization_id in (select public.module_org_ids('fleet')))));

drop policy if exists "damage repair items insert" on public.vehicle_damage_repair_items;
create policy "damage repair items insert" on public.vehicle_damage_repair_items
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('inspection')) OR organization_id in (select public.edit_org_ids('fleet')))));

drop policy if exists "damage repair items select" on public.vehicle_damage_repair_items;
create policy "damage repair items select" on public.vehicle_damage_repair_items
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('inspection')) OR organization_id in (select public.module_org_ids('fleet')))));

drop policy if exists "damage repairs insert" on public.vehicle_damage_repairs;
create policy "damage repairs insert" on public.vehicle_damage_repairs
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('inspection')) OR organization_id in (select public.edit_org_ids('fleet')))));

drop policy if exists "damage repairs select" on public.vehicle_damage_repairs;
create policy "damage repairs select" on public.vehicle_damage_repairs
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('inspection')) OR organization_id in (select public.module_org_ids('fleet')))));

drop policy if exists "report hashes insert" on public.vehicle_damage_report_hashes;
create policy "report hashes insert" on public.vehicle_damage_report_hashes
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('inspection')) OR organization_id in (select public.edit_org_ids('fleet')))));

drop policy if exists "report hashes select" on public.vehicle_damage_report_hashes;
create policy "report hashes select" on public.vehicle_damage_report_hashes
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('inspection')) OR organization_id in (select public.module_org_ids('fleet')))));

drop policy if exists "damage signatures insert" on public.vehicle_damage_signatures;
create policy "damage signatures insert" on public.vehicle_damage_signatures
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('inspection')) OR organization_id in (select public.edit_org_ids('fleet')))));

drop policy if exists "damage signatures select" on public.vehicle_damage_signatures;
create policy "damage signatures select" on public.vehicle_damage_signatures
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('inspection')) OR organization_id in (select public.module_org_ids('fleet')))));

drop policy if exists "vehicle documents select" on public.vehicle_documents;
create policy "vehicle documents select" on public.vehicle_documents
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('fleet')) OR organization_id in (select public.module_org_ids('maintenance')))));

drop policy if exists "vehicle documents write" on public.vehicle_documents;
create policy "vehicle documents write" on public.vehicle_documents
  for all to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('fleet')) OR organization_id in (select public.edit_org_ids('maintenance')))))
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('fleet')) OR organization_id in (select public.edit_org_ids('maintenance')))));

drop policy if exists "handover photos insert" on public.vehicle_handover_photos;
create policy "handover photos insert" on public.vehicle_handover_photos
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('fleet'))));

drop policy if exists "handover photos select" on public.vehicle_handover_photos;
create policy "handover photos select" on public.vehicle_handover_photos
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('fleet'))));

drop policy if exists "handover report hashes insert" on public.vehicle_handover_report_hashes;
create policy "handover report hashes insert" on public.vehicle_handover_report_hashes
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('fleet'))));

drop policy if exists "handover report hashes select" on public.vehicle_handover_report_hashes;
create policy "handover report hashes select" on public.vehicle_handover_report_hashes
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('fleet'))));

drop policy if exists "handover signatures insert" on public.vehicle_handover_signatures;
create policy "handover signatures insert" on public.vehicle_handover_signatures
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('fleet'))));

drop policy if exists "handover signatures select" on public.vehicle_handover_signatures;
create policy "handover signatures select" on public.vehicle_handover_signatures
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('fleet'))));

drop policy if exists "handovers delete draft" on public.vehicle_handovers;
create policy "handovers delete draft" on public.vehicle_handovers
  for delete to authenticated
  using (((status = 'draft'::text) AND organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('fleet'))));

drop policy if exists "handovers insert" on public.vehicle_handovers;
create policy "handovers insert" on public.vehicle_handovers
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('fleet'))));

drop policy if exists "handovers select" on public.vehicle_handovers;
create policy "handovers select" on public.vehicle_handovers
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('fleet'))));

drop policy if exists "handovers update draft" on public.vehicle_handovers;
create policy "handovers update draft" on public.vehicle_handovers
  for update to authenticated
  using (((status = 'draft'::text) AND organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('fleet'))))
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('fleet'))));

drop policy if exists "inspections delete" on public.vehicle_inspections;
create policy "inspections delete" on public.vehicle_inspections
  for delete to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('inspection')) OR organization_id in (select public.edit_org_ids('fleet')))));

drop policy if exists "inspections insert" on public.vehicle_inspections;
create policy "inspections insert" on public.vehicle_inspections
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.edit_org_ids('inspection')) OR organization_id in (select public.edit_org_ids('fleet'))) AND (inspected_by = (select auth.uid()))));

drop policy if exists "inspections select" on public.vehicle_inspections;
create policy "inspections select" on public.vehicle_inspections
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('inspection')) OR organization_id in (select public.module_org_ids('fleet')))));

drop policy if exists "odometer insert" on public.vehicle_odometer_entries;
create policy "odometer insert" on public.vehicle_odometer_entries
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('fleet'))));

drop policy if exists "odometer select" on public.vehicle_odometer_entries;
create policy "odometer select" on public.vehicle_odometer_entries
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('fleet'))));

drop policy if exists "status events insert" on public.vehicle_status_events;
create policy "status events insert" on public.vehicle_status_events
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('fleet'))));

drop policy if exists "status events select" on public.vehicle_status_events;
create policy "status events select" on public.vehicle_status_events
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('fleet'))));

drop policy if exists "vehicle tasks select" on public.vehicle_tasks;
create policy "vehicle tasks select" on public.vehicle_tasks
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('fleet'))));

drop policy if exists "vehicle tasks write" on public.vehicle_tasks;
create policy "vehicle tasks write" on public.vehicle_tasks
  for all to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('fleet'))))
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('fleet'))));

drop policy if exists "org admins delete telematics map" on public.vehicle_telematics_map;
create policy "org admins delete telematics map" on public.vehicle_telematics_map
  for delete to authenticated
  using (organization_id in (select public.admin_org_ids()));

drop policy if exists "org admins insert telematics map" on public.vehicle_telematics_map;
create policy "org admins insert telematics map" on public.vehicle_telematics_map
  for insert to authenticated
  with check (organization_id in (select public.admin_org_ids()));

drop policy if exists "org admins update telematics map" on public.vehicle_telematics_map;
create policy "org admins update telematics map" on public.vehicle_telematics_map
  for update to authenticated
  using (organization_id in (select public.admin_org_ids()))
  with check (organization_id in (select public.admin_org_ids()));

drop policy if exists "org members read telematics map" on public.vehicle_telematics_map;
create policy "org members read telematics map" on public.vehicle_telematics_map
  for select to authenticated
  using (organization_id in (select public.member_org_ids()));

drop policy if exists "vehicles delete" on public.vehicles;
create policy "vehicles delete" on public.vehicles
  for delete to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.admin_org_ids())));

drop policy if exists "vehicles insert" on public.vehicles;
create policy "vehicles insert" on public.vehicles
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('fleet'))));

drop policy if exists "vehicles select" on public.vehicles;
create policy "vehicles select" on public.vehicles
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.module_org_ids('fleet')) OR organization_id in (select public.module_org_ids('fuel')) OR organization_id in (select public.module_org_ids('maintenance')))));

drop policy if exists "vehicles select for compliance" on public.vehicles;
create policy "vehicles select for compliance" on public.vehicles
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.module_org_ids('compliance'))));

drop policy if exists "vehicles update" on public.vehicles;
create policy "vehicles update" on public.vehicles
  for update to authenticated
  using ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('fleet'))))
  with check ((organization_id in (select public.member_org_ids()) AND organization_id in (select public.edit_org_ids('fleet'))));

drop policy if exists "maintenance can insert workshop equipment" on public.workshop_equipment;
create policy "maintenance can insert workshop equipment" on public.workshop_equipment
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.edit_org_ids('maintenance')))));

drop policy if exists "maintenance can read workshop equipment" on public.workshop_equipment;
create policy "maintenance can read workshop equipment" on public.workshop_equipment
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.module_org_ids('maintenance')))));

drop policy if exists "maintenance can update workshop equipment" on public.workshop_equipment;
create policy "maintenance can update workshop equipment" on public.workshop_equipment
  for update to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.edit_org_ids('maintenance')))))
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.edit_org_ids('maintenance')))));

drop policy if exists "maintenance can insert equipment checks" on public.workshop_equipment_checks;
create policy "maintenance can insert equipment checks" on public.workshop_equipment_checks
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.edit_org_ids('maintenance')))));

drop policy if exists "maintenance can read equipment checks" on public.workshop_equipment_checks;
create policy "maintenance can read equipment checks" on public.workshop_equipment_checks
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.module_org_ids('maintenance')))));

drop policy if exists "maintenance can insert workshop items" on public.workshop_items;
create policy "maintenance can insert workshop items" on public.workshop_items
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.edit_org_ids('maintenance')))));

drop policy if exists "maintenance can read workshop items" on public.workshop_items;
create policy "maintenance can read workshop items" on public.workshop_items
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.module_org_ids('maintenance')))));

drop policy if exists "maintenance can update workshop items" on public.workshop_items;
create policy "maintenance can update workshop items" on public.workshop_items
  for update to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.edit_org_ids('maintenance')))))
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.edit_org_ids('maintenance')))));

drop policy if exists "maintenance can insert workshop movements" on public.workshop_movements;
create policy "maintenance can insert workshop movements" on public.workshop_movements
  for insert to authenticated
  with check ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.edit_org_ids('maintenance')))));

drop policy if exists "maintenance can read workshop movements" on public.workshop_movements;
create policy "maintenance can read workshop movements" on public.workshop_movements
  for select to authenticated
  using ((organization_id in (select public.member_org_ids()) AND (organization_id in (select public.admin_org_ids()) OR organization_id in (select public.module_org_ids('maintenance')))));

commit;
