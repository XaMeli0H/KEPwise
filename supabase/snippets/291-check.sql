-- 291 · Проверка после применения в SQL Editor: одна строка, все колонки должны быть true.
with f as (
  select p.proname, string_agg(pg_get_functiondef(p.oid), '') as def
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('move_vehicle_to_location', 'move_fuel_card_to_location',
                       'move_employee_to_location', 'vehicle_assign_by_handover')
   group by p.proname
)
select
  coalesce((select def like '%vehicle_has_driver%' from f where proname = 'move_vehicle_to_location'), false)           as ok_vehicle_driver_ban,
  coalesce((select def like '%vehicle_handover_in_progress%' from f where proname = 'move_vehicle_to_location'), false) as ok_vehicle_act_ban,
  coalesce((select def like '%kepwise.move%' from f where proname = 'move_fuel_card_to_location'), false)               as ok_card_with_holder,
  coalesce((select def like '%vehicles_moved%' from f where proname = 'move_employee_to_location'), false)              as ok_employee_moves_vehicle,
  coalesce((select def like '%''handover''%' from f where proname = 'vehicle_assign_by_handover'), false)               as ok_act_writes_status;
