-- 153: годовой инструктаж (Jahresunterweisung) с подписью каждого сотрудника.
-- § 12 ArbSchG (в рабочее время, привязан к рабочему месту), § 4 DGUV Vorschrift 1
-- (минимум раз в год, документируется, «раздать документы недостаточно»),
-- § 14 Abs. 2 GefStoffV (устно + подтверждение), § 29 Abs. 2 JArbSchG (полгода до 18).
-- Подписи — улика: append-only, правятся только до закрытия и только через 'voided'.

create table public.staff_briefings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  category text not null check (category in
    ('arbeitsschutz','datenschutz','fahrer_uvv','ladungssicherung','brandschutz','gefahrstoffe')),
  title text not null check (length(btrim(title)) > 0),
  content_summary text not null default '',
  briefing_date date not null,
  duration_minutes integer not null check (duration_minutes between 1 and 600),
  instructor_name text not null check (length(btrim(instructor_name)) > 0),
  instructor_role text not null default '',
  job_roles text[] not null check (array_length(job_roles, 1) >= 1),
  material_path text,
  material_name text,
  delivery_mode text check (delivery_mode in ('praesenz','video_live','material_plus_gespraech')),
  comprehension_checked boolean not null default false,
  comprehension_note text not null default '',
  questions_logged boolean not null default false,
  status text not null default 'draft' check (status in ('draft','closed','annulled')),
  closed_at timestamptz,
  annulled_at timestamptz,
  annulled_by uuid references auth.users (id) on delete set null,
  annul_reason text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint staff_briefings_annul_reason check (
    status <> 'annulled' or length(btrim(coalesce(annul_reason, ''))) > 0)
);
create index staff_briefings_org_idx on public.staff_briefings (organization_id);
create index staff_briefings_org_date_idx on public.staff_briefings (organization_id, briefing_date desc);
create index staff_briefings_org_cat_idx on public.staff_briefings (organization_id, category, briefing_date desc);

create table public.staff_briefing_participants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  briefing_id uuid not null references public.staff_briefings (id) on delete cascade,
  employee_id uuid not null references public.employees (id) on delete restrict,
  job_role text not null,
  status text not null default 'pending'
    check (status in ('pending','signed','paper','absent','voided')),
  signer_name text,
  signature_path text,
  confirm_locale text check (confirm_locale in ('de','ru','ro','en','tr','pl')),
  cycle_months integer not null default 12 check (cycle_months in (6, 12)),
  absent_reason text,
  void_reason text,
  signed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint staff_briefing_participants_void_reason check (
    status <> 'voided' or length(btrim(coalesce(void_reason, ''))) > 0),
  constraint staff_briefing_participants_signed check (
    status not in ('signed','paper') or (signature_path is not null and signed_at is not null))
);
-- Живая строка на человека одна; отменённые подписи остаются рядом как след правки.
create unique index staff_briefing_participants_alive_idx
  on public.staff_briefing_participants (briefing_id, employee_id)
  where status <> 'voided';
create index staff_briefing_participants_org_idx on public.staff_briefing_participants (organization_id);
create index staff_briefing_participants_briefing_idx on public.staff_briefing_participants (briefing_id);
create index staff_briefing_participants_employee_idx
  on public.staff_briefing_participants (organization_id, employee_id, created_at desc);

create trigger staff_briefings_set_updated_at
  before update on public.staff_briefings
  for each row execute function public.set_updated_at();

-- Страж 1: закрытая запись неизменяема, кроме догрузки материала и аннулирования.
create or replace function public.staff_briefings_guard()
returns trigger language plpgsql as $$
declare
  pending_count integer;
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'briefing_closed_immutable' using errcode = '42501';
    end if;
    return old;
  end if;

  if old.status = 'annulled' then
    raise exception 'briefing_closed_immutable' using errcode = '42501';
  end if;

  if old.status = 'closed' then
    if new.status = 'annulled' then
      return new;
    end if;
    if (new.category, new.title, new.content_summary, new.briefing_date, new.duration_minutes,
        new.instructor_name, new.instructor_role, new.job_roles, new.delivery_mode,
        new.comprehension_checked, new.questions_logged, new.status)
       is distinct from
       (old.category, old.title, old.content_summary, old.briefing_date, old.duration_minutes,
        old.instructor_name, old.instructor_role, old.job_roles, old.delivery_mode,
        old.comprehension_checked, old.questions_logged, old.status) then
      raise exception 'briefing_closed_immutable' using errcode = '42501';
    end if;
    return new;
  end if;

  -- Страж 3: шлагбаум закрытия.
  if old.status = 'draft' and new.status = 'closed' then
    if new.delivery_mode is null then
      raise exception 'briefing_proof_incomplete' using errcode = '23514';
    end if;
    if new.category = 'gefahrstoffe' and new.delivery_mode <> 'praesenz' then
      raise exception 'briefing_oral_required' using errcode = '23514';
    end if;
    if new.delivery_mode <> 'praesenz'
       and not (new.comprehension_checked and new.questions_logged) then
      raise exception 'briefing_proof_incomplete' using errcode = '23514';
    end if;
    select count(*) into pending_count
      from public.staff_briefing_participants
     where briefing_id = new.id and status = 'pending';
    if pending_count > 0 then
      raise exception 'briefing_participants_pending' using errcode = '23514';
    end if;
    if not exists (select 1 from public.staff_briefing_participants
                    where briefing_id = new.id and status <> 'voided') then
      raise exception 'briefing_no_participants' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

create trigger staff_briefings_guard_trg
  before update or delete on public.staff_briefings
  for each row execute function public.staff_briefings_guard();

-- Страж 2: подпись — улика.
create or replace function public.staff_briefing_participants_guard()
returns trigger language plpgsql as $$
declare
  parent_status text;
begin
  select status into parent_status from public.staff_briefings
   where id = coalesce(new.briefing_id, old.briefing_id);

  if tg_op = 'DELETE' then
    if old.status in ('signed','paper','voided') then
      raise exception 'briefing_signature_immutable' using errcode = '42501';
    end if;
    return old;
  end if;

  if parent_status <> 'draft' then
    raise exception 'briefing_closed_immutable' using errcode = '42501';
  end if;

  if old.status in ('signed','paper') and new.status not in ('voided', old.status) then
    raise exception 'briefing_signature_immutable' using errcode = '42501';
  end if;
  if old.status in ('signed','paper') and new.status = old.status
     and (new.signature_path, new.signed_at, new.signer_name)
         is distinct from (old.signature_path, old.signed_at, old.signer_name) then
    raise exception 'briefing_signature_immutable' using errcode = '42501';
  end if;
  if old.status = 'voided' and new.status <> 'pending' then
    raise exception 'briefing_signature_immutable' using errcode = '42501';
  end if;

  return new;
end;
$$;

create trigger staff_briefing_participants_guard_trg
  before update or delete on public.staff_briefing_participants
  for each row execute function public.staff_briefing_participants_guard();

alter table public.staff_briefings enable row level security;
alter table public.staff_briefing_participants enable row level security;

grant select, insert, update, delete on public.staff_briefings to authenticated;
grant select, insert, update, delete on public.staff_briefing_participants to authenticated;

create policy "staff briefings select" on public.staff_briefings
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('compliance')));

create policy "staff briefings write" on public.staff_briefings
  for all to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('compliance')))
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('compliance')));

create policy "staff briefing participants select" on public.staff_briefing_participants
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.module_org_ids('compliance')));

create policy "staff briefing participants write" on public.staff_briefing_participants
  for all to authenticated
  using (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('compliance')))
  with check (organization_id in (select public.member_org_ids())
     and organization_id in (select public.edit_org_ids('compliance')));
