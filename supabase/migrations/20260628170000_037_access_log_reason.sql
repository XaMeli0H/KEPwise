-- Контроль доступа провайдера (DSGVO ст. 28/32): обязательная причина каждого захода
-- + прозрачность для клиента (владелец компании видит, кто и зачем заходил в его данные).

alter table public.platform_access_log add column if not exists reason text;

-- Владелец/админ компании может читать журнал доступа провайдера К СВОЕЙ организации.
drop policy if exists "org admins read provider access to their org" on public.platform_access_log;
create policy "org admins read provider access to their org"
  on public.platform_access_log for select to authenticated
  using (organization_id is not null and public.current_user_is_org_admin(organization_id));
