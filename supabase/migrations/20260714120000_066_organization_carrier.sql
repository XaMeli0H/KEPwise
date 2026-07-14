-- 066: профиль перевозчика на организации.
-- Приложение построено вокруг GLS, но по структуре подходит субподрядчику любого
-- перевозчика (DPD, Hermes, DHL, Amazon…). Добавляем carrier, чтобы каждая
-- компания настраивалась под своего перевозчика. Аддитивно и обратносовместимо:
-- существующим ставим 'GLS' (пилот — GLS), поэтому ничего не ломается.
--
-- RLS не трогаем: у organizations уже есть политика «admins can update their
-- organizations» (001) + платформенные политики (034) — они покрывают новую
-- колонку (RLS в Postgres — построчный, не поколоночный).

alter table public.organizations
  add column if not exists carrier text;

update public.organizations
  set carrier = 'GLS'
  where carrier is null;

comment on column public.organizations.carrier is
  'Перевозчик, которого обслуживает компания (GLS/DPD/Hermes/DHL/Amazon/…). Свободный текст с пресетами в UI.';
