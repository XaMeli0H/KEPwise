// Единая точка создания клиента Claude. Все вызовы модели идут через
// createAiClient — сторож src/lib/qa/ai-client-factory.test.ts не пускает
// `new Anthropic(` больше никуда.
//
// Провайдер выбирается env `AI_PROVIDER`:
//   - "anthropic" (по умолчанию) — прямой API Anthropic, ключ: ключ орги →
//     кабинет владельца → env (getOrgSecret / getSecret);
//   - "bedrock" — Claude в Amazon Bedrock ради резидентности данных по DSGVO:
//     точка `bedrock-runtime` во Франкфурте и географический профиль ЕС (`eu.`).
//     Запрос входит во Франкфурт, обрабатывается в одном из регионов ЕС
//     (Франкфурт, Стокгольм, Милан, Испания, Ирландия, Париж) и ЕС не покидает.
//     Ключи организаций в этом режиме НЕ используются вовсе: данные не должны
//     уходить из ЕС ни в каком исключении. Креды — СВОИ имена в env:
//     AI_BEDROCK_ACCESS_KEY_ID / AI_BEDROCK_SECRET_ACCESS_KEY (ключ пользователя
//     IAM с правом только на профили `eu.`). Стандартные AWS_* не читаем: на
//     Vercel часть этих имён занята самой платформой, а ключ «из окружения» —
//     это вызов не от того аккаунта.
//
// Почему не точка Mantle (`AnthropicBedrockMantle`, была здесь до 15.11.2026):
// во Франкфурте Mantle наши модели не обслуживает, профилей `eu.` у неё нет
// (только один регион — Стокгольм или Ирландия), а Sonnet 4.6 и Opus 4.6 на
// ней нет вовсе. Сверено по карточкам моделей AWS 15.11.2026.
//
// На Bedrock не поддерживаются: Files API, источники картинок по URL, batches,
// подсчёт токенов, верхнеуровневый `cache_control` (у моделей 4.6 и старше —
// только явные метки кэша). Сейчас ни один вызов ими не пользуется — новые
// вызовы обязаны держаться base64 + tool_use и `messages.create`.
import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { AnthropicBedrock } from "@anthropic-ai/bedrock-sdk";
import { getOrgSecret, getSecret } from "@/lib/platform/secrets";
import { createAdminClient } from "@/lib/supabase/admin";

export type AiProvider = "anthropic" | "bedrock";

/** Узкий интерфейс клиента: всё, чем пользуется приложение, — messages.create
 *  (у Bedrock-клиента нет batches и countTokens, поэтому не весь ресурс). */
export type AiClient = { messages: Pick<Anthropic["messages"], "create"> };

export type AiClientOptions = { timeout?: number; maxRetries?: number };

const DEFAULT_BEDROCK_REGION = "eu-central-1";
/** Географический профиль инференса: только ЕС. Не настройка — обещание клиенту. */
const BEDROCK_EU_PROFILE = "eu.";
/** Имя модели в Bedrock там, где оно не равно `anthropic.<короткое имя>`
 *  (карточки моделей AWS, сверено 15.11.2026; живьём — `npm run qa:bedrock`). */
const BEDROCK_BASE_MODEL_IDS: Record<string, string> = {
  "claude-haiku-4-5": "anthropic.claude-haiku-4-5-20251001-v1:0",
  "claude-opus-4-6": "anthropic.claude-opus-4-6-v1",
};

type Env = Record<string, string | undefined>;

/** Модели, которые «размышляют», если запрос об этом молчит (Haiku 5.5, Opus 5).
 *  Размышление тратит тот же max_tokens, что и ответ, — длинный ответ чата или
 *  отчёта обрывается. Старые модели по умолчанию не размышляют. */
const THINKS_BY_DEFAULT = new Set(["claude-haiku-5-5", "claude-opus-5"]);

/** Добавка к запросу со свободным текстом (чат, отчёт): выключить размышление там,
 *  где оно включено по умолчанию (решение владельца №751). Для остальных — пусто:
 *  поле `thinking` старым моделям не шлём, их запрос не меняется. */
export function noThinking(model: string): { thinking?: { type: "disabled" } } {
  return THINKS_BY_DEFAULT.has(model) ? { thinking: { type: "disabled" } } : {};
}

export function aiProvider(env: Env = process.env): AiProvider {
  return env.AI_PROVIDER === "bedrock" ? "bedrock" : "anthropic";
}

/** Регион Bedrock: `AI_BEDROCK_REGION`, по умолчанию Франкфурт. */
export function bedrockRegion(env: Env = process.env): string {
  return env.AI_BEDROCK_REGION?.trim() || DEFAULT_BEDROCK_REGION;
}

/**
 * Идентификатор модели для провайдера. В приложении модели хранятся коротко
 * (`claude-sonnet-5`, см. src/lib/assistant/model.ts) — в учёт расхода идёт
 * именно короткое имя; провайдеру — профиль инференса ЕС: `eu.anthropic.<имя>`.
 * Полный идентификатор принимается только с тем же профилем: `global.` и `us.`
 * увели бы данные из ЕС, поэтому это ошибка, а не «как передали».
 */
export function aiModelId(model: string, env: Env = process.env): string {
  if (aiProvider(env) !== "bedrock") return model;
  if (model.startsWith(`${BEDROCK_EU_PROFILE}anthropic.`)) return model;
  if (model.includes("anthropic.")) throw new Error(`Bedrock: модель «${model}» вне профиля ЕС`);
  return `${BEDROCK_EU_PROFILE}${BEDROCK_BASE_MODEL_IDS[model] ?? `anthropic.${model}`}`;
}

/** Ключ пользователя IAM для Bedrock: оба значения или ничего. */
function bedrockCreds(env: Env): { accessKey: string; secretKey: string } | null {
  const accessKey = env.AI_BEDROCK_ACCESS_KEY_ID?.trim();
  const secretKey = env.AI_BEDROCK_SECRET_ACCESS_KEY?.trim();
  return accessKey && secretKey ? { accessKey, secretKey } : null;
}

/**
 * Можно ли звать модель. bedrock — в env есть ключ IAM (ключ Anthropic не
 * нужен и не учитывается); anthropic — есть ключ.
 */
export function aiConfigured(apiKey: string | null, env: Env = process.env): boolean {
  return aiProvider(env) === "bedrock" ? !!bedrockCreds(env) : !!apiKey;
}

/**
 * Ключ Anthropic: один на фирму (решение владельца 02.11) — ключ ГОЛОВНОЙ фирмы, а нет
 * его — общий ключ кабинета/env. У локации своего ключа нет: она следует за своей
 * фирмой, как и выключатель `aiOrgEnabled`. В режиме bedrock — null без чтения базы:
 * ключи организаций там не используются.
 *
 * До 02.11 ключ искался по id активной локации: депо своего не находило и падало на
 * общий ключ платформы — у фирмы со своим ключом под депо D37 все ИИ-функции отвечали
 * «не удалось», а под головной локацией работали (прод, Sigma Spedition).
 */
export async function aiOrgKey(organizationId: string): Promise<string | null> {
  if (aiProvider() === "bedrock") return null;
  const company = (await headOrganizationId(organizationId)) ?? organizationId;
  return getOrgSecret(company, "ANTHROPIC_API_KEY");
}

/** Головная фирма локации (`parent_id`); у самой фирмы — null. Не прочитали — null. */
async function headOrganizationId(organizationId: string): Promise<string | null> {
  try {
    const admin = createAdminClient();
    const { data } = await admin.from("organizations").select("parent_id").eq("id", organizationId).maybeSingle();
    return (data?.parent_id as string | null | undefined) ?? null;
  } catch {
    return null;
  }
}

/** Платформенный ключ (расход владельца, напр. недельный отчёт). */
export async function aiPlatformKey(): Promise<string | null> {
  if (aiProvider() === "bedrock") return null;
  return getSecret("ANTHROPIC_API_KEY");
}

/**
 * Выключатель ИИ фирмы (216, BetrVG §87): `organizations.ai_enabled`. Галочка
 * живёт на компании — локация (депо) следует за своей компанией, а выключенная
 * у самой локации тоже выключает. Читается сервисным клиентом: ответ нужен и
 * поддержке провайдера, и ночному отчёту, а RLS здесь только мешал бы.
 * Не прочитали — считаем выключенным: обещание фирме важнее удобства.
 */
export async function aiOrgEnabled(organizationId: string): Promise<boolean> {
  try {
    const admin = createAdminClient();
    const { data: org, error } = await admin
      .from("organizations")
      .select("ai_enabled, parent_id")
      .eq("id", organizationId)
      .maybeSingle();
    if (error || !org) return false;
    if (org.ai_enabled === false) return false;
    if (!org.parent_id) return true;
    const { data: head, error: headErr } = await admin
      .from("organizations")
      .select("ai_enabled")
      .eq("id", org.parent_id)
      .maybeSingle();
    if (headErr || !head) return false;
    return head.ai_enabled !== false;
  } catch {
    return false;
  }
}

/**
 * Провайдер упёрся в лимит или деньги — клиенту «ИИ временно недоступен»,
 * владельцу — авто-обращение. Anthropic пишет «usage limits / credit balance»,
 * Bedrock — ThrottlingException / ServiceQuotaExceeded (216).
 */
export function isProviderLimitError(message: string): boolean {
  return /usage limits|credit balance|billing|throttling|servicequotaexceeded|too many (requests|tokens)|rate exceeded/i.test(
    message,
  );
}

/**
 * Anthropic отказал: системный промпт + история + инструменты не влезли в окно модели
 * (Anthropic: «400 … prompt is too long: N tokens > M maximum»; Bedrock: «Input is too long
 * for requested model»). Это не лимит денег и не сбой сети —
 * клиенту свой код `prompt_too_long`, а не общее «Не получилось». Только 400: та же фраза
 * в теле 5xx — уже не про длину.
 */
export function isPromptTooLongError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  const status = (e as { status?: unknown }).status;
  return status === 400 && /prompt is too long|input is too long for requested model/i.test(e.message);
}

export type AiOrgStatus = "ready" | "off" | "unconfigured";

/** Состояние ИИ фирмы: выключен в настройках / не настроен провайдер / готов. */
export async function aiOrgStatus(organizationId: string): Promise<AiOrgStatus> {
  const [enabled, key] = await Promise.all([aiOrgEnabled(organizationId), aiOrgKey(organizationId)]);
  if (!enabled) return "off";
  return aiConfigured(key) ? "ready" : "unconfigured";
}

/** Готов ли ИИ для организации: выключатель фирмы + провайдер. */
export async function aiOrgConfigured(organizationId: string): Promise<boolean> {
  return (await aiOrgStatus(organizationId)) === "ready";
}

/** ИИ фирмы выключен её админом — вызывающий отвечает «выключен в настройках фирмы». */
export class AiDisabledError extends Error {
  readonly code = "ai_disabled";
  constructor() {
    super("ai_disabled");
  }
}

/** Провайдер не настроен (нет ключа / AWS-кредов). */
export class AiNotConfiguredError extends Error {
  readonly code = "not_configured";
  constructor() {
    super("not_configured");
  }
}

/**
 * Клиент модели для данных ФИРМЫ — единственный путь. Выключатель проверяется
 * здесь, а не в каждом роуте: так его не обходят ни роль админа, ни поддержка
 * провайдера, ни новый вызов, о котором забудут (сторож ai-client-factory).
 */
export async function createOrgAiClient(organizationId: string, options: AiClientOptions = {}): Promise<AiClient> {
  const status = await aiOrgStatus(organizationId);
  if (status === "off") throw new AiDisabledError();
  if (status === "unconfigured") throw new AiNotConfiguredError();
  return createAiClient(await aiOrgKey(organizationId), options);
}

/** Клиент для расхода владельца платформы (недельный отчёт) — без данных одной фирмы. */
export async function createPlatformAiClient(options: AiClientOptions = {}): Promise<AiClient> {
  const key = await aiPlatformKey();
  if (!aiConfigured(key)) throw new AiNotConfiguredError();
  return createAiClient(key, options);
}

function createAiClient(apiKey: string | null, options: AiClientOptions = {}): AiClient {
  if (aiProvider() === "bedrock") {
    // apiKey игнорируем намеренно: ключ Anthropic никогда не уходит в Bedrock,
    // а данные — в Anthropic напрямую. Ключ IAM передаём явно: без него клиент
    // взял бы креды «из окружения» — на Vercel это не наш аккаунт.
    const creds = bedrockCreds(process.env);
    if (!creds) throw new AiNotConfiguredError();
    return new AnthropicBedrock({
      awsRegion: bedrockRegion(process.env),
      awsAccessKey: creds.accessKey,
      awsSecretKey: creds.secretKey,
      ...options,
    });
  }
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not configured");
  return new Anthropic({ apiKey, ...options });
}
