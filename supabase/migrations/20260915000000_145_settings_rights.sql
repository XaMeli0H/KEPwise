-- 145. Права на разделы настроек (14.09).
--
-- Зачем: каждый рабочий раздел закрыт своим выдаваемым правом, а ВСЕ настройки —
-- одним «админом». Либо человек админ и может всё (включая права всех
-- сотрудников и счёт), либо не видит ни «Ответственных», ни чек-листа приёма.
-- Кадровику, который ведёт приём на работу, приходилось давать полный админ.
--
-- Решение владельца 14.09: отдельное право на каждый раздел, чтобы собственник
-- мог выйти из операционки и раздать всё по людям.
--
-- ВАЖНО, почему это миграция, а не правка экранов. Права в приложении стоят в
-- два слоя: гард на экране и политика в базе. Политики здесь написаны через
-- `admin_org_ids()`. Поменяй только экран — человек с новым правом увидит
-- страницу, нажмёт «сохранить», и база молча вернёт НОЛЬ СТРОК: без ошибки, без
-- объяснения. Это первый пункт в списке тихих отказов AGENTS.md.
--
-- Админ по-прежнему может всё: новый хелпер — это «админ ИЛИ право на модуль»,
-- а не замена админа. Существующие расстановки прав не меняются ничем.
begin;
set local lock_timeout = '5s';

-- Организации, где человек админ ИЛИ имеет право на запись по модулю.
create or replace function public.admin_or_edit_org_ids(p_module text)
returns setof uuid language sql stable security definer set search_path = public as $$
  select public.admin_org_ids()
  union
  select public.edit_org_ids(p_module);
$$;
revoke all on function public.admin_or_edit_org_ids(text) from public, anon;
grant execute on function public.admin_or_edit_org_ids(text) to authenticated;

-- ── Команда и права ─────────────────────────────────────────────────────────
-- Право `team` даёт управление людьми. Оно НЕ даёт выдавать админ-область и не
-- даёт выдать больше, чем есть у самого выдающего, — это проверяет server
-- action (`team.ts`), потому что «не больше, чем у меня» база не знает.
drop policy if exists "admins can manage org members" on public.organization_members;
create policy "admins can manage org members" on public.organization_members
  for all to authenticated
  using (organization_id in (select public.admin_or_edit_org_ids('team')))
  with check (organization_id in (select public.admin_or_edit_org_ids('team')));

-- ── Ответственные ───────────────────────────────────────────────────────────
drop policy if exists "admins can manage responsibilities" on public.org_responsibilities;
create policy "admins can manage responsibilities" on public.org_responsibilities
  for all to authenticated
  using (organization_id in (select public.admin_or_edit_org_ids('responsibilities')))
  with check (organization_id in (select public.admin_or_edit_org_ids('responsibilities')));

-- ── Чек-лист приёма ─────────────────────────────────────────────────────────
drop policy if exists "onboarding_items write" on public.onboarding_items;
create policy "onboarding_items write" on public.onboarding_items
  for all to authenticated
  using (organization_id in (select public.admin_or_edit_org_ids('onboarding')))
  with check (organization_id in (select public.admin_or_edit_org_ids('onboarding')));

-- ── Телематика ──────────────────────────────────────────────────────────────
drop policy if exists "org admins manage telematics connection" on public.telematics_connections;
create policy "org admins manage telematics connection" on public.telematics_connections
  for all to authenticated
  using (organization_id in (select public.admin_or_edit_org_ids('telematics')))
  with check (organization_id in (select public.admin_or_edit_org_ids('telematics')));

drop policy if exists "org admins update telematics map" on public.vehicle_telematics_map;
create policy "org admins update telematics map" on public.vehicle_telematics_map
  for update to authenticated
  using (organization_id in (select public.admin_or_edit_org_ids('telematics')))
  with check (organization_id in (select public.admin_or_edit_org_ids('telematics')));

-- ── Настройки компании и локации ────────────────────────────────────────────
-- Одна таблица, два раздела: имя и настройки фирмы правят под правом `org`,
-- список площадок — под `depots`. Политика пускает любое из двух: разделить их
-- на уровне строк нельзя, обе правят ту же строку организации.
drop policy if exists "admins can update their organizations" on public.organizations;
create policy "admins can update their organizations" on public.organizations
  for update to authenticated
  using (
    id in (select public.admin_or_edit_org_ids('org'))
    or id in (select public.edit_org_ids('depots'))
  )
  with check (
    id in (select public.admin_or_edit_org_ids('org'))
    or id in (select public.edit_org_ids('depots'))
  );

commit;
