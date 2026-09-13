"use server";

import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { allowLoginAttempt, clientKey } from "@/lib/auth/login-rate-limit";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { safeNextPath } from "@/lib/auth/safe-next";
import { authErrorKey } from "@/lib/auth/auth-errors";
import { siteUrl } from "@/lib/site";
import { adminHost, cabinetHref, isAdminHost, requestHost } from "@/lib/auth/admin-host";

export async function signIn(formData: FormData) {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  // Только относительный путь того же origin — иначе ?next=https://evil.com или
  // backslash-обход ?next=/\evil.com уводил бы после входа наружу (open redirect).
  const next = safeNextPath(formData.get("next"));
  const consent = formData.get("consent") === "on";

  // Turnstile (если включён): токен из скрытого поля виджета; проверяет Supabase
  const captchaToken = String(formData.get("cf-turnstile-response") ?? "") || undefined;

  // Админский хост: 10 попыток в минуту на IP (спек 13.09). Клиентский хост
  // лимитирует Turnstile и сам Supabase; здесь дверь к управлению всеми
  // компаниями, замок нужен свой.
  const hdrs = await headers();
  if (isAdminHost(requestHost(hdrs), adminHost()) && !allowLoginAttempt(clientKey(hdrs))) {
    redirect("/login?error=too_many");
  }

  const supabase = await createClient();
  const { data: signedIn, error } = await supabase.auth.signInWithPassword({
    email,
    password,
    options: { captchaToken },
  });

  if (error) {
    // Стабильные коды вместо сырой англ. строки Supabase — страница логина
    // показывает локализованный текст. `next` сохраняем, чтобы после повторного
    // входа вернуться на исходную страницу.
    const code = /captcha/i.test(error.message)
      ? "captcha"
      : /invalid login|invalid cred/i.test(error.message)
        ? "invalid_credentials"
        : "generic";
    const suffix = next !== "/fleet" ? `&next=${encodeURIComponent(next)}` : "";
    redirect(`/login?error=${code}${suffix}`);
  }

  // 2FA: у пользователя включён аутентификатор — пароль даёт только aal1,
  // дальше обязательный код (гейт в (app)-layout не даст пропустить шаг).
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const needsTwoFa = aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2";

  // Галочка согласия на входе = акцепт AVV. Фиксируем для ВЛАДЕЛЬЦА его компании
  // (дата/кто/IP), если ещё не принято. Электронная форма по ст. 28(9).
  if (consent) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      const { data: owned } = await supabase
        .from("organization_members")
        .select("organization_id")
        .eq("user_id", user.id)
        .eq("is_active", true)
        .eq("is_owner", true);
      const ownedIds = (owned ?? []).map((r) => r.organization_id as string);
      // AVV принимает компания, а не депо (127): владелец есть и в дочерних
      // строках, но юридическая запись ложится на головную.
      const { data: org } = ownedIds.length
        ? await supabase
            .from("organizations")
            .select("id, avv_accepted_at")
            .in("id", ownedIds)
            .is("parent_id", null)
            .limit(1)
            .maybeSingle()
        : { data: null };
      if (org) {
        if (!org.avv_accepted_at) {
          const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
          await supabase
            .from("organizations")
            .update({
              avv_accepted_at: new Date().toISOString(),
              avv_accepted_by: user.id,
              avv_accepted_ip: ip,
            })
            .eq("id", org.id);
        }
      }
    }
  }

  // Платформенный админ без выбранной компании приземляется в кабинет.
  let target = next;
  if (next === "/fleet" && signedIn?.user) {
    const store = await cookies();
    const hasActiveOrg = Boolean(store.get("kepwise-active-org")?.value);
    if (!hasActiveOrg) {
      const { data: pa } = await supabase
        .from("platform_admins")
        .select("user_id")
        .eq("user_id", signedIn.user.id)
        .maybeSingle();
      // Кабинет живёт на админском хосте: с клиентского — абсолютный адрес
      // (сессия к хосту привязана, там владелец войдёт заново, уже с 2FA).
      if (pa) target = cabinetHref(requestHost(await headers()));
    }
  }

  if (needsTwoFa && target.startsWith("/")) redirect(`/login/2fa?next=${encodeURIComponent(target)}`);
  redirect(target);
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  // Cookie активного депо/компании не переживает выход: на общем браузере
  // следующий вошедший начинал бы с чужой организации.
  (await cookies()).delete("kepwise-active-org");
  redirect("/login");
}

// «Забыл пароль»: письмо со ссылкой на /auth/reset. По решению владельца
// отвечаем честно («аккаунт не найден»), а не нейтрально: сотрудники часто не
// знают, на какой email их завёл админ. Перебор адресов сдерживают Turnstile
// (капча на каждый запрос) и rate limit Supabase.
export async function requestPasswordReset(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  const captchaToken = String(formData.get("cf-turnstile-response") ?? "") || undefined;
  if (!email) redirect("/login/forgot");

  // Существование аккаунта: admin-список GoTrue с ?filter= (в SDK его нет).
  // generateLink НЕ годится: он ставит recovery_sent_at, и настоящий /recover
  // упирается в кулдаун max_frequency. «Не найден» — только при пустом ответе;
  // любая ошибка проверки = fail-open (просто пытаемся отправить письмо).
  // redirect() бросает NEXT_REDIRECT — держим его ВНЕ try, чтобы catch не съел.
  let notFound = false;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (serviceKey) {
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/admin/users?filter=${encodeURIComponent(email)}`,
        { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` }, cache: "no-store" },
      );
      if (res.ok) {
        const body = (await res.json()) as { users?: { email?: string }[] };
        notFound = Array.isArray(body.users) && body.users.length === 0;
      }
    } catch {
      // Сеть/парсинг — не блокируем восстановление из-за сломанной проверки.
    }
  }
  if (notFound) redirect("/login/forgot?error=notfound");

  // redirectTo — текущий origin (локально 127.0.0.1, на проде kepwise.de);
  // Supabase сверит его со списком Redirect URLs и иначе подставит Site URL.
  const origin = (await headers()).get("origin") ?? siteUrl;

  // Именно implicit-клиент: PKCE-ссылка открывается только в браузере, где её
  // запросили (verifier в куке), а письмо часто читают с другого устройства.
  // Implicit даёт в ссылке hash-токены — их ставит /auth/reset где угодно.
  const supabase = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { auth: { flowType: "implicit", persistSession: false } },
  );
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${origin}/auth/reset`,
    captchaToken,
  });

  if (error) {
    if (/captcha/i.test(error.message)) redirect("/login/forgot?error=captcha");
    // «Не найден» отсюда тоже маппим честно (если probe был пропущен без ключа).
    if (/not.?found/i.test(error.message)) redirect("/login/forgot?error=notfound");
    // Остальное (rate limit, SMTP) — общий текст.
    redirect("/login/forgot?error=generic");
  }
  redirect("/login/forgot?sent=1");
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
    // При включённой CAPTCHA (Turnstile) этот внутренний вход отклоняется без
    // токена — проверку старого пароля мягко пропускаем: пользователь уже
    // аутентифицирован активной сессией, а виджета на этой форме нет.
    if (/captcha/i.test(vErr.message)) {
      console.warn("[changeOwnPassword] captcha enabled — old-password check skipped");
    } else {
      // Только реальный неверный пароль → понятный текст; иное (лимит и т.п.) — как есть.
      return { ok: false, error: /invalid login|invalid cred/i.test(vErr.message) ? "wrongPassword" : vErr.message };
    }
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
  // Сырой текст GoTrue пользователю не показываем — сопоставляем через общий
  // маппер (см. auth-errors.ts), иначе UI замаскирует его в generic "Ошибка".
  if (error) return { ok: false, error: authErrorKey(error.message) };
  return { ok: true };
}
