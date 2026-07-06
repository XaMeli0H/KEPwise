-- Версия ИИ на аккаунт: выбирает ТОЛЬКО владелец организации (гард в server
-- action), null = дефолт (Sonnet / env ASSISTANT_MODEL). Хранится уровень,
-- не model-id — апгрейд моделей не требует миграции данных.
alter table public.organization_members
  add column ai_model text
  check (ai_model in ('haiku', 'sonnet', 'opus'));
