-- 097: машину с подписанными документами удалить нельзя — только в архив.
--
-- Удаление машины каскадом уносило четырнадцать таблиц, включая подписанные
-- акты передачи и протоколы осмотра повреждений. Это доказательная база: по
-- HGB её хранят десять лет, а восстановить нечем — подписи и хэши отчётов
-- исчезали вместе со строкой.
--
-- В 094 удаление уже отдано только администратору. Но и администратор не
-- должен стирать подпись случайно: архив закрывает все житейские случаи, а
-- удаление насовсем остаётся для GDPR — и тогда сперва надо осознанно убрать
-- сами документы.
--
-- Механизм: у подписанных сущностей меняем каскад на запрет. Ошибка будет
-- внятной — приложение переводит её в «сначала архивируй».

begin;

-- Акты передачи: подписи водителя и представителя фирмы, хэш отчёта.
alter table public.vehicle_handovers
  drop constraint if exists vehicle_handovers_vehicle_id_fkey;
alter table public.vehicle_handovers
  add constraint vehicle_handovers_vehicle_id_fkey
  foreign key (vehicle_id) references public.vehicles (id) on delete restrict;

-- Протоколы осмотра повреждений: подписи и хэш отчёта.
alter table public.vehicle_damage_inspections
  drop constraint if exists vehicle_damage_inspections_vehicle_id_fkey;
alter table public.vehicle_damage_inspections
  add constraint vehicle_damage_inspections_vehicle_id_fkey
  foreign key (vehicle_id) references public.vehicles (id) on delete restrict;

-- Страховые полисы: с ними уходит история взносов, закрытая в 092 и 096.
alter table public.insurance_policies
  drop constraint if exists insurance_policies_vehicle_id_fkey;
alter table public.insurance_policies
  add constraint insurance_policies_vehicle_id_fkey
  foreign key (vehicle_id) references public.vehicles (id) on delete restrict;

commit;
