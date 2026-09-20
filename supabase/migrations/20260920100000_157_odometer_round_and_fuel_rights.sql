-- 157. Одометр: месячный обход и аннулирование точек, ёмкости и нормы по продуктам,
--      права роли «топливо» на данные автопарка (фаза 2 аудита топлива, 20.09).
--
-- Зачем: расход машины фаза 2 считает по точкам одометра, а точек этих взять негде —
-- обхода нет, аннулировать ошибочную точку нечем, норма и бак есть только на дизель,
-- и у человека с одним правом «топливо» автопарк закрыт целиком.
-- Решения из спека (docs/superpowers/specs/2026-09-15-fuel-audit-design.md § 3):
--   25 — роль «топливо» читает данные автопарка. Это не будущая задача, а живая ошибка
--        фазы 1: у члена команды с одним правом fuel резолвер получал ноль закреплений
--        и раскладывал ВСЕ заправки в no_vehicle — тихо, без ошибки, потому что отказ
--        RLS на select это пустая выборка, а не исключение. Поэтому select
--        vehicle_odometer_entries, vehicle_status_events и vehicle_assignments
--        расширяется на module_org_ids('fuel'), а insert показаний — на edit_org_ids('fuel');
--   28 — норма и ёмкость на продукт, а не одна на машину: правило N берёт норму по
--        продукту строки выписки, и одна колонка означала бы, что для электро и AdBlue
--        правило молчит по построению;
--   30 — обход не двигает пробег назад: показание меньше предыдущего сохраняется
--        (чинят такую ошибку именно вводом), но даёт находку. Здесь под это только
--        источник monthly_round и индекс по времени; сам порядок — в action;
--   31 — аннулировать можно только точки monthly_round и manual. handover — часть
--        подписанного акта (HGB, 10 лет), telematics — показание прибора; расхождение
--        чинится новой записью, а не стиранием доказательства. Поэтому аннулирование —
--        не delete, а пометка, и страж ниже не даёт ни снять её, ни поставить на акт.
begin;
set local lock_timeout = '5s';

-- ── Точки одометра: источник «обход» и аннулирование ─────────────────────────
alter table public.vehicle_odometer_entries drop constraint if exists vehicle_odometer_entries_source_check;
alter table public.vehicle_odometer_entries add constraint vehicle_odometer_entries_source_check
  check (source in ('manual', 'telematics', 'handover', 'monthly_round'));

-- Аннулирование, а не удаление: таблица append-only, на ней держится расчёт расхода
-- и история пробега. Причина обязательна по смыслу, но not null с умолчанием '' —
-- как у fuel_transactions (151): пустую причину отсекает action, а не схема, иначе
-- бэкфилл существующих строк пришлось бы врать.
alter table public.vehicle_odometer_entries
  add column if not exists voided_at timestamptz,
  add column if not exists voided_by uuid references auth.users (id) on delete set null,
  add column if not exists void_reason text not null default '';

-- Update-политики у таблицы не было вовсе (003 и 116 дали только select и insert):
-- журнал не правят. Теперь update нужен ровно для одного — проставить аннулирование;
-- что менять можно только его, стережёт триггер ниже, политика лишь пускает своих.
-- Правка показаний — у автопарка, аннулирование ради расчёта расхода — у топлива.
drop policy if exists "odometer update" on public.vehicle_odometer_entries;
create policy "odometer update" on public.vehicle_odometer_entries for update to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))
      or organization_id in (select public.edit_org_ids('fleet'))))
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.admin_org_ids())
      or organization_id in (select public.edit_org_ids('fuel'))
      or organization_id in (select public.edit_org_ids('fleet'))));

-- Удаление строк не нужно приложению нигде: ошибку закрывает аннулирование. Право без
-- политики — тихая мина (107 → 113): политику однажды добавят «чтобы работало», и
-- журнал станет стираемым. Отзываем право, а не полагаемся на отсутствие политики.
revoke delete on public.vehicle_odometer_entries from authenticated, anon;

-- Страж update по образцу fuel_transactions_guard_update (151): политика решает «чей»,
-- триггер — «что именно». Сессия пользователя ставит только аннулирование.
create or replace function public.vehicle_odometer_entries_guard_update()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', 'service_role') = 'service_role' then
    return new;
  end if;
  -- Переезд машины между депо (функция move_vehicle_to_location, 150) переносит точки
  -- в новую организацию ОБЫЧНЫМ клиентом: security definer роль JWT не меняет, и общий
  -- запрет на смену organization_id уронил бы весь переезд — вместе с номером парка,
  -- водителем и документами, с откатом транзакции и голым кодом ошибки на экране.
  -- Поэтому смена организации разрешена, но только «чистая»: всё остальное в строке
  -- обязано остаться прежним. Флаг kepwise.move, как у закреплений в 150, здесь не
  -- требуем — 150 ставит его лишь вокруг своих таблиц, а переписывать её функцию
  -- целиком ради одного флага рискованнее, чем проверка ниже. Перенести точку в чужую
  -- фирму всё равно нельзя: политика update требует права правки И в старой
  -- организации (using), И в новой (with check).
  if new.organization_id is distinct from old.organization_id then
    if row(new.id, new.vehicle_id, new.odometer, new.recorded_at, new.recorded_by,
           new.comment, new.source, new.voided_at, new.voided_by, new.void_reason)
       is distinct from
       row(old.id, old.vehicle_id, old.odometer, old.recorded_at, old.recorded_by,
           old.comment, old.source, old.voided_at, old.voided_by, old.void_reason) then
      raise exception 'odometer_entry_immutable' using errcode = '42501';
    end if;
    return new;
  end if;
  if row(new.id, new.vehicle_id, new.odometer, new.recorded_at,
         new.recorded_by, new.comment, new.source)
     is distinct from
     row(old.id, old.vehicle_id, old.odometer, old.recorded_at,
         old.recorded_by, old.comment, old.source) then
    raise exception 'odometer_entry_immutable' using errcode = '42501';
  end if;
  -- Снять аннулирование нельзя: иначе точка «возвращается» в расчёт задним числом, и
  -- находка аудита, закрытая по ней, повисает на данных, которых уже не было.
  if old.voided_at is not null and (new.voided_at is distinct from old.voided_at
     or new.voided_by is distinct from old.voided_by or new.void_reason is distinct from old.void_reason) then
    raise exception 'odometer_void_cannot_be_undone' using errcode = '42501';
  end if;
  -- Решение 31: акт передачи подписан человеком, показание телематики пришло от прибора —
  -- это доказательства, а не ввод. Их расхождение чинят новой точкой. Смотрим на old.source
  -- при ЛЮБОЙ правке полей аннулирования, а не только при смене voided_at: иначе причину
  -- можно было бы вписать в строку акта, не аннулируя её.
  if (new.voided_at is distinct from old.voided_at
      or new.voided_by is distinct from old.voided_by
      or new.void_reason is distinct from old.void_reason)
     and old.source in ('handover', 'telematics') then
    raise exception 'odometer_source_not_voidable' using errcode = '42501';
  end if;
  -- Причина и автор аннулирования не живут отдельно от самого аннулирования. Иначе в
  -- append-only журнале появляется свободно правимое текстовое поле: строка остаётся
  -- живой, а несёт чужую причину — и экран, который решит показывать «аннулировано» по
  -- непустой причине, спрячет точку из расчёта при живых данных.
  if new.voided_at is null and (new.voided_by is distinct from old.voided_by
     or new.void_reason is distinct from old.void_reason) then
    raise exception 'odometer_void_fields_need_void' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.vehicle_odometer_entries_guard_update() from public, anon, authenticated;
drop trigger if exists vehicle_odometer_entries_guard_update on public.vehicle_odometer_entries;
create trigger vehicle_odometer_entries_guard_update before update on public.vehicle_odometer_entries
  for each row execute function public.vehicle_odometer_entries_guard_update();

-- ── Решение 30: точка поднимает пробег машины, и делает это сама ─────────────
-- Обход живёт в модуле «топливо», а `vehicles` правит автопарк (решение 41): у человека
-- с одним правом fuel: edit вставка точки прошла бы, а `update vehicles` молча вернул бы
-- ноль строк — экран сказал бы «сохранено», пробег остался бы прошлогодним, и напоминание
-- о ТО не пришло бы на машину, которая интервал уже прошла. Отказ RLS на update — это
-- ноль строк без ошибки, самая тихая из поломок. Поэтому счётчик двигает сама таблица
-- точек, а не вызывающий код: право записать точку и есть право поднять пробег.
-- Только вверх (решение 30: ввод за прошлый месяц не тянет пробег назад) и только живой
-- точкой. Существующие пути (fleet.ts, синк телематики) от этого не ломаются: их update
-- станет идемпотентным повтором.
-- Считаем по ЖИВЫМ точкам, а не «двигаем вверх на вставке». Иначе аннулирование не
-- лечит опечатку: вбили 999 999 вместо 99 999, увидели находку, аннулировали — расход
-- посчитается верно, а машина навсегда останется с миллионным пробегом. От него зависит
-- регламент ТО, и машина либо вечно «просрочена», либо напоминание не придёт никогда; а
-- починить это человек с одним правом fuel: edit не может вовсе — `vehicles` правит
-- автопарк, и его update вернул бы ноль строк без ошибки.
-- Опускаем пробег только когда живые точки ЕСТЬ: если аннулировали единственную, пробег
-- остаётся прежним — он мог прийти импортом или из акта, и обнулять его нам нечем.
create or replace function public.vehicle_odometer_sync_current()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_vehicle uuid := coalesce(new.vehicle_id, old.vehicle_id);
  v_org uuid := coalesce(new.organization_id, old.organization_id);
  v_max integer;
begin
  select max(o.odometer) into v_max
    from public.vehicle_odometer_entries o
   where o.vehicle_id = v_vehicle and o.organization_id = v_org and o.voided_at is null;
  if v_max is null then
    return new;
  end if;
  update public.vehicles v
     set current_odometer = v_max
   where v.id = v_vehicle
     and v.organization_id = v_org
     and v.current_odometer is distinct from v_max
     -- Вверх — всегда (новая точка). Вниз — только пересчётом после аннулирования:
     -- вставка точки задним числом пробег назад не тянет (решение 30).
     and (v.current_odometer < v_max or tg_op = 'UPDATE');
  return new;
end $$;
revoke all on function public.vehicle_odometer_sync_current() from public, anon, authenticated;
drop trigger if exists vehicle_odometer_sync_current on public.vehicle_odometer_entries;
create trigger vehicle_odometer_sync_current after insert or update on public.vehicle_odometer_entries
  for each row execute function public.vehicle_odometer_sync_current();

-- ── Решение 25: роль «топливо» читает данные автопарка ───────────────────────
-- Политику нельзя изменить по месту, поэтому drop + create полным текстом. Тексты взяты
-- из базы (pg_policy) и расширены, а не переписаны заново: у vehicle_assignments рядом с
-- fleet стоит scheduling, и потеря его молча сломала бы доску Tourenplanung.
drop policy if exists "odometer select" on public.vehicle_odometer_entries;
create policy "odometer select" on public.vehicle_odometer_entries for select to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.module_org_ids('fleet'))
      or organization_id in (select public.module_org_ids('fuel'))));

-- Обход одометра пишет человек с правом «топливо»: экран обхода живёт в модуле топлива.
drop policy if exists "odometer insert" on public.vehicle_odometer_entries;
create policy "odometer insert" on public.vehicle_odometer_entries for insert to authenticated
  with check (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.edit_org_ids('fleet'))
      or organization_id in (select public.edit_org_ids('fuel'))));

-- Статусы нужны правилу «заправка во время ремонта»: без них правило молчит, а не врёт,
-- и это хуже — человек считает, что проверка прошла.
drop policy if exists "status events select" on public.vehicle_status_events;
create policy "status events select" on public.vehicle_status_events for select to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.module_org_ids('fleet'))
      or organization_id in (select public.module_org_ids('fuel'))));

-- Закрепления — вход резолвера «карта → держатель → машина»; scheduling сохраняем.
drop policy if exists "assignments select" on public.vehicle_assignments;
create policy "assignments select" on public.vehicle_assignments for select to authenticated
  using (organization_id in (select public.member_org_ids())
    and (organization_id in (select public.module_org_ids('fleet'))
      or organization_id in (select public.module_org_ids('scheduling'))
      or organization_id in (select public.module_org_ids('fuel'))));

-- ── Решение 28: ёмкости и нормы по продуктам ─────────────────────────────────
-- Рядом с tank_liters и avg_fuel_consumption (дизель/бензин). Верхняя граница бака
-- AdBlue — 200 л: больше в развозном фургоне не бывает, а опечатка «1000» увела бы
-- правило «залито больше бака» в вечное молчание.
alter table public.vehicles
  add column if not exists adblue_tank_liters integer
    check (adblue_tank_liters is null or (adblue_tank_liters > 0 and adblue_tank_liters <= 200)),
  add column if not exists battery_kwh numeric(6, 2)
    check (battery_kwh is null or battery_kwh > 0),
  add column if not exists avg_kwh_consumption numeric(5, 2)
    check (avg_kwh_consumption is null or avg_kwh_consumption > 0),
  add column if not exists avg_adblue_consumption numeric(5, 2)
    check (avg_adblue_consumption is null or avg_adblue_consumption > 0);

-- ── Аннулированная точка не должна доезжать до тех, кто о ней не знает ───────
-- Аннулирование вводит эта миграция, а витрина ассистента (105) фильтра не имеет и
-- знать о нём не может. Диспетчер аннулирует опечатку «999 999 км» — расход в аудите
-- пересчитается верно, а на вопрос «какой пробег у KEP-12» ассистент ответит стёртым
-- числом. Текст витрины переписан целиком (изменить по месту нельзя), добавлено одно
-- условие. Гейт по модулю `fleet` намеренно оставлен как был: расширять доступ
-- ассистента к данным автопарка — отдельное решение, не хвост этой миграции.
create or replace view ai.odometer as
select
  v.plate_number,
  o.odometer,
  o.recorded_at::date as recorded_on,
  o.source
from public.vehicle_odometer_entries o
join public.vehicles v on v.id = o.vehicle_id
where o.organization_id = ai.require_org('fleet')
  and o.voided_at is null;

-- ── Индекс под расчёт интервалов ─────────────────────────────────────────────
-- Существующий индекс по (organization_id, recorded_at desc) расчёту не помогает:
-- интервалы строятся по одной машине в хронологическом порядке.
create index if not exists vehicle_odometer_entries_org_vehicle_time_idx
  on public.vehicle_odometer_entries (organization_id, vehicle_id, recorded_at);

commit;
