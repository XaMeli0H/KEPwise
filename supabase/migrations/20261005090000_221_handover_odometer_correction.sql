-- 221. Пробег из акта передачи можно исправить: точка журнала связана с актом,
--      и аннулировать её больше не запрещено (пересмотр решения 31, владелец 05.10).
--
-- Зачем (прод, 05.10, KW BL 421): в акте вбили 1 111 395 вместо 111 395 — и выхода не
-- было никакого. Страж 157 не давал аннулировать точку `handover` («акт — доказательство,
-- чини новой точкой»), а новая точка ниже текущего пробега не проходит ни в «Внести
-- пробег» (`odoBelowCurrent`), ни в счётчик: триггер 157 держит `current_odometer`
-- равным МАКСИМУМУ живых точек. Решение 31 обещало путь, которого не существовало;
-- экран «Внести пробег» отсылал в журнал, журнал отвечал «не аннулируется — внеси
-- новое». Опечатка в акте навсегда ломала регламент ТО и расход топлива машины.
--
-- Решение владельца:
--   * сам акт НЕ правим — ни число, ни PDF (снимок с хэшем). Подписи стоят под тем
--     числом, которое подписали; переписать его задним числом — документ, изменённый
--     после подписи, а это хуже честной опечатки. Исправление живёт в журнале пробега:
--     верная точка + аннулированная ошибочная, с причиной, автором и временем;
--   * история, «Передачи» и досье показывают у акта «~~неверное~~ → верное» с причиной.
--     Для этого точке нужна ссылка на акт — до сих пор её связывали лишь машина и время;
--   * исправляет только админ фирмы (карандаш у акта; страж ниже держит то же);
--   * исправляют на самом акте, и действие требует ВЕРНОЕ число (прогулка 05.10, находка 1):
--     если ошибочная точка была у машины единственной, одно аннулирование счётчик не
--     опускает (157 не трогает пробег, когда живых точек не осталось), а форма обхода
--     тут же подсовывает опечатку «из карточки машины». Поэтому действие сначала пишет
--     верную точку тем же моментом, что и акт, и только потом аннулирует ошибочную.
--     Порядок держит и база: страж не даёт аннулировать точку акта, пока у акта нет
--     живой точки исправления;
--   * телематика остаётся неаннулируемой: её число пришло от прибора, а не от человека.
--
-- Почему FK простой, а не (organization_id, handover_id): переезд машины между депо
-- (move_vehicle_to_location, 132/150) переносит точки и акты отдельными update'ами, и
-- составной ключ, проверяемый на каждом операторе, ронял бы весь переезд. Совпадение
-- машины и организации проверяет триггер на вставке (ниже) — переезду он не мешает.
--
-- Почему `on delete set null` и особый случай в страже: откат несостоявшейся ноги
-- передачи (createHandoverLeg → rollback) удаляет акт, когда точка уже записана. Ссылку
-- обнуляет сам FK, а страж иначе счёл бы это правкой неизменяемого журнала и сорвал
-- откат. Пускаем ровно один переход: handover_id → null, и только если акта уже нет.
begin;
set local lock_timeout = '5s';

alter table public.vehicle_odometer_entries
  add column if not exists handover_id uuid references public.vehicle_handovers (id) on delete set null;

-- handover_id первым: им ищет и каскад FK (`on delete set null` — по одному handover_id),
-- и экраны (по списку актов). С organization_id первым каскад шёл бы полным проходом
-- по журналу, который растёт телематикой.
create index if not exists vehicle_odometer_entries_handover_idx
  on public.vehicle_odometer_entries (handover_id, organization_id)
  where handover_id is not null;

-- Пересчёт пробега машины — только когда меняется то, от чего пробег зависит. Раньше
-- (157) триггер срабатывал на ЛЮБОЙ update, а на update он умеет и опускать счётчик —
-- до максимума живых точек. Пробег выше этого максимума держится намеренно: кнопка
-- обнуления топлива (src/lib/fuel/reset-points.ts) и 196 возвращают его после
-- аннулирования. Бэкфилл ниже и каскад FK `set null` трогают только handover_id и
-- молча откатили бы такие машины на прошлый обход — ТО и напоминания сдвинулись бы без
-- единой строки в логе. `update of …` срабатывает по списку SET, а не по факту
-- изменения: аннулирование (voided_at), переезд (organization_id) пересчёт сохраняют.
drop trigger if exists vehicle_odometer_sync_current on public.vehicle_odometer_entries;
create trigger vehicle_odometer_sync_current
  after insert or update of odometer, voided_at, organization_id, vehicle_id
  on public.vehicle_odometer_entries
  for each row execute function public.vehicle_odometer_sync_current();

-- Ссылка на акт — только на акт ТОЙ ЖЕ машины в ТОЙ ЖЕ организации и только у точки
-- акта или его исправления. Простой FK проверяется мимо RLS, а человек в двух компаниях
-- (175/177) видит id актов обеих: без этой проверки «~~неверное~~ → верное» встало бы у
-- чужого акта. Только на вставке: handover_id потом неизменяем (страж ниже), а переезд
-- меняет organization_id точек и актов отдельными update'ами — проверка на update его бы
-- сорвала.
create or replace function public.vehicle_odometer_entries_check_handover()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.handover_id is null then
    return new;
  end if;
  if new.source not in ('handover', 'manual') then
    raise exception 'odometer_handover_link_source' using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.vehicle_handovers h
     where h.id = new.handover_id
       and h.organization_id = new.organization_id
       and h.vehicle_id = new.vehicle_id
  ) then
    raise exception 'odometer_handover_link_mismatch' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function public.vehicle_odometer_entries_check_handover() from public, anon, authenticated;
drop trigger if exists vehicle_odometer_entries_check_handover on public.vehicle_odometer_entries;
create trigger vehicle_odometer_entries_check_handover before insert on public.vehicle_odometer_entries
  for each row execute function public.vehicle_odometer_entries_check_handover();

-- Бэкфилл: точка акта пишется в той же ноге передачи, через секунды после строки акта,
-- тем же числом. Окно 10 минут с запасом; каждой точке — ближайший акт, каждому акту —
-- одна точка. Миграция идёт без JWT, страж 157 такой update пропускает (service_role);
-- пробег машин он не трогает (триггер пересчёта выше слушает только свои колонки).
-- Аннулированные точки связываем тоже: точку акта, которую до 221 сняли разовым
-- запросом (KW BL 421, 05.10), экран должен показать исправленной. Кроме нулей 169 —
-- это пустое поле, а не показание, и «исправленный акт» на нём был бы враньём.
with candidates as (
  select o.id as entry_id, h.id as handover_id,
         row_number() over (partition by o.id order by abs(extract(epoch from (o.recorded_at - h.created_at)))) as by_entry,
         row_number() over (partition by h.id order by abs(extract(epoch from (o.recorded_at - h.created_at)))) as by_act
    from public.vehicle_odometer_entries o
    join public.vehicle_handovers h
      on h.organization_id = o.organization_id
     and h.vehicle_id = o.vehicle_id
     and h.odometer_km = o.odometer
     and o.recorded_at between h.created_at - interval '1 minute' and h.created_at + interval '10 minutes'
   where o.source = 'handover'
     and o.handover_id is null
     and o.odometer > 0
)
update public.vehicle_odometer_entries o
   set handover_id = c.handover_id
  from candidates c
 where c.entry_id = o.id
   and c.by_entry = 1
   and c.by_act = 1;

-- Страж: прежний (157) + handover_id в неизменяемых полях + разрешено аннулировать акт.
-- security definer — ради одной проверки «акта уже нет»: под RLS человек с одним правом
-- «Топливо» актов не видит, и для него любой акт «не существовал бы» — он смог бы отвязать
-- точку от живого акта. Роль JWT definer не меняет: request.jwt.claims остаётся сессии.
create or replace function public.vehicle_odometer_entries_guard_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  -- Откат несостоявшейся передачи удаляет акт, и FK обнуляет ссылку (см. шапку 221).
  -- Только этот переход и только когда акта действительно нет — снять связь с живым
  -- актом нельзя.
  if old.handover_id is not null and new.handover_id is null
     and not exists (select 1 from public.vehicle_handovers h where h.id = old.handover_id) then
    if row(new.id, new.organization_id, new.vehicle_id, new.odometer, new.recorded_at, new.recorded_by,
           new.comment, new.source, new.voided_at, new.voided_by, new.void_reason)
       is distinct from
       row(old.id, old.organization_id, old.vehicle_id, old.odometer, old.recorded_at, old.recorded_by,
           old.comment, old.source, old.voided_at, old.voided_by, old.void_reason) then
      raise exception 'odometer_entry_immutable' using errcode = '42501';
    end if;
    return new;
  end if;
  -- Переезд машины между депо (150): смена организации — только «чистая».
  if new.organization_id is distinct from old.organization_id then
    if row(new.id, new.vehicle_id, new.odometer, new.recorded_at, new.recorded_by,
           new.comment, new.source, new.voided_at, new.voided_by, new.void_reason, new.handover_id)
       is distinct from
       row(old.id, old.vehicle_id, old.odometer, old.recorded_at, old.recorded_by,
           old.comment, old.source, old.voided_at, old.voided_by, old.void_reason, old.handover_id) then
      raise exception 'odometer_entry_immutable' using errcode = '42501';
    end if;
    return new;
  end if;
  if row(new.id, new.vehicle_id, new.odometer, new.recorded_at,
         new.recorded_by, new.comment, new.source, new.handover_id)
     is distinct from
     row(old.id, old.vehicle_id, old.odometer, old.recorded_at,
         old.recorded_by, old.comment, old.source, old.handover_id) then
    raise exception 'odometer_entry_immutable' using errcode = '42501';
  end if;
  -- Снять аннулирование нельзя: находка аудита, закрытая по точке, повисла бы на данных,
  -- которых уже не было.
  if old.voided_at is not null and (new.voided_at is distinct from old.voided_at
     or new.voided_by is distinct from old.voided_by or new.void_reason is distinct from old.void_reason) then
    raise exception 'odometer_void_cannot_be_undone' using errcode = '42501';
  end if;
  -- Телематика — показание прибора, её расхождение чинят новой записью (решение 31 в
  -- части телематики остаётся). Акт передачи с 221 аннулировать можно — см. шапку.
  if (new.voided_at is distinct from old.voided_at
      or new.voided_by is distinct from old.voided_by
      or new.void_reason is distinct from old.void_reason)
     and old.source = 'telematics' then
    raise exception 'odometer_source_not_voidable' using errcode = '42501';
  end if;
  -- Точку акта исправляет только админ фирмы (владелец 05.10): правка пробега подписанного
  -- акта — редкое ответственное действие, обычным сотрудникам оно не нужно. Хелпер 197
  -- пускает и платформу в режиме поддержки.
  if new.voided_at is not null and old.voided_at is null and old.source = 'handover'
     and not public.current_user_is_org_admin(old.organization_id) then
    raise exception 'odometer_act_fix_admin_only' using errcode = '42501';
  end if;
  -- Точку акта — только когда верное число уже стоит: живая точка исправления того же
  -- акта. Порядок держит база, а не только действие: update-политика пускает и «Топливо»,
  -- и голое аннулирование через PostgREST опустило бы пробег до прошлого обхода.
  if new.voided_at is not null and old.voided_at is null and old.source = 'handover'
     and not exists (
       select 1 from public.vehicle_odometer_entries c
        where old.handover_id is not null
          and c.handover_id = old.handover_id
          and c.id <> old.id
          and c.source = 'manual'
          and c.voided_at is null
     ) then
    raise exception 'odometer_act_needs_correction' using errcode = '42501';
  end if;
  -- Причина и автор аннулирования не живут отдельно от самого аннулирования.
  if new.voided_at is null and (new.voided_by is distinct from old.voided_by
     or new.void_reason is distinct from old.void_reason) then
    raise exception 'odometer_void_fields_need_void' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.vehicle_odometer_entries_guard_update() from public, anon, authenticated;

commit;
