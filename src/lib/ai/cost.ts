// Ориентировочная стоимость токенов ИИ для кабинета /platform.
// Цены Anthropic — в USD за 1M токенов (вход/выход, стандартный тариф API).
// Это ОЦЕНКА, а не факт: ai_usage хранит суммарные вход/выход БЕЗ разбивки по
// моделям, а разные функции идут на разных моделях (src/lib/ai/feature-models.ts).
// Считаем по одной референс-модели (чат — основной потребитель токенов).

export type ModelPrice = { input: number; output: number }; // USD за 1M токенов

// Сверено с https://platform.claude.com/docs/en/about-claude/pricing 10.12.2026.
// Haiku 5.5 — цена для запроса до 100K токенов (выше — $0.50/$2.50; наши запросы короче).
export const MODEL_PRICE_USD_PER_MTOK: Record<string, ModelPrice> = {
  "claude-haiku-4-5": { input: 1, output: 5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-4-6": { input: 3, output: 15 },
  "claude-sonnet-5": { input: 2, output: 10 },
  "claude-opus-4-6": { input: 5, output: 25 },
  "claude-opus-4-7": { input: 5, output: 25 },
  "claude-opus-4-8": { input: 5, output: 25 },
  "claude-opus-5": { input: 5, output: 25 },
};

/** Модель, по которой оцениваем стоимость: чат (Sonnet 5) — основной расход токенов. */
export const COST_REFERENCE_MODEL = "claude-sonnet-5";

/** Грубая конвертация для отображения — Anthropic биллит в USD, продукт считает в €. */
export const USD_PER_EUR = 1.08;

/** Доля выходных токенов, когда разбивки нет (лимит — одно число). Ассистент
 *  «тяжёлый на вход» (большой контекст, короткий ответ), поэтому доля скромная. */
export const ASSUMED_OUTPUT_SHARE = 0.25;

function priceFor(model: string): ModelPrice {
  return MODEL_PRICE_USD_PER_MTOK[model] ?? MODEL_PRICE_USD_PER_MTOK[COST_REFERENCE_MODEL];
}

/** Стоимость известной пары вход/выход, USD. */
export function tokenCostUsd(
  inputTokens: number,
  outputTokens: number,
  model: string = COST_REFERENCE_MODEL,
): number {
  const p = priceFor(model);
  const inp = Math.max(0, inputTokens);
  const out = Math.max(0, outputTokens);
  return (inp / 1_000_000) * p.input + (out / 1_000_000) * p.output;
}

/** То же в евро. */
export function tokenCostEur(
  inputTokens: number,
  outputTokens: number,
  model: string = COST_REFERENCE_MODEL,
): number {
  return tokenCostUsd(inputTokens, outputTokens, model) / USD_PER_EUR;
}

/** Оценка стоимости общего числа токенов (например лимита), когда разбивки нет.
 *  `outputShare` — доля выхода (по умолчанию ASSUMED_OUTPUT_SHARE; можно передать
 *  фактическую долю из реального расхода орг, чтобы оценка шла по её же миксу). */
export function totalTokenCostEur(
  totalTokens: number,
  model: string = COST_REFERENCE_MODEL,
  outputShare: number = ASSUMED_OUTPUT_SHARE,
): number {
  const total = Math.max(0, totalTokens);
  const share = Math.min(1, Math.max(0, outputShare));
  const output = total * share;
  const input = total - output;
  return tokenCostEur(input, output, model);
}
