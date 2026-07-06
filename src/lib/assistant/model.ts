// Выбор модели ассистента: значение аккаунта (ставит владелец платформы) →
// env → дефолт. Аккаунт может хранить уровень («sonnet») или конкретную версию
// («claude-opus-4-7»). Белый список — единственное место, где добавляется
// новая модель; миграций не требуется (чек в БД снят миграцией 056).

/** Уровень → актуальная модель уровня (алиасы обновляем при апгрейдах). */
const TIER_MODEL: Record<string, string> = {
  haiku: "claude-haiku-4-5",
  sonnet: "claude-sonnet-5",
  opus: "claude-opus-4-8",
};

/** Конкретные версии, разрешённые к выбору в /platform. */
export const AI_MODEL_VERSIONS: { value: string; label: string }[] = [
  { value: "claude-haiku-4-5", label: "Haiku 4.5" },
  { value: "claude-sonnet-4-6", label: "Sonnet 4.6" },
  { value: "claude-sonnet-5", label: "Sonnet 5" },
  { value: "claude-opus-4-6", label: "Opus 4.6" },
  { value: "claude-opus-4-7", label: "Opus 4.7" },
  { value: "claude-opus-4-8", label: "Opus 4.8" },
];

/** Значение валидно для хранения в organization_members.ai_model? */
export function isAllowedAiModel(value: string): boolean {
  return value in TIER_MODEL || AI_MODEL_VERSIONS.some((m) => m.value === value);
}

export function resolveAssistantModel(
  stored: string | null | undefined,
  envDefault: string | undefined,
): string {
  if (stored && stored in TIER_MODEL) return TIER_MODEL[stored];
  if (stored && AI_MODEL_VERSIONS.some((m) => m.value === stored)) return stored;
  return envDefault || TIER_MODEL.sonnet;
}
