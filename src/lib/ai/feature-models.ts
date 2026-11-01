// Модель ИИ для каждой функции платформы: настройка владельца (platform_ai_models)
// → env → дефолт функции. Белый список версий — src/lib/assistant/model.ts.
import { createAdminClient } from "@/lib/supabase/admin";
import { AI_MODEL_VERSIONS } from "@/lib/assistant/model";

export type AiFeature = "chat" | "damage" | "complaint" | "import" | "report" | "invoice";

export const AI_FEATURES: AiFeature[] = ["chat", "damage", "complaint", "import", "report", "invoice"];

/** Дефолты подобраны по цене/задаче: чат — баланс, vision повреждений — максимум,
 *  массовый разбор бумаг — дёшево, импорт — точность, отчёт — качество текста,
 *  счёт — структурное извлечение из документа (sonnet: дешевле opus). */
export const FEATURE_DEFAULTS: Record<AiFeature, string> = {
  chat: "claude-sonnet-5",
  damage: "claude-opus-4-8",
  complaint: "claude-haiku-4-5",
  import: "claude-opus-4-8",
  report: "claude-sonnet-4-6",
  invoice: "claude-sonnet-5",
};

const FEATURE_ENV: Record<AiFeature, string | undefined> = {
  chat: process.env.ASSISTANT_MODEL,
  damage: process.env.DAMAGE_MODEL,
  complaint: process.env.COMPLAINT_MODEL,
  import: process.env.IMPORT_MODEL,
  report: process.env.REPORT_MODEL,
  invoice: process.env.INVOICE_MODEL,
};

/** Чистый выбор: сохранённое значение (если из белого списка) → env → дефолт. */
export function resolveFeatureModel(
  feature: AiFeature,
  stored: string | null | undefined,
  env: string | undefined = FEATURE_ENV[feature],
): string {
  if (stored && AI_MODEL_VERSIONS.some((m) => m.value === stored)) return stored;
  return env || FEATURE_DEFAULTS[feature];
}

// Короткий кэш, как у секретов: настройку меняют редко, читают на каждый вызов ИИ.
const cache = new Map<AiFeature, { value: string | null; at: number }>();
const CACHE_TTL_MS = 60_000;

export function invalidateFeatureModelCache(): void {
  cache.clear();
}

export async function getFeatureModel(feature: AiFeature): Promise<string> {
  const hit = cache.get(feature);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return resolveFeatureModel(feature, hit.value);
  }
  let stored: string | null = null;
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from("platform_ai_models")
      .select("model")
      .eq("feature", feature)
      .maybeSingle();
    stored = data?.model ?? null;
  } catch {
    // нет сервисного ключа/таблицы — работаем от env/дефолта
  }
  cache.set(feature, { value: stored, at: Date.now() });
  return resolveFeatureModel(feature, stored);
}

/** Текущие значения всех функций для кабинета (null = дефолт). */
export async function getFeatureModelSettings(): Promise<Record<AiFeature, string | null>> {
  const out: Record<AiFeature, string | null> = {
    chat: null,
    damage: null,
    complaint: null,
    import: null,
    report: null,
    invoice: null,
  };
  try {
    const admin = createAdminClient();
    const { data } = await admin.from("platform_ai_models").select("feature, model");
    for (const row of data ?? []) {
      if ((AI_FEATURES as string[]).includes(row.feature)) {
        out[row.feature as AiFeature] = row.model;
      }
    }
  } catch {
    /* пусто = дефолты */
  }
  return out;
}
