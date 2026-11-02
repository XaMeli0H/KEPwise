// Единая точка создания клиента Claude. Все вызовы модели идут через
// createAiClient — сторож src/lib/qa/ai-client-factory.test.ts не пускает
// `new Anthropic(` больше никуда.
//
// Провайдер выбирается env `AI_PROVIDER`:
//   - "anthropic" (по умолчанию) — прямой API Anthropic, ключ: ключ орги →
//     кабинет владельца → env (getOrgSecret / getSecret);
//   - "bedrock" — Claude в Amazon Bedrock (Mantle, регион ЕС) ради резидентности
//     данных по DSGVO. Ключи организаций в этом режиме НЕ используются вовсе:
//     данные не должны уходить из ЕС ни в каком исключении. Креды — стандартные
//     AWS env (AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / AWS_SESSION_TOKEN).
//
// На Bedrock не поддерживаются: structured outputs (output_format), Files API,
// источники картинок по URL, batches. Сейчас ни один вызов ими не пользуется —
// новые вызовы обязаны держаться base64 + tool_use.
import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { AnthropicBedrockMantle } from "@anthropic-ai/bedrock-sdk";
import { getOrgSecret, getSecret } from "@/lib/platform/secrets";
import { createAdminClient } from "@/lib/supabase/admin";

export type AiProvider = "anthropic" | "bedrock";

/** Узкий интерфейс клиента: всё, чем пользуется приложение, — messages. */
export type AiClient = { messages: Anthropic["messages"] };

export type AiClientOptions = { timeout?: number; maxRetries?: number };

const DEFAULT_BEDROCK_REGION = "eu-central-1";
const DEFAULT_BEDROCK_MODEL_PREFIX = "eu.anthropic.";

type Env = Record<string, string | undefined>;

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
 * именно короткое имя; провайдеру — с префиксом профиля инференса ЕС.
 */
export function aiModelId(model: string, env: Env = process.env): string {
  if (aiProvider(env) !== "bedrock") return model;
  if (model.includes("anthropic.")) return model; // уже полный идентификатор
  const prefix = env.AI_BEDROCK_MODEL_PREFIX ?? DEFAULT_BEDROCK_MODEL_PREFIX;
  return `${prefix}${model}`;
}

function bedrockCredsPresent(env: Env): boolean {
  return (
    (!!env.AWS_ACCESS_KEY_ID && !!env.AWS_SECRET_ACCESS_KEY) || !!env.AWS_BEARER_TOKEN_BEDROCK
  );
}

/**
 * Можно ли звать модель. bedrock — есть AWS-креды в env (ключ Anthropic не
 * нужен и не учитывается); anthropic — есть ключ.
 */
export function aiConfigured(apiKey: string | null, env: Env = process.env): boolean {
  return aiProvider(env) === "bedrock" ? bedrockCredsPresent(env) : !!apiKey;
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
    const env = process.env;
    // apiKey игнорируем намеренно: ключ Anthropic никогда не уходит в Bedrock,
    // а данные — в Anthropic напрямую.
    const explicit =
      env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY
        ? {
            awsAccessKey: env.AWS_ACCESS_KEY_ID,
            awsSecretAccessKey: env.AWS_SECRET_ACCESS_KEY,
            awsSessionToken: env.AWS_SESSION_TOKEN ?? null,
          }
        : {};
    return new AnthropicBedrockMantle({
      awsRegion: bedrockRegion(env),
      ...explicit,
      ...options,
    });
  }
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not configured");
  return new Anthropic({ apiKey, ...options });
}
