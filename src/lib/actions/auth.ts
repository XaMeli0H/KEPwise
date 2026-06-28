"use server";

import { redirect } from "next/navigation";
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

// Сменить СВОЙ пароль (текущий пользователь). Работает без почты/SMTP.
export async function changeOwnPassword(password: string): Promise<{ ok: boolean; error?: string }> {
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
