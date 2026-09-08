-- 083: политики ЗАПИСИ мастерской и топливных карт — на current_user_can_edit_module.
--
-- Правило проекта: чтение гейтится current_user_has_module, запись —
-- current_user_can_edit_module. Миграции 079 и 080 отступили от него: у insert
-- и update там стоял has_module. Две дыры разом:
--
-- 1) has_module истинна и при уровне «только просмотр» — участник с правом
--    просмотра мастерской или карт мог писать в эти таблицы напрямую через
--    PostgREST. Приложение его не пускало, база пускала.
-- 2) has_module содержит безусловный байпас платформенного админа (миграция
--    034), а can_edit_module требует активной сессии поддержки (миграция 060).
--    То есть оператор платформы, вошедший в чужую организацию, мог писать в
--    склад и карты без причины, без TTL 60 минут и без записи в журнал.
--
-- Второе становится штатным путём после 082 (доступ поддержки включён по
-- умолчанию), поэтому чиним до неё.
--
-- Правам обычных сотрудников миграция ничего не убавляет: для записи человек и
-- так обязан иметь уровень «редактирование», просто теперь это проверяет и БД.
-- Политики чтения не трогаем — там has_module уместна.

begin;

-- ── Мастерская: склад ──────────────────────────────────────────────────────
drop policy if exists "maintenance can insert workshop items" on public.workshop_items;
create policy "maintenance can insert workshop items"
  on public.workshop_items for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_can_edit_module(organization_id, 'maintenance'))
  );

drop policy if exists "maintenance can update workshop items" on public.workshop_items;
create policy "maintenance can update workshop items"
  on public.workshop_items for update to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_can_edit_module(organization_id, 'maintenance'))
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_can_edit_module(organization_id, 'maintenance'))
  );

-- ── Мастерская: журнал движений (append-only, только insert) ───────────────
drop policy if exists "maintenance can insert workshop movements" on public.workshop_movements;
create policy "maintenance can insert workshop movements"
  on public.workshop_movements for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_can_edit_module(organization_id, 'maintenance'))
  );

-- ── Мастерская: оборудование ───────────────────────────────────────────────
drop policy if exists "maintenance can insert workshop equipment" on public.workshop_equipment;
create policy "maintenance can insert workshop equipment"
  on public.workshop_equipment for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_can_edit_module(organization_id, 'maintenance'))
  );

drop policy if exists "maintenance can update workshop equipment" on public.workshop_equipment;
create policy "maintenance can update workshop equipment"
  on public.workshop_equipment for update to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_can_edit_module(organization_id, 'maintenance'))
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_can_edit_module(organization_id, 'maintenance'))
  );

-- ── Мастерская: журнал проверок UVV (append-only, только insert) ───────────
drop policy if exists "maintenance can insert equipment checks" on public.workshop_equipment_checks;
create policy "maintenance can insert equipment checks"
  on public.workshop_equipment_checks for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_can_edit_module(organization_id, 'maintenance'))
  );

-- ── Топливные карты ────────────────────────────────────────────────────────
drop policy if exists "fuel can insert cards" on public.fuel_cards;
create policy "fuel can insert cards"
  on public.fuel_cards for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_can_edit_module(organization_id, 'fuel'))
  );

drop policy if exists "fuel can update cards" on public.fuel_cards;
create policy "fuel can update cards"
  on public.fuel_cards for update to authenticated
  using (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_can_edit_module(organization_id, 'fuel'))
  )
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_can_edit_module(organization_id, 'fuel'))
  );

-- ── Передачи карт (append-only, только insert) ─────────────────────────────
drop policy if exists "fuel can insert card handovers" on public.fuel_card_handovers;
create policy "fuel can insert card handovers"
  on public.fuel_card_handovers for insert to authenticated
  with check (
    public.current_user_is_active_member(organization_id)
    and (public.current_user_is_org_admin(organization_id)
      or public.current_user_can_edit_module(organization_id, 'fuel'))
  );

commit;
