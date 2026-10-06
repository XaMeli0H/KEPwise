-- 225. «Инвентарь»: лист «Inventar» в импорте.
--
-- Спек: docs/superpowers/specs/2026-10-06-inventory-design.md, 6.1 п. 2.
--
-- Что меняется:
--   1. import_runs.sheet знает 'inventory' и СОСТАВНОЙ смешанный лист
--      'mixed_<лист>_<лист>…' (листы по алфавиту);
--   2. can_use_import_sheet: 'inventory' → правка «Инвентаря»
--      (edit_org_ids('inventory')); составной 'mixed_…' → право на КАЖДЫЙ лист
--      из имени;
--   3. inventory_import_numbers — номера файла, занятые в ДРУГИХ локациях фирмы
--      (предпросмотр и запись импорта говорят «номер занят в локации X»).
--
-- Почему смешанный лист стал составным. В 106 'mixed' означал «книга с
-- несколькими листами» и требовал кадрового права: база не знает, что в файле,
-- и берёт самое строгое. С листом «Inventar» это правило врёт в обе стороны:
--   • кадровик без «Инвентаря», загрузив книгу «Mitarbeiter + Inventar»,
--     читал бы снимки строк инвентаря (политика снимков смотрит на лист
--     ЗАГРУЗКИ) и мог бы откатить их;
--   • человек с автопарком и «Инвентарём», но без кадров, не смог бы завести
--     загрузку книги «Fahrzeuge + Inventar» — а без загрузки нет снимков, и
--     импорт инвентаря обязан остановиться (без отката он не идёт, спек 6.1).
-- Правило спека — «mixed разрешён, если у человека есть права на все листы в
-- файле». Чтобы база могла его проверить, не заглядывая в файл, состав книги
-- пишется в само имя листа: 'mixed_cards_inventory'. Все политики (загрузки,
-- снимки, бакет `imports` по папке пути, finish/claim) уже зовут
-- can_use_import_sheet(org, sheet) — им менять нечего, и путь
-- '<org>/<sheet>/<run>/…' (check 110) остаётся той же формы. Символы — только
-- [a-z_], путь в хранилище им не мешает.
--
-- Составное имя строже 106 — намеренно: читать и откатывать такую загрузку
-- может только тот, у кого есть право на КАЖДЫЙ лист из имени (у 106 хватало
-- кадрового). Чтобы это не отнимало откат, приложение называет загрузку по
-- листам, которые человек вправе ПИСАТЬ (src/lib/import/run-sheet.ts), а не по
-- содержимому файла: кадровик с книгой «сотрудники + машины» получает загрузку
-- 'employees', как до 225. Исходник файла кладётся, только если все читатели
-- загрузки вправе видеть всё его содержимое (иначе загрузка — без файла).
--
-- Старое значение 'mixed' остаётся с прежним смыслом (кадровое право): им
-- помечены загрузки до 225, и менять задним числом, кто их видит, нельзя.
-- Новые смешанные загрузки приложение заводит только составными.
--
-- Применяется один раз; повтор безопасен (drop … if exists / create or replace).

begin;

-- ═══ 1. Лист загрузки ═════════════════════════════════════════════════════════
alter table public.import_runs
  drop constraint if exists import_runs_sheet_check;
alter table public.import_runs
  add constraint import_runs_sheet_check
  check (
    sheet in ('employees', 'vehicles', 'cards', 'inventory', 'mixed')
    or sheet ~ '^mixed(_(cards|employees|inventory|vehicles)){2,4}$'
  );

-- ═══ 2. Право на лист ═════════════════════════════════════════════════════════
-- Корневые хелперы (current_user_can_edit_module, edit_org_ids) спрашивают
-- verified_uid() (197): сессия aal1 при включённом факторе права не имеет.
create or replace function public.can_use_import_sheet(p_org uuid, p_sheet text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_sheet = 'employees' then public.current_user_can_edit_module(p_org, 'hr')
    when p_sheet = 'vehicles' then public.current_user_can_edit_module(p_org, 'fleet')
    when p_sheet = 'cards' then public.current_user_can_edit_module(p_org, 'fuel')
    when p_sheet = 'inventory' then p_org in (select public.edit_org_ids('inventory'))
    -- Загрузки до 225: состав неизвестен — самое строгое из возможного (106).
    when p_sheet = 'mixed' then public.current_user_can_edit_module(p_org, 'hr')
    -- Книга с несколькими листами: право на каждый лист из имени.
    when p_sheet ~ '^mixed(_(cards|employees|inventory|vehicles)){2,4}$' then coalesce((
      select bool_and(case part
          when 'employees' then public.current_user_can_edit_module(p_org, 'hr')
          when 'vehicles' then public.current_user_can_edit_module(p_org, 'fleet')
          when 'cards' then public.current_user_can_edit_module(p_org, 'fuel')
          when 'inventory' then p_org in (select public.edit_org_ids('inventory'))
          else false
        end)
        from unnest(string_to_array(substr(p_sheet, 7), '_')) as part
    ), false)
    else false
  end;
$$;

revoke all on function public.can_use_import_sheet(uuid, text) from public, anon;
grant execute on function public.can_use_import_sheet(uuid, text) to authenticated;

comment on function public.can_use_import_sheet(uuid, text) is
  '225: право на лист загрузки импорта. inventory — правка «Инвентаря»; mixed_<листы> — право на каждый лист книги; старый mixed — кадровое (106).';

-- ═══ 3. Номера файла в других локациях фирмы ══════════════════════════════════
-- Номер уникален на фирму (223), а RLS показывает только свои локации. Импорт
-- должен ДО записи сказать «номер 17 занят в локации Spandau», иначе строка
-- упадёт на триггере безымянным отказом. Отдаём только номера из запроса и
-- только чужих локаций этой же фирмы; название локации — если человек в ней
-- состоит (как inventory_add_item_during_count), иначе null. Ни id вещи, ни её
-- названия не отдаём: человек без права на ту локацию не должен их узнать.
create or replace function public.inventory_import_numbers(p_org uuid, p_numbers text[])
returns table (number_key text, location_label text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_company uuid;
begin
  perform public.inventory_require(p_org, 'edit');
  if coalesce(cardinality(p_numbers), 0) = 0 then
    return;
  end if;
  -- Предел против выкачивания номеров фирмы перебором: книга больше 20 000
  -- строк — это уже не импорт инвентаря.
  if cardinality(p_numbers) > 20000 then
    raise exception 'no_right' using errcode = 'P0001';
  end if;
  select coalesce(o.parent_id, o.id) into v_company
    from public.organizations o where o.id = p_org;

  return query
    select distinct on (lower(i.inventory_number))
           lower(i.inventory_number),
           case when i.organization_id in (select public.member_org_ids())
                then public.inventory_org_label(i.organization_id) end
      from public.inventory_items i
     where i.company_id = v_company
       and i.organization_id <> p_org
       and lower(i.inventory_number) in (
         select lower(btrim(n)) from unnest(p_numbers) as n where btrim(coalesce(n, '')) <> '')
     order by lower(i.inventory_number), i.organization_id;
end;
$$;

revoke all on function public.inventory_import_numbers(uuid, text[]) from public, anon;
grant execute on function public.inventory_import_numbers(uuid, text[]) to authenticated;

comment on function public.inventory_import_numbers(uuid, text[]) is
  '225: какие номера из файла импорта заняты в других локациях фирмы; название локации — только если человек в ней состоит.';

commit;
