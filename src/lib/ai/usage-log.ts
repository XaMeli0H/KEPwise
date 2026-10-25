// Единый usage-лог ИИ-вызовов: одна greppable-строка на вызов в логах Vercel.
// inputTokens — кост-эквивалент (для chat: вход + 1.25×запись кэша + 0.1×чтение),
// поэтому стоимость = inputTokens×цена_входа(model) + outputTokens×цена_выхода.
export interface AiUsageLogEntry {
  feature: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  /** Чат ассистента: сколько раз модель искала в справочнике (guide_lookup) за запрос (все ходы цикла). */
  lookups?: number;
}

export function formatAiUsageLog(e: AiUsageLogEntry): string {
  return (
    `[ai-usage] feature=${e.feature} model=${e.model}` +
    ` in=${e.inputTokens} out=${e.outputTokens}` +
    ` cache_read=${e.cacheReadTokens ?? 0} cache_write=${e.cacheCreationTokens ?? 0}` +
    ` lookups=${e.lookups ?? 0}`
  );
}

export function logAiUsage(e: AiUsageLogEntry): void {
  console.log(formatAiUsageLog(e));
}
