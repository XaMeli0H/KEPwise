// Выбор модели ассистента: уровень аккаунта (ставит владелец) → env → дефолт.
// Храним уровень, не model-id: апгрейд моделей — правка одной карты здесь.
import type { AiModelTier } from "@/types/database";

const TIER_MODEL: Record<AiModelTier, string> = {
  haiku: "claude-haiku-4-5",
  sonnet: "claude-sonnet-5",
  opus: "claude-opus-4-8",
};

export function resolveAssistantModel(
  tier: AiModelTier | null | undefined,
  envDefault: string | undefined,
): string {
  if (tier && tier in TIER_MODEL) return TIER_MODEL[tier];
  return envDefault || TIER_MODEL.sonnet;
}
