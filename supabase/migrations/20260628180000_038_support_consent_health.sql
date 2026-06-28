-- (2) Доступ провайдера «по согласию»: по умолчанию ВЫКЛЮЧЕН. Клиент включает сам через
-- «Обратиться в поддержку» + согласие на обработку данных; затем может выключить.
alter table public.organizations
  add column if not exists support_access_enabled boolean not null default false;
-- Момент данного согласия (доказательство для DSGVO).
alter table public.organizations
  add column if not exists support_consent_at timestamptz;

-- (3) Минимизация особо чувствительных данных (ст. 9 DSGVO): провайдер (платформенный админ)
-- НЕ имеет доступа к больничным/данным о здоровье — только реальные сотрудники компании.
drop policy if exists "sick leaves select" on public.sick_leaves;
create policy "sick leaves select" on public.sick_leaves for select to authenticated
  using (
    not public.is_platform_admin()
    and public.current_user_is_active_member(organization_id)
    and (
      public.current_user_has_module(organization_id, $$hr$$)
      or public.current_user_has_module(organization_id, $$scheduling$$)
      or public.current_user_has_module(organization_id, $$fleet$$)
    )
  );

drop policy if exists "sick leaves write" on public.sick_leaves;
create policy "sick leaves write" on public.sick_leaves for all to authenticated
  using (
    not public.is_platform_admin()
    and public.current_user_is_active_member(organization_id)
    and (
      public.current_user_can_edit_module(organization_id, $$hr$$)
      or public.current_user_can_edit_module(organization_id, $$scheduling$$)
    )
  )
  with check (
    not public.is_platform_admin()
    and public.current_user_is_active_member(organization_id)
    and (
      public.current_user_can_edit_module(organization_id, $$hr$$)
      or public.current_user_can_edit_module(organization_id, $$scheduling$$)
    )
  );
