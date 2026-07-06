// Белый список версий моделей для выбора в кабинете /platform.
// Единственное место добавления новой версии — миграций не требуется.

export const AI_MODEL_VERSIONS: { value: string; label: string }[] = [
  { value: "claude-haiku-4-5", label: "Haiku 4.5" },
  { value: "claude-sonnet-4-6", label: "Sonnet 4.6" },
  { value: "claude-sonnet-5", label: "Sonnet 5" },
  { value: "claude-opus-4-6", label: "Opus 4.6" },
  { value: "claude-opus-4-7", label: "Opus 4.7" },
  { value: "claude-opus-4-8", label: "Opus 4.8" },
];

export function isAllowedAiModel(value: string): boolean {
  return AI_MODEL_VERSIONS.some((m) => m.value === value);
}
