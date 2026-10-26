-- supabase/migrations/20261026210000_276_fines_history.sql
-- 276. Штрафы: признак «история» — перенесённые дела не считаются работой.
--
-- Зачем: фирма перенесла листом «Bußgelder» (275) 622 штрафа за пять лет, и
-- рабочий список показал 509 «переотправлен» и 44 «к оплате» — старые дела,
-- которые никто дозаполнять не будет. Решение владельца 26.10: импорт — это
-- история по машинам и людям (в том числе архивным), работа продолжается только
-- по делам, заведённым в приложении.
--
-- Решение: своя колонка is_history, а не вывод из import_run_id. Признак
-- переключаем: в предпросмотре импорта галочку снимают, когда грузят текущие дела
-- (ежемесячная выгрузка — работа, а не история), а с карточки старый неоплаченный
-- долг возвращают в работу и наоборот. Ничего из этого import_run_id выразить не
-- может. Отвергнуто: резать историю по дате (прошлогодний настоящий долг исчез бы
-- из работы вместе с мусором). Переключение пишет след в audit_log
-- (fine_history_on / fine_history_off), как пометка «ошибочный».
--
-- Что меняется:
--   1. fines.is_history boolean not null default false;
--   2. дозаполнение: всё, что пришло импортом (import_run_id is not null), —
--      история. Триггер updated_at на время дозаполнения выключен: откат загрузки
--      (import_rollback_fines, 275) удаляет только нетронутое — updated_at =
--      created_at, — и обычный UPDATE превратил бы удаление 622 строк в аннулирование;
--   3. витрина ai.fines отдаёт is_history, чтобы ассистент не считал историю долгом.
--
-- Модуль доступа: 'incidents'. Политики 162/275 без изменений: колонка пишется
-- теми же, кто правит штраф.

begin;
set local lock_timeout = '5s';

alter table public.fines
  add column if not exists is_history boolean not null default false;

comment on column public.fines.is_history is
  'История, не работа: перенесённое дело. Не входит в рабочий список, счётчики, напоминания; '
  'видно на карточках машины и сотрудника и в «По водителям». Переключается с карточки штрафа.';

-- Дозаполнение мимо триггера updated_at (см. шапку, п. 2). Остальные before-update
-- триггеры (fines_origin_guard, zzz_org_change_guard) эту правку пропускают:
-- происхождение и организация не меняются.
alter table public.fines disable trigger fines_set_updated_at;
update public.fines set is_history = true
 where import_run_id is not null and is_history = false;
alter table public.fines enable trigger fines_set_updated_at;

-- Витрина ассистента: прежние колонки в прежнем порядке, новая — в конце (275).
create or replace view ai.fines with (security_barrier = true) as
select
  f.kind,
  f.amount,
  f.occurred_at,
  coalesce(v.plate_number, f.plate_text) as plate_number,
  coalesce(e.full_name, case when not f.driver_unresolved then nullif(f.driver_name, '') end) as driver,
  (f.driver_id is not null and f.driver_source = 'manual') as driver_confirmed,
  f.received_on,
  f.hearing_due_on,
  f.payment_due_on,
  f.forwarded_on,
  f.paid_on,
  f.appealed_on,
  f.charged_to_driver,
  f.charged_amount,
  f.location,
  f.speed_excess_kmh,
  f.secondary_kind,
  f.is_history
from public.fines f
left join public.vehicles v on v.id = f.vehicle_id
left join public.employees e on e.id = f.driver_id
where f.organization_id = ai.require_org('incidents')
  and f.voided_at is null;

grant select on ai.fines to ai_reader;

commit;
