// Ключи внешних сервисов: сначала platform_secrets (кабинет владельца),
// иначе env-переменная. Читается ТОЛЬКО на сервере через service-role клиент
// (таблица закрыта RLS без политик). Короткий in-memory кэш, чтобы не ходить
// в БД на каждый вызов ИИ/перевода.

import { createAdminClient } from "@/lib/supabase/admin";

export const SECRET_NAMES = [
  "ANTHROPIC_API_KEY",
  "DEEPL_API_KEY",
  "RESEND_API_KEY",
  // Хост-ключ `/h1` Telematic (KEPgeo, спек 2026-09-26 § 9): им платформа
  // заводит фирмы, выпускает ключи и раздаёт трекеры. Не ключ фирмы и не
  // токен пульта — свой, 32 байта, только сервер.
  "KEPGEO_HOST_KEY",
] as const;
export type SecretName = (typeof SECRET_NAMES)[number];

// Ключи, которые существуют ТОЛЬКО на уровне организации (в кабинет владельца
// и env не попадают): например, JSON с кредами телематики (Reveal/Geotab).
export type OrgSecretName = SecretName | "TELEMATICS_CREDENTIALS";

const CACHE_TTL_MS = 60_000;
const cache = new Map<SecretName, { value: string | null; at: number }>();

/** Сбросить кэш (после изменения ключа в кабинете). */
export function invalidateSecretCache(): void {
  cache.clear();
}

async function readDbSecret(name: SecretName): Promise<string | null> {
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from("platform_secrets")
      .select("value")
      .eq("name", name)
      .maybeSingle();
    const value = typeof data?.value === "string" ? data.value.trim() : "";
    return value || null;
  } catch {
    // нет сервисного ключа / нет таблицы — работаем от env
    return null;
  }
}

/** Значение ключа: кабинет владельца → env → null. */
export async function getSecret(name: SecretName): Promise<string | null> {
  const hit = cache.get(name);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return hit.value ?? process.env[name] ?? null;
  }
  const dbValue = await readDbSecret(name);
  cache.set(name, { value: dbValue, at: Date.now() });
  return dbValue ?? process.env[name] ?? null;
}

export async function secretConfigured(name: SecretName): Promise<boolean> {
  return Boolean(await getSecret(name));
}

export type SecretSource = "cabinet" | "env" | "none";

/** Статус для UI кабинета: источник + маска (значение целиком не отдаём никогда). */
export async function getSecretStatuses(): Promise<
  { name: SecretName; source: SecretSource; mask: string | null }[]
> {
  const dbValues = new Map<string, string>();
  try {
    const admin = createAdminClient();
    const { data } = await admin.from("platform_secrets").select("name, value");
    for (const row of data ?? []) {
      if (typeof row.value === "string" && row.value.trim()) {
        dbValues.set(row.name as string, row.value.trim());
      }
    }
  } catch {
    /* без сервисного ключа покажем только env-статусы */
  }

  return SECRET_NAMES.map((name) => {
    const dbValue = dbValues.get(name);
    const envValue = process.env[name]?.trim();
    const value = dbValue ?? envValue ?? null;
    const source: SecretSource = dbValue ? "cabinet" : envValue ? "env" : "none";
    return { name, source, mask: value ? maskSecret(value) : null };
  });
}

export function maskSecret(value: string): string {
  if (value.length <= 8) return "••••";
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}

// ---------------------------------------------------------------------------
// Per-org ключи (organization_secrets): ключ орги → ключ кабинета → env.
// ---------------------------------------------------------------------------

const orgCache = new Map<string, { value: string | null; at: number }>();

export function invalidateOrgSecretCache(): void {
  orgCache.clear();
}

async function readOrgDbSecret(
  organizationId: string,
  name: OrgSecretName,
): Promise<string | null> {
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from("organization_secrets")
      .select("value")
      .eq("organization_id", organizationId)
      .eq("name", name)
      .maybeSingle();
    const value = typeof data?.value === "string" ? data.value.trim() : "";
    return value || null;
  } catch {
    return null;
  }
}

/** Значение ключа для организации: ключ орги → кабинет → env → null. */
export async function getOrgSecret(
  organizationId: string,
  name: OrgSecretName,
): Promise<string | null> {
  const cacheKey = `${organizationId}:${name}`;
  const hit = orgCache.get(cacheKey);
  let orgValue: string | null;
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    orgValue = hit.value;
  } else {
    orgValue = await readOrgDbSecret(organizationId, name);
    orgCache.set(cacheKey, { value: orgValue, at: Date.now() });
  }
  if (orgValue) return orgValue;
  // Фолбэк в кабинет/env есть только у платформенных ключей.
  return (SECRET_NAMES as readonly string[]).includes(name)
    ? await getSecret(name as SecretName)
    : null;
}

export async function orgSecretConfigured(
  organizationId: string,
  name: OrgSecretName,
): Promise<boolean> {
  return Boolean(await getOrgSecret(organizationId, name));
}

/** Маски per-org ключей для карточек /platform (значения не отдаём никогда). */
export async function getOrgSecretMasks(
  name: OrgSecretName,
): Promise<Map<string, string>> {
  const masks = new Map<string, string>();
  try {
    const admin = createAdminClient();
    const { data } = await admin
      .from("organization_secrets")
      .select("organization_id, value")
      .eq("name", name);
    for (const row of data ?? []) {
      if (typeof row.value === "string" && row.value.trim()) {
        masks.set(row.organization_id as string, maskSecret(row.value.trim()));
      }
    }
  } catch {
    /* без сервисного ключа масок не будет */
  }
  return masks;
}
