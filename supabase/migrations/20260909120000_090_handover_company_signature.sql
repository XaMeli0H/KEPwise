-- 090: подпись представителя фирмы на акте передачи.
--
-- В немецком Übergabeprotokoll расписываются обе стороны: водитель и тот, кто
-- машину выдаёт или принимает. Роли до сих пор описывали только водителей —
-- «сдал» и «принял», — и второй подписи на акте просто негде было стоять.
--
-- Роль называется company, а не «принимающий»: при выдаче этот человек машину
-- отдаёт, при возврате принимает, и в обоих случаях он представляет фирму, а не
-- сторону движения машины.

begin;

alter table public.vehicle_handover_signatures
  drop constraint if exists vehicle_handover_signatures_role_check;
alter table public.vehicle_handover_signatures
  add constraint vehicle_handover_signatures_role_check
  check (role in ('driver_from', 'driver_to', 'company'));

commit;
