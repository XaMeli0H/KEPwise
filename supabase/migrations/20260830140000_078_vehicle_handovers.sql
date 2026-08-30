-- Формальная передача автомобиля от одного водителя другому (Fahrzeugübergabe).
-- Доказательная сила — как у vehicle_damage_inspections (042/044): submitted
-- неизменяем, подписи append-only в приватном Storage.

-- to_employee_id NULL = возврат на базу (никто не принимает); from_employee_id
-- NULL = машина шла со свободного пула. Хотя бы одна сторона обязана быть
-- задана — иначе это не передача, а бессмысленная запись.
create table public.vehicle_handovers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  from_employee_id uuid references public.employees (id) on delete set null,
  to_employee_id uuid references public.employees (id) on delete restrict,
  odometer_km integer not null check (odometer_km >= 0),
  note text,
  reason text not null default 'reassignment'
    check (reason in ('breakdown', 'accident', 'scheduled', 'reassignment', 'archive_replacement', 'other')),
  -- Свой текст причины при reason='other'.
  reason_note text,
  status text not null default 'draft' check (status in ('draft', 'submitted')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  constraint vehicle_handovers_from_or_to check (from_employee_id is not null or to_employee_id is not null)
);
create index vehicle_handovers_org_idx on public.vehicle_handovers (organization_id);
create index vehicle_handovers_vehicle_idx on public.vehicle_handovers (vehicle_id);

-- Подписи (append-only), путь в бакете signatures: "<org_id>/handover/<id>/<role>.png"
create table public.vehicle_handover_signatures (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  handover_id uuid not null references public.vehicle_handovers (id) on delete cascade,
  role text not null check (role in ('driver_from', 'driver_to')),
  signer_employee_id uuid references public.employees (id) on delete set null,
  signer_name text not null,
  signature_path text not null,
  signed_at timestamptz not null default now(),
  unique (handover_id, role)
);
create index vehicle_handover_signatures_org_idx on public.vehicle_handover_signatures (organization_id);
create index vehicle_handover_signatures_handover_idx on public.vehicle_handover_signatures (handover_id);

-- Хэш-журнал отчётов (append-only), по образцу vehicle_damage_report_hashes (046).
create table public.vehicle_handover_report_hashes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  handover_id uuid not null references public.vehicle_handovers (id) on delete cascade,
  report_html_sha256 text not null,
  created_at timestamptz not null default now()
);
create index vehicle_handover_report_hashes_org_idx on public.vehicle_handover_report_hashes (organization_id);

-- Свободные фото акта, не привязанные к конкретной метке повреждения (append-only).
-- Файлы лежат в приватном бакете damage-photos, путь "<org_id>/handover/<id>/<n>.jpg".
create table public.vehicle_handover_photos (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  handover_id uuid not null references public.vehicle_handovers (id) on delete cascade,
  photo_path text not null,
  note text,
  created_at timestamptz not null default now()
);
create index vehicle_handover_photos_org_idx on public.vehicle_handover_photos (organization_id);
create index vehicle_handover_photos_handover_idx on public.vehicle_handover_photos (handover_id);

alter table public.vehicle_handovers enable row level security;
alter table public.vehicle_handover_signatures enable row level security;
alter table public.vehicle_handover_report_hashes enable row level security;
alter table public.vehicle_handover_photos enable row level security;

-- draft мутабелен (insert/update/delete), submitted — только select. По образцу 044.
-- SELECT и запись гейтятся через модуль fleet (образцы 042, 044, 046): доступ
-- "только просмотр" не даёт создавать/менять юридически значимые записи, а
-- люди без доступа к fleet вообще не видят чужие акты передачи.
create policy "handovers select" on public.vehicle_handovers for select to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_has_module(organization_id, 'fleet'));
create policy "handovers insert" on public.vehicle_handovers for insert to authenticated
  with check (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, 'fleet'));
-- with check намеренно БЕЗ status='draft': это условие для НОВОЙ строки после
-- апдейта, а submit как раз переводит draft -> submitted. Без явного with
-- check Postgres переиспользовал бы using и для новой строки, и flip в
-- submitted сам себя блокировал бы (как было исправлено в 044).
create policy "handovers update draft" on public.vehicle_handovers for update to authenticated
  using (status = 'draft' and public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, 'fleet'))
  with check (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, 'fleet'));
create policy "handovers delete draft" on public.vehicle_handovers for delete to authenticated
  using (status = 'draft' and public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, 'fleet'));

create policy "handover signatures select" on public.vehicle_handover_signatures for select to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_has_module(organization_id, 'fleet'));
create policy "handover signatures insert" on public.vehicle_handover_signatures for insert to authenticated
  with check (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, 'fleet'));
-- update/delete отсутствуют — append-only.

create policy "handover report hashes select" on public.vehicle_handover_report_hashes for select to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_has_module(organization_id, 'fleet'));
create policy "handover report hashes insert" on public.vehicle_handover_report_hashes for insert to authenticated
  with check (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, 'fleet'));
-- update/delete отсутствуют — append-only.

create policy "handover photos select" on public.vehicle_handover_photos for select to authenticated
  using (public.current_user_is_active_member(organization_id)
    and public.current_user_has_module(organization_id, 'fleet'));
create policy "handover photos insert" on public.vehicle_handover_photos for insert to authenticated
  with check (public.current_user_is_active_member(organization_id)
    and public.current_user_can_edit_module(organization_id, 'fleet'));
-- update/delete отсутствуют — append-only.

-- Третье значение source для одометра: показание, подтверждённое подписями
-- обеих сторон при передаче — не то же самое, что "вписано на глаз" (manual).
alter table public.vehicle_odometer_entries
  drop constraint vehicle_odometer_entries_source_check;
alter table public.vehicle_odometer_entries
  add constraint vehicle_odometer_entries_source_check
  check (source in ('manual', 'telematics', 'handover'));
