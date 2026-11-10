// src/lib/demo/year/inventory-session.ts — клиент ПОД ПОЛЬЗОВАТЕЛЕМ для частей «инвентарь» и «мастерская».
//
// Зачем: состояние вещи, приход/расход, пересчёт, стадии ремонта и складские партии пишут только
// функции базы (224, 248, 279…): они спрашивают `verified_uid()` — служебный ключ без субъекта им
// не подходит, а флаг транзакции, открывающий прямую правку, снаружи не поставить. Поэтому часть
// входит как живой сотрудник фирмы — так в журнале остаётся честный автор, а правила базы
// работают те же, что у человека. Вход без капчи и без пароля: magic link от служебного ключа,
// обмен токена на сессию — анонимным ключом. Работает и локально, и в функции Vercel.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { YearCtx } from "./context";

const cache = new WeakMap<YearCtx, Map<string, Promise<SupabaseClient>>>();

/** Клиент от имени пользователя `userId` (должен быть участником фирмы). Кэшируется на контекст. */
export function userClient(ctx: YearCtx, userId: string): Promise<SupabaseClient> {
  let byUser = cache.get(ctx);
  if (!byUser) cache.set(ctx, (byUser = new Map()));
  let p = byUser.get(userId);
  if (!p) byUser.set(userId, (p = open(ctx, userId)));
  return p;
}

async function open(ctx: YearCtx, userId: string): Promise<SupabaseClient> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) throw new Error("demo year: нет NEXT_PUBLIC_SUPABASE_URL / ключа для входа сотрудника");
  const { data: u, error: ue } = await ctx.admin.auth.admin.getUserById(userId);
  const email = u?.user?.email;
  if (ue || !email) throw new Error(`demo year: у пользователя ${userId} нет почты (${ue?.message ?? "—"})`);
  const { data: link, error: le } = await ctx.admin.auth.admin.generateLink({ type: "magiclink", email });
  const hashed = link?.properties?.hashed_token;
  if (le || !hashed) throw new Error(`demo year: generateLink ${email}: ${le?.message ?? "нет токена"}`);
  const client = createClient(url, anon, { auth: { autoRefreshToken: false, persistSession: false } });
  const { error: ve } = await client.auth.verifyOtp({ token_hash: hashed, type: "magiclink" });
  if (ve) throw new Error(`demo year: verifyOtp ${email}: ${ve.message}`);
  return client;
}

/** Вызов функции базы от имени пользователя; сбой — с кодом причины. */
export async function rpcAs<T = unknown>(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new Error(`demo year: ${fn}: ${error.message}${error.details ? ` (${error.details})` : ""}`);
  return data as T;
}
