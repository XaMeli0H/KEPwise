"use server";

// Вход в публичное демо (212): кнопка «Demo ansehen» на /login. Один общий
// аккаунт посетителя, пароль человек не вводит. Перед каждым входом аккаунт
// приводится в порядок сервисным ключом: снимаются чужие факторы 2FA (кто-то
// мог включить 2FA из браузера и запереть всех остальных), пароль ставится
// заново, почта входа возвращается к DEMO_VISITOR_EMAIL. Сам вход — обычный
// signInWithPassword с тем же токеном Turnstile, что у формы: без капчи
// кнопка была бы открытой дверью для ботов.
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { allowLoginAttempt, clientKey } from "@/lib/auth/login-rate-limit";
import { DEMO_VISITOR_EMAIL, isDemoEmail } from "@/lib/demo/constants";
import { demoPasswordFor, findDemoVisitorId, readDemoOrgId } from "@/lib/demo/login-server";

export async function demoSignIn(formData: FormData) {
  const captchaToken = String(formData.get("cf-turnstile-response") ?? "") || undefined;

  // Кнопка одна на всех — лимит на IP всегда, а не только на админском хосте.
  if (!allowLoginAttempt(clientKey(await headers()))) redirect("/login?demo&error=too_many");

  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch {
    redirect("/login?demo&error=demo_not_ready");
  }
  const orgId = await readDemoOrgId(admin);
  const userId = orgId ? await findDemoVisitorId() : null;
  if (!orgId || !userId) redirect("/login?demo&error=demo_not_ready");

  // Факторы 2FA посетителя — все, включая неподтверждённые.
  const { data: factors } = await admin.auth.admin.mfa.listFactors({ userId });
  for (const f of factors?.factors ?? []) {
    const { error } = await admin.auth.admin.mfa.deleteFactor({ userId, id: f.id });
    if (error) console.error("[demoSignIn] MFA factor not removed:", error.message);
  }

  const password = demoPasswordFor(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "", new Date());
  const { error: updErr } = await admin.auth.admin.updateUserById(userId, {
    password,
    email: DEMO_VISITOR_EMAIL,
    email_confirm: true,
  });
  if (updErr) {
    console.error("[demoSignIn] visitor account not prepared:", updErr.message);
    redirect("/login?demo&error=generic");
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: DEMO_VISITOR_EMAIL,
    password,
    options: { captchaToken },
  });
  if (error) {
    const code = /captcha/i.test(error.message) ? "captcha" : "generic";
    redirect(`/login?demo&error=${code}`);
  }

  // Активная организация — живая демо-компания. Кука от вчерашней (удалённой)
  // сессия и так заменила бы первым членством; ставим явно, чтобы не зависеть
  // от порядка членств.
  (await cookies()).set("kepwise-active-org", orgId, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  redirect("/fleet");
}

/**
 * «Demo neu starten» с экрана кода 2FA: посетитель застрял, потому что другой
 * посетитель включил 2FA. Выходим только в этом браузере (`local`: общий
 * аккаунт, глобальный выход выкинул бы всех) и ведём на /login?demo — там
 * кнопка демо снимет факторы и впустит заново (нужна свежая капча).
 */
export async function demoRestart() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user && isDemoEmail(user.email)) {
    await supabase.auth.signOut({ scope: "local" });
    (await cookies()).delete("kepwise-active-org");
  }
  redirect("/login?demo");
}
