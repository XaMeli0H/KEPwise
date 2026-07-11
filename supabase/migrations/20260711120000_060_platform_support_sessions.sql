-- 060: «Режим поддержки» платформенного админа. Наблюдатель = только чтение;
-- запись в чужую орг — лишь при активной сессии поддержки (причина + TTL 60 мин).
-- Двухслойная защита: этот же факт проверяют и хелперы RLS, и код приложения.

begin;

create table if not exists public.platform_support_sessions (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references auth.users (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  reason text not null check (btrim(reason) <> ''),
  started_at timestamptz not null default now(),
  -- TTL на слое БД: экшен может не передавать expires_at — БД сама ставит 60 минут,
  -- а check не даёт клиентским часам раздуть срок.
  expires_at timestamptz not null default (now() + interval '60 minutes'),
  ended_at timestamptz,
  check (expires_at > started_at and expires_at <= started_at + interval '60 minutes')
);
create index if not exists platform_support_sessions_active_idx
  on public.platform_support_sessions (admin_user_id, organization_id, expires_at desc);

-- Append-only-гард: единственный разрешённый update — досрочное завершение
-- (ended_at NULL → NOT NULL) при неизменности всех остальных колонок.
create or replace function public.platform_support_sessions_append_only()
returns trigger
language plpgsql
as $$
begin
  if old.ended_at is null and new.ended_at is not null
    and new.id = old.id
    and new.admin_user_id = old.admin_user_id
    and new.organization_id = old.organization_id
    and new.reason = old.reason
    and new.started_at = old.started_at
    and new.expires_at = old.expires_at
  then
    return new;
  end if;
  raise exception 'platform_support_sessions is append-only';
end;
$$;

create trigger platform_support_sessions_append_only
before update on public.platform_support_sessions
for each row execute function public.platform_support_sessions_append_only();

alter table public.platform_support_sessions enable row level security;
create policy "platform admin reads own support sessions"
  on public.platform_support_sessions for select to authenticated
  using (public.is_platform_admin() and admin_user_id = auth.uid());
create policy "platform admin starts own support sessions"
  on public.platform_support_sessions for insert to authenticated
  with check (public.is_platform_admin() and admin_user_id = auth.uid());
create policy "platform admin ends own support sessions"
  on public.platform_support_sessions for update to authenticated
  using (public.is_platform_admin() and admin_user_id = auth.uid())
  with check (public.is_platform_admin() and admin_user_id = auth.uid());

-- Активная сессия поддержки текущего пользователя для организации.
create or replace function public.has_active_support_session(p_org_id uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (
    select 1 from public.platform_support_sessions s
    where s.admin_user_id = auth.uid()
      and s.organization_id = p_org_id
      and s.ended_at is null
      and s.expires_at > now()
  );
$fn$;
grant execute on function public.has_active_support_session(uuid) to authenticated;

-- Членство БЕЗ платформенного байпаса: для self-service политик (уведомления,
-- фидбек, аудит), где платформенный админ-наблюдатель писать не должен.
create or replace function public.current_user_is_active_member_direct(p_org_id uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = p_org_id and m.user_id = auth.uid() and m.is_active
  );
$fn$;
grant execute on function public.current_user_is_active_member_direct(uuid) to authenticated;

-- Хелперы ЗАПИСИ: платформенный админ проходит только при активной поддержке.
-- Ветка членства не меняется (в своей орг права по членству).
create or replace function public.current_user_is_org_admin(p_org_id uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select (public.is_platform_admin() and public.has_active_support_session(p_org_id))
    or exists (
      select 1 from public.organization_members m
      where m.organization_id = p_org_id and m.user_id = auth.uid() and m.is_active
        and (m.is_owner or (m.module_access ->> $$admin$$) = $$edit$$)
    );
$fn$;

create or replace function public.current_user_can_edit_module(p_org_id uuid, p_module text)
returns boolean language sql stable security definer set search_path = public as $fn$
  select (public.is_platform_admin() and public.has_active_support_session(p_org_id))
    or exists (
      select 1 from public.organization_members m
      where m.organization_id = p_org_id and m.user_id = auth.uid() and m.is_active
        and (
          m.is_owner
          or (m.module_access ->> $$admin$$) = $$edit$$
          or (m.module_access ->> p_module) = $$edit$$
        )
    );
$fn$;

-- Self-service write-политики, гейтившиеся только читающим current_user_is_active_member
-- (в нём остался безусловный байпас): пересоздаём без байпаса наблюдателя.
-- Реальный член организации ничего не теряет; платформенный админ пишет
-- только при активной сессии поддержки. Остальные конъюнкты — дословно.

-- notifications (005): члены отмечают уведомления прочитанными.
drop policy if exists "members can update notifications" on public.notifications;
create policy "members can update notifications"
  on public.notifications for update
  to authenticated
  using (public.current_user_is_active_member_direct(organization_id)
    or (public.is_platform_admin() and public.has_active_support_session(organization_id)))
  with check (public.current_user_is_active_member_direct(organization_id)
    or (public.is_platform_admin() and public.has_active_support_session(organization_id)));

-- audit_log (007): append-only, только от своего имени.
drop policy if exists "members can append audit log" on public.audit_log;
create policy "members can append audit log"
  on public.audit_log for insert
  to authenticated
  with check (
    (public.current_user_is_active_member_direct(organization_id)
      or (public.is_platform_admin() and public.has_active_support_session(organization_id)))
    and actor_id = auth.uid()
  );

-- feedback_messages (039): фидбек только от своего имени.
drop policy if exists "submit feedback" on public.feedback_messages;
create policy "submit feedback" on public.feedback_messages for insert to authenticated
  with check (
    (public.current_user_is_active_member_direct(organization_id)
      or (public.is_platform_admin() and public.has_active_support_session(organization_id)))
    and user_id = auth.uid()
  );

-- ai_feedback (054): append-only обучающая история.
drop policy if exists "ai feedback insert" on public.ai_feedback;
create policy "ai feedback insert" on public.ai_feedback for insert to authenticated
  with check (public.current_user_is_active_member_direct(organization_id)
    or (public.is_platform_admin() and public.has_active_support_session(organization_id)));

-- storage.objects: политики загрузки тоже гейтились голым is_active_member —
-- закрываем байпас наблюдателя тем же условием. bucket_id/try_cast_uuid — дословно.

-- (008) бакеты vehicle-photos / damage-photos / documents / invoices.
drop policy if exists "org members upload their files" on storage.objects;
create policy "org members upload their files"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id in ('vehicle-photos', 'damage-photos', 'documents', 'invoices')
    and (
      public.current_user_is_active_member_direct(
        public.try_cast_uuid((storage.foldername(name))[1])
      )
      or (public.is_platform_admin() and public.has_active_support_session(
        public.try_cast_uuid((storage.foldername(name))[1])
      ))
    )
  );

-- (044) бакет signatures.
drop policy if exists "org members upload signatures" on storage.objects;
create policy "org members upload signatures"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'signatures'
    and (
      public.current_user_is_active_member_direct(
        public.try_cast_uuid((storage.foldername(name))[1])
      )
      or (public.is_platform_admin() and public.has_active_support_session(
        public.try_cast_uuid((storage.foldername(name))[1])
      ))
    )
  );

-- (046) бакет reports.
drop policy if exists "org members upload reports" on storage.objects;
create policy "org members upload reports"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'reports'
    and (
      public.current_user_is_active_member_direct(
        public.try_cast_uuid((storage.foldername(name))[1])
      )
      or (public.is_platform_admin() and public.has_active_support_session(
        public.try_cast_uuid((storage.foldername(name))[1])
      ))
    )
  );

commit;
