// src/lib/demo/login-server.ts — вход в публичное демо (212): готово ли демо,
// кто посетитель, какой у него сейчас пароль. Только сервер: сервисный ключ.
import "server-only";
import { createHmac } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { DEMO_ORG_SECRET, DEMO_RESET_AT_SECRET, DEMO_VISITOR_EMAIL, isDemoEmail } from "./constants";

type Admin = ReturnType<typeof createAdminClient>;

/** Id живой демо-компании из platform_secrets; нет строки или ключа — null. */
export async function readDemoOrgId(admin?: Admin): Promise<string | null> {
  try {
    const client = admin ?? createAdminClient();
    const { data, error } = await client
      .from("platform_secrets")
      .select("value")
      .eq("name", DEMO_ORG_SECRET)
      .maybeSingle();
    if (error) return null;
    const value = typeof data?.value === "string" ? data.value.trim() : "";
    return value || null;
  } catch {
    return null;
  }
}

/** Состояние демо для кабинета платформы: живая компания и время последней сборки. */
export async function readDemoStatus(): Promise<{ orgId: string | null; resetAt: string | null }> {
  try {
    const { data, error } = await createAdminClient()
      .from("platform_secrets")
      .select("name, value")
      .in("name", [DEMO_ORG_SECRET, DEMO_RESET_AT_SECRET]);
    if (error) return { orgId: null, resetAt: null };
    const get = (n: string) => {
      const v = (data ?? []).find((r) => r.name === n)?.value;
      return typeof v === "string" && v.trim() ? v.trim() : null;
    };
    return { orgId: get(DEMO_ORG_SECRET), resetAt: get(DEMO_RESET_AT_SECRET) };
  } catch {
    return { orgId: null, resetAt: null };
  }
}

/** Кнопка «Demo ansehen» видна, только когда демо собрано хотя бы раз. */
export async function demoReady(): Promise<boolean> {
  return Boolean(await readDemoOrgId());
}

/**
 * Id учётной записи посетителя. GoTrue admin-список с ?filter= (в SDK его нет;
 * тот же приём, что в requestPasswordReset): фильтр — подстрока, поэтому
 * сверяем адрес точно.
 */
export async function findDemoVisitorId(): Promise<string | null> {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return null;
  try {
    const res = await fetch(
      `${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/admin/users?filter=${encodeURIComponent(DEMO_VISITOR_EMAIL)}`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` }, cache: "no-store" },
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { users?: { id?: string; email?: string }[] };
    return body.users?.find((u) => isDemoEmail(u.email))?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * Пароль посетителя на текущую минуту: HMAC сервисного ключа по номеру минуты.
 * Каждый вход ставит его заново через admin API — сохранённому паролю не
 * доверяем (посетитель мог сменить его из браузера мимо наших гардов). Общий
 * на минуту, а не случайный на каждый вход: двое, нажавшие «Демо» одновременно,
 * не перебивают пароль друг другу между установкой и входом.
 */
export function demoPasswordFor(secret: string, now: Date): string {
  const minute = Math.floor(now.getTime() / 60_000);
  return createHmac("sha256", secret).update(`kepwise-demo:${minute}`).digest("base64url").slice(0, 32);
}
