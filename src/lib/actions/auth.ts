"use server";

import { redirect } from "next/navigation";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function signIn(formData: FormData) {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const next = String(formData.get("next") ?? "/fleet");

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    redirect(`/login?error=${encodeURIComponent(error.message)}`);
  }

  redirect(next);
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

// Установить сессию из ссылки-приглашения СЕРВЕРНО (куки те же, что при логине — без мигания).
export async function establishInviteSession(input: {
  accessToken?: string;
  refreshToken?: string;
  tokenHash?: string;
  type?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const supabase = await createClient();
  if (input.accessToken && input.refreshToken) {
    const { error } = await supabase.auth.setSession({
      access_token: input.accessToken,
      refresh_token: input.refreshToken,
    });
    return error ? { ok: false, error: error.message } : { ok: true };
  }
  if (input.tokenHash && input.type) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: input.tokenHash,
      type: input.type as "invite" | "recovery" | "email" | "signup",
    });
    return error ? { ok: false, error: error.message } : { ok: true };
  }
  return { ok: false, error: "error" };
}

// Задать СВОЙ пароль без проверки старого — для приглашённых (первый вход по ссылке).
export async function setInitialPassword(password: string): Promise<{ ok: boolean; error?: string }> {
  if (password.trim().length < 6) return { ok: false, error: "passwordTooShort" };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "unauthorized" };
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

// Сменить СВОЙ пароль: проверяем текущий пароль, затем ставим новый. Без почты/SMTP.
export async function changeOwnPassword(
  oldPassword: string,
  newPassword: string,
): Promise<{ ok: boolean; error?: string }> {
  if (newPassword.trim().length < 6) return { ok: false, error: "passwordTooShort" };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) return { ok: false, error: "unauthorized" };

  // Проверка текущего пароля — вход отдельным клиентом, не трогая сессию.
  const verify = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { auth: { persistSession: false } },
  );
  const { error: vErr } = await verify.auth.signInWithPassword({
    email: user.email,
    password: oldPassword,
  });
  if (vErr) {
    // Только реальный неверный пароль → понятный текст; иное (лимит и т.п.) — как есть.
    return { ok: false, error: /invalid login|invalid cred/i.test(vErr.message) ? "wrongPassword" : vErr.message };
  }

  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

// Сменить СВОЙ email (логин) — мгновенно через admin API (без подтверждения по почте).
export async function changeOwnEmail(email: string): Promise<{ ok: boolean; error?: string }> {
  if (!email.trim()) return { ok: false, error: "error" };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "unauthorized" };
  let admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  const { error } = await admin.auth.admin.updateUserById(user.id, {
    email: email.trim(),
    email_confirm: true,
  });
  if (error) {
    if (/registered|already|exists/i.test(error.message)) return { ok: false, error: "emailExists" };
    return { ok: false, error: error.message };
  }
  return { ok: true };
}
