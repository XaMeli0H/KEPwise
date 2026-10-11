-- supabase/migrations/20261012101000_246_workshop_company_wide.sql
-- 246. Мастерская: чистка данных, склад и оборудование — на фирме (модуль 'maintenance').
--
-- Зачем: склад запчастей и оборудование жили на локации (organization_id), и у фирмы с
-- депо получалось несколько «мастерских», хотя мастерская у неё одна. Мастер с правом
-- в одном депо не видел склада, с которого работает. Первая из четырёх миграций (246–249)
-- спека docs/superpowers/specs/2026-10-11-workshop-company-repairs-design.md.
--
-- Решения владельца (11.10):
--   1.  Мастерская одна на фирму, по локациям не разбиваем. Строки четырёх таблиц лежат
--       на головной организации (company_id, parent_id is null) — как регламент ТО (143).
--   11. Существующие данные мастерской удаляются: ремонты с запчастями, склад с
--       движениями, оборудование с проверками. Идёт внутренний тест, хранить нечего;
--       переносить строки локаций на фирму значило бы склеивать остатки разных депо.
--   14. Точки отсчёта регламента (vehicle_service_points) остаются, только отвязываются
--       от удалённых ремонтов.
--
-- Что меняется:
--   * organization_id → company_id в workshop_items, workshop_movements,
--     workshop_equipment, workshop_equipment_checks; индексы с company_id первым.
--   * workshop_movements: vehicle_id уходит (расход на машину теперь идёт через запчасть
--     ремонта); появляются repair_part_id (внешний ключ на repair_parts ставит 247, когда
--     пересоздаст ремонты) и reason — обязателен у расхода без записи о работе.
--   * Право одно: «Мастерская» в любой организации фирмы = вся мастерская фирмы
--     (module_company_ids / edit_company_ids, 143). Журналам возвращена проверка автора
--     recorded_by = verified_uid() — она была в 079 и потерялась в 083.
--   * Стражи zzz_org_change_guard (194) с четырёх таблиц сняты: колонки organization_id
--     больше нет. Их место занимает workshop_company_integrity — он строже: company_id
--     не меняет никто, включая служебную роль (у 194 запрет только для клиента).
--   * Вью ai.stock и ai.equipment удалены: они читают organization_id. Пересоздаёт их 249
--     (там же срок UVV считается от последней пройденной проверки). До 249 ассистент на
--     вопросы про склад и оборудование не отвечает.
--
-- Отвергнуто: оставить organization_id и добавить company_id рядом (как у инвентаря, 240) —
-- у склада нет «места в локации», вторая колонка только давала бы два ответа на вопрос
-- «чьё это».
--
-- Статусы машин миграция не трогает (спек 4.7): машины в «Сломана» / «В ремонте»
-- после чистки возвращают на базу вручную.
-- Повторный запуск запрещён стражем в начале: он снова удалил бы уже новые данные.
-- Модуль доступа: 'maintenance'.

begin;

-- ── 0. Страж повторного запуска ──────────────────────────────────────────────
do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'workshop_items' and column_name = 'company_id'
  ) then
    raise exception 'migration_246_already_applied'
      using detail = 'workshop_items.company_id уже есть: повторный запуск удалил бы данные мастерской.';
  end if;
end $$;

-- ── 1. Чистка (решение 11) ───────────────────────────────────────────────────
-- Порядок — от детей к родителям. Удаляющих стражей на этих таблицах нет, а
-- zzz_org_change_guard (194) срабатывает только на UPDATE organization_id — флаг не нужен.
delete from public.repair_parts;
delete from public.repairs;
delete from public.workshop_movements;
delete from public.workshop_items;
delete from public.workshop_equipment_checks;
delete from public.workshop_equipment;

-- Решение 14: точки регламента остаются. Внешний ключ (on delete set null) уже обнулил
-- ссылки при удалении ремонтов; строка ниже — явная запись решения и страховка.
update public.vehicle_service_points set set_by_repair_id = null where set_by_repair_id is not null;

-- ── 2. Зависимости от organization_id ────────────────────────────────────────
-- Вью ассистента (105) читают organization_id — пересоздаёт 249.
drop view if exists ai.stock;
drop view if exists ai.equipment;

-- Стражи 194: условие WHEN ссылается на organization_id.
drop trigger if exists zzz_org_change_guard on public.workshop_items;
drop trigger if exists zzz_org_change_guard on public.workshop_movements;
drop trigger if exists zzz_org_change_guard on public.workshop_equipment;
drop trigger if exists zzz_org_change_guard on public.workshop_equipment_checks;

-- Политики 079/083/116 — все ссылаются на organization_id; новые — в разделе 5.
drop policy if exists "maintenance can read workshop items" on public.workshop_items;
drop policy if exists "maintenance can insert workshop items" on public.workshop_items;
drop policy if exists "maintenance can update workshop items" on public.workshop_items;
drop policy if exists "maintenance can read workshop movements" on public.workshop_movements;
drop policy if exists "maintenance can insert workshop movements" on public.workshop_movements;
drop policy if exists "maintenance can read workshop equipment" on public.workshop_equipment;
drop policy if exists "maintenance can insert workshop equipment" on public.workshop_equipment;
drop policy if exists "maintenance can update workshop equipment" on public.workshop_equipment;
drop policy if exists "maintenance can read equipment checks" on public.workshop_equipment_checks;
drop policy if exists "maintenance can insert equipment checks" on public.workshop_equipment_checks;

drop index if exists public.workshop_items_org_idx;
drop index if exists public.workshop_movements_org_item_idx;
drop index if exists public.workshop_equipment_org_idx;
drop index if exists public.workshop_equipment_checks_org_eq_idx;

-- ── 3. Колонки ───────────────────────────────────────────────────────────────
-- Таблицы пусты, поэтому not null ставится сразу, без заполнения.
alter table public.workshop_items
  drop column organization_id,
  add column company_id uuid not null references public.organizations (id) on delete cascade;

alter table public.workshop_movements
  drop column organization_id,
  drop column vehicle_id,
  add column company_id uuid not null references public.organizations (id) on delete cascade,
  -- Запчасть ремонта, по которой прошло списание или возврат. Внешний ключ на
  -- repair_parts добавляет 247, когда пересоздаёт схему ремонтов.
  add column repair_part_id uuid,
  add column reason text not null default '',
  -- Расход без записи о работе обязан объяснить, куда ушла запчасть.
  add constraint workshop_movements_free_out_reason_check
    check (kind <> 'out' or repair_part_id is not null or btrim(reason) <> '');

alter table public.workshop_equipment
  drop column organization_id,
  add column company_id uuid not null references public.organizations (id) on delete cascade;

alter table public.workshop_equipment_checks
  drop column organization_id,
  add column company_id uuid not null references public.organizations (id) on delete cascade;

comment on column public.workshop_items.company_id is
  'Фирма-владелец склада (246): головная организация, parent_id is null. Неизменяем.';
comment on column public.workshop_items.compatible_models is
  'Совместимость (246): [{"make","model","make_key","model_key","year_from"?,"year_to"?}]; ключи — нормализованные марка и модель для сверки с машиной, годы необязательны. Пустой массив = подходит всем.';
comment on column public.workshop_movements.company_id is
  'Фирма-владелец склада (246): та же, что у позиции item_id. Неизменяем.';
comment on column public.workshop_movements.repair_part_id is
  'Запчасть ремонта, по которой прошло движение (246; внешний ключ — 247). null = приход или расход без записи о работе.';
comment on column public.workshop_movements.reason is
  'Причина расхода без записи о работе (246): обязательна при kind = out и repair_part_id is null.';
comment on column public.workshop_equipment.company_id is
  'Фирма-владелец оборудования (246): головная организация. Неизменяем.';
comment on column public.workshop_equipment_checks.company_id is
  'Фирма-владелец оборудования (246): та же, что у предмета equipment_id. Неизменяем.';

create index workshop_items_company_idx
  on public.workshop_items (company_id, archived_at, category);
create index workshop_movements_company_item_idx
  on public.workshop_movements (company_id, item_id, occurred_on desc);
create index workshop_equipment_company_idx
  on public.workshop_equipment (company_id, status);
create index workshop_equipment_checks_company_eq_idx
  on public.workshop_equipment_checks (company_id, equipment_id, checked_on desc);

-- ── 4. Целостность: строка мастерской принадлежит фирме навсегда ─────────────
-- Образец — service_plan_integrity (149). security definer: мастер из депо не член
-- головной и её строку в organizations под своей ролью не прочтёт.
create or replace function public.workshop_company_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.company_id is distinct from old.company_id then
    raise exception 'company_immutable' using errcode = '42501';
  end if;
  if not exists (select 1 from public.organizations where id = new.company_id and parent_id is null) then
    raise exception 'workshop_head_only' using errcode = '23514',
      detail = format('%s.company_id: строки мастерской лежат на головной организации фирмы', tg_table_name);
  end if;
  -- Журнал живёт в фирме своего родителя: иначе человек с правом в двух фирмах (или
  -- знающий чужой id) записал бы движение фирмы А на позицию фирмы Б и сдвинул её остаток.
  if tg_table_name = 'workshop_movements' then
    if not exists (
      select 1 from public.workshop_items i
       where i.id = new.item_id and i.company_id = new.company_id
    ) then
      raise exception 'other_company' using errcode = '42501';
    end if;
  elsif tg_table_name = 'workshop_equipment_checks' then
    if not exists (
      select 1 from public.workshop_equipment q
       where q.id = new.equipment_id and q.company_id = new.company_id
    ) then
      raise exception 'other_company' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

comment on function public.workshop_company_integrity() is
  'Страж мастерской (246): company_id неизменяем и обязан быть головной организацией; движение и проверка — в фирме своей позиции и своего предмета.';

revoke all on function public.workshop_company_integrity() from public, anon, authenticated;

drop trigger if exists workshop_company_integrity on public.workshop_items;
create trigger workshop_company_integrity
before insert or update of company_id on public.workshop_items
for each row execute function public.workshop_company_integrity();

drop trigger if exists workshop_company_integrity on public.workshop_movements;
create trigger workshop_company_integrity
before insert or update of company_id, item_id on public.workshop_movements
for each row execute function public.workshop_company_integrity();

drop trigger if exists workshop_company_integrity on public.workshop_equipment;
create trigger workshop_company_integrity
before insert or update of company_id on public.workshop_equipment
for each row execute function public.workshop_company_integrity();

drop trigger if exists workshop_company_integrity on public.workshop_equipment_checks;
create trigger workshop_company_integrity
before insert or update of company_id, equipment_id on public.workshop_equipment_checks
for each row execute function public.workshop_company_integrity();

-- ── 5. Политики ──────────────────────────────────────────────────────────────
-- Чтение — module_company_ids('maintenance'), запись — edit_company_ids('maintenance'):
-- право в любой организации фирмы даёт всю мастерскую фирмы. Оба хелпера стоят на
-- verified_uid() (197) и учитывают владельца, админа и сеанс поддержки платформы.
-- RLS на таблицах включён с 079.

-- workshop_items: читают и пишут; удаления нет — архив через archived_at.
drop policy if exists "maintenance can read workshop items" on public.workshop_items;
create policy "maintenance can read workshop items"
  on public.workshop_items for select to authenticated
  using (company_id in (select public.module_company_ids('maintenance')));

drop policy if exists "maintenance can insert workshop items" on public.workshop_items;
create policy "maintenance can insert workshop items"
  on public.workshop_items for insert to authenticated
  with check (company_id in (select public.edit_company_ids('maintenance')));

drop policy if exists "maintenance can update workshop items" on public.workshop_items;
create policy "maintenance can update workshop items"
  on public.workshop_items for update to authenticated
  using (company_id in (select public.edit_company_ids('maintenance')))
  with check (company_id in (select public.edit_company_ids('maintenance')));

-- workshop_movements: append-only — только select и insert, автор — сам пишущий.
drop policy if exists "maintenance can read workshop movements" on public.workshop_movements;
create policy "maintenance can read workshop movements"
  on public.workshop_movements for select to authenticated
  using (company_id in (select public.module_company_ids('maintenance')));

drop policy if exists "maintenance can insert workshop movements" on public.workshop_movements;
create policy "maintenance can insert workshop movements"
  on public.workshop_movements for insert to authenticated
  with check (
    company_id in (select public.edit_company_ids('maintenance'))
    and recorded_by = public.verified_uid()
  );

-- workshop_equipment: читают и пишут; удаления нет — статус retired.
drop policy if exists "maintenance can read workshop equipment" on public.workshop_equipment;
create policy "maintenance can read workshop equipment"
  on public.workshop_equipment for select to authenticated
  using (company_id in (select public.module_company_ids('maintenance')));

drop policy if exists "maintenance can insert workshop equipment" on public.workshop_equipment;
create policy "maintenance can insert workshop equipment"
  on public.workshop_equipment for insert to authenticated
  with check (company_id in (select public.edit_company_ids('maintenance')));

drop policy if exists "maintenance can update workshop equipment" on public.workshop_equipment;
create policy "maintenance can update workshop equipment"
  on public.workshop_equipment for update to authenticated
  using (company_id in (select public.edit_company_ids('maintenance')))
  with check (company_id in (select public.edit_company_ids('maintenance')));

-- workshop_equipment_checks: append-only — только select и insert, автор — сам пишущий.
drop policy if exists "maintenance can read equipment checks" on public.workshop_equipment_checks;
create policy "maintenance can read equipment checks"
  on public.workshop_equipment_checks for select to authenticated
  using (company_id in (select public.module_company_ids('maintenance')));

drop policy if exists "maintenance can insert equipment checks" on public.workshop_equipment_checks;
create policy "maintenance can insert equipment checks"
  on public.workshop_equipment_checks for insert to authenticated
  with check (
    company_id in (select public.edit_company_ids('maintenance'))
    and recorded_by = public.verified_uid()
  );

-- ── 6. Права ─────────────────────────────────────────────────────────────────
-- Табличные права не меняются: смена колонок их не задевает, отзывов нет (поэтому
-- и прохода qa:grants по экранам эта миграция не требует). Новая функция — страж
-- триггера, клиенту она не выдаётся (revoke выше).

commit;
