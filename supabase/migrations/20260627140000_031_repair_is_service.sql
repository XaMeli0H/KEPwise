-- 031: пометка ремонта как планового ТО. При завершении такого ремонта счётчик
-- «До ТО» обнуляется (last_service_odometer := current_odometer) — см. completeRepair.

begin;

alter table repairs
  add column if not exists is_service boolean not null default false;

commit;
