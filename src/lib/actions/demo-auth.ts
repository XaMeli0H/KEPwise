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
import { SCOPE_COOKIE } from "@/lib/auth/scope";
import { setActiveOrgCookie } from "@/lib/auth/active-org-cookie";
import { demoPasswordFor, findDemoVisitorId, readDemoOrgId } from "@/lib/demo/login-server";

/** Минута, для которой аккаунт посетителя уже приведён в порядок в этом экземпляре. */
let preparedMinute = -1;

export async function demoSignIn(formData: FormData) {
  // qa-map: public — вход в публичное демо до сессии; защита — лимит на IP и Turnstile до служебных вызовов.
  const captchaToken = String(formData.get("cf-turnstile-response") ?? "") || undefined;

  // Кнопка одна на всех — лимит на IP всегда, а не только на админском хосте.
  if (!allowLoginAttempt(clientKey(await headers()))) redirect("/login?demo&error=too_many");

  // Без токена капчи — ни одного служебного вызова (QA 30.09): бот, дёргающий
  // действие напрямую, не гоняет админ-API ключом сервиса. Сам токен проверяет
  // Supabase при входе ниже — своей проверки нет намеренно: токен Turnstile
  // одноразовый, и вторая проверка сделала бы вход невозможным.
  if (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY && !captchaToken) redirect("/login?demo&error=captcha");

  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch {
    redirect("/login?demo&error=demo_not_ready");
  }
  const orgId = await readDemoOrgId(admin);
  const userId = orgId ? await findDemoVisitorId() : null;
  if (!orgId || !userId) redirect("/login?demo&error=demo_not_ready");

  // Пароль этой минуты и чистку факторов делаем не чаще раза в минуту на
  // экземпляр: поток нажатий не превращается в поток админ-вызовов.
  const minute = Math.floor(Date.now() / 60_000);
  const password = demoPasswordFor(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "", new Date(minute * 60_000));
  if (preparedMinute !== minute) {

  const { data: factors } = await admin.auth.admin.mfa.listFactors({ userId });
  for (const f of factors?.factors ?? []) {
    const { error } = await admin.auth.admin.mfa.deleteFactor({ userId, id: f.id });
    if (error) console.error("[demoSignIn] MFA factor not removed:", error.message);
  }

  const { error: updErr } = await admin.auth.admin.updateUserById(userId, {
    password,
    email: DEMO_VISITOR_EMAIL,
    email_confirm: true,
  });
  if (updErr) {
    console.error("[demoSignIn] visitor account not prepared:", updErr.message);
    redirect("/login?demo&error=generic");
  }
  preparedMinute = minute;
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
  const store = await cookies();
  // «Все локации» прошлого посетителя не переживает вход.
  store.delete(SCOPE_COOKIE);
  // 30 дней, как раньше; Secure в прод-сборке — общий помощник (08.10).
  setActiveOrgCookie(store, orgId, true);
  redirect("/fleet");
}

/**
 * «Demo neu starten» с экрана кода 2FA: посетитель застрял, потому что другой
 * посетитель включил 2FA. Выходим только в этом браузере (`local`: общий
 * аккаунт, глобальный выход выкинул бы всех) и ведём на /login?demo — там
 * кнопка демо снимет факторы и впустит заново (нужна свежая капча).
 */
export async function demoRestart() {
  // qa-map: public — выход своей демо-сессии в этом браузере; не демо-аккаунт не трогает.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user && isDemoEmail(user.email)) {
    await supabase.auth.signOut({ scope: "local" });
    const store = await cookies();
    store.delete("kepwise-active-org");
    store.delete(SCOPE_COOKIE);
  }
  redirect("/login?demo");
}

