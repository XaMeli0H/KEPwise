-- Версия ИИ на аккаунт: помимо уровней (haiku/sonnet/opus) разрешаем конкретные
-- версии моделей (claude-sonnet-4-6, claude-opus-4-7, …). Белый список живёт в
-- коде (src/lib/assistant/model.ts) + гард в server action — новая модель не
-- требует миграции. Чек в БД снимаем.
alter table public.organization_members
  drop constraint if exists organization_members_ai_model_check;
