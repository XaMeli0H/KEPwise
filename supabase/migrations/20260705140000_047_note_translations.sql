-- Кэш машинных переводов пользовательских заметок (DeepL). Оригинал остаётся
-- первичной записью (доказательство), перевод — слой поверх только для чтения.
-- Формат jsonb: {"src":"ru","de":"...","en":"..."} — ключи = локали приложения,
-- src — определённый переводчиком язык оригинала. Пишется один раз при фиксации.

alter table public.vehicle_damage_inspections
  add column if not exists culprit_note_i18n jsonb,
  add column if not exists estimate_note_i18n jsonb;

alter table public.vehicle_damage_repairs
  add column if not exists note_i18n jsonb;
