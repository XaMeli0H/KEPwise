"use server";

import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { allowLoginAttempt, clientKey } from "@/lib/auth/login-rate-limit";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { START_PATH, safeNextPath } from "@/lib/auth/safe-next";
import { authErrorKey } from "@/lib/auth/auth-errors";
import { type EmailChangeOutcome, verifyOutcome } from "@/lib/auth/email-change-outcome";
import { amrOf, isFreshLinkSession, isRecentLogin } from "@/lib/auth/recent-auth";
import { verifyOwnPassword } from "@/lib/auth/verify-password";
import { sendEmail } from "@/lib/email/send";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { trustedOrigin } from "@/lib/auth/trusted-origin";
import { PUSH_DEVICE_COOKIE } from "@/lib/push/cookie";
import { adminHost, cabinetHref, isAdminHost, requestHost } from "@/lib/auth/admin-host";
import { getSessionContext, isDemoSession } from "@/lib/auth/session";
import { isDemoEmail } from "@/lib/demo/constants";
import { SCOPE_COOKIE } from "@/lib/auth/scope";

/**
 * Публичное демо (212): свой пароль, почту входа и пароль «из письма» там не
 * меняют — аккаунт общий, смена заперла бы всех следующих посетителей. Сам
 * посетитель узнаётся по адресу, остальные — по демо-компании в сессии.
 */
async function demoAccountLocked(email: string | null | undefined): Promise<boolean> {
  if (isDemoEmail(email)) return true;
  return isDemoSession(await getSessionContext().catch(() => null));
}

export async function signIn(formData: FormData) {
  // qa-map: public — вход до сессии; защита — Turnstile, лимит на админском хосте и сам GoTrue.
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  // Только относительный путь того же origin — иначе ?next=https://evil.com или
  // backslash-обход ?next=/\evil.com уводил бы после входа наружу (open redirect).
  const next = safeNextPath(formData.get("next"));
  const consent = formData.get("consent") === "on";
  // Вторая галочка — согласие на ИИ (05.11): необязательная. `aiAuto` — галочку поставила
  // память устройства, а не рука человека в этот раз: отозванное в профиле согласие она
  // молча не возвращает (ст. 7(3) DSGVO — отзыв так же прост, как и согласие).
  const aiConsent = formData.get("aiConsent") === "on";
  const aiAuto = formData.get("aiAuto") === "1";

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
    const suffix = next !== START_PATH ? `&next=${encodeURIComponent(next)}` : "";
    redirect(`/login?error=${code}${suffix}`);
  }

  // Вход начинается с одной локации: «Все локации» прошлой сессии (возможно,
  // другого человека на общем браузере) не переживает вход.
  (await cookies()).delete(SCOPE_COOKIE);

  // 2FA: у пользователя включён аутентификатор — пароль даёт только aal1,
  // дальше обязательный код (гейт в (app)-layout не даст пропустить шаг).
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const needsTwoFa = aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2";

  // Галочка согласия на входе = акцепт AVV (ст. 28(9)). У кого включён второй
  // фактор, сессия сейчас на aal1, а с 197 база на aal1 ему не отдаёт и не
  // пишет ни строки фирмы — запись молча потерялась бы. Поэтому ему согласие
  // откладываем в короткую httpOnly-куку, а пишем после кода
  // (`completeLoginConsent`, зовёт экран кода). Без фактора — сразу, как было.
  if (consent) {
    if (needsTwoFa) {
      (await cookies()).set(AVV_PENDING_COOKIE, "1", {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 15 * 60,
      });
    } else {
      await recordAvvConsent(supabase);
    }
  }
  // Согласие на ИИ: у кого второй фактор — после кода (та же причина, что у AVV выше).
  if (aiConsent) {
    if (needsTwoFa) {
      (await cookies()).set(AI_PENDING_COOKIE, aiAuto ? "auto" : "1", {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 15 * 60,
      });
    } else {
      await recordAiConsent(supabase, aiAuto);
    }
  }

  // Платформенный админ без выбранной компании приземляется в кабинет.
  let target = next;
  if (next === START_PATH && signedIn?.user) {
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

/** Согласие с AVV, отложенное до второго фактора (signIn → /login/2fa). */
const AVV_PENDING_COOKIE = "kepwise-avv-pending";
/** Согласие на ИИ, отложенное до второго фактора; «auto» — галочку поставила память устройства. */
const AI_PENDING_COOKIE = "kepwise-ai-pending";

/**
 * Согласие на ИИ со входа (05.11) — в профиль, тем же смыслом дат, что `setAiConsent`
 * (272): уже согласен — дату не трогаем; отозвал — возвращаем, только если галочку в этот
 * раз поставил сам человек, а не память устройства. `false` — записать не удалось.
 */
async function recordAiConsent(supabase: Awaited<ReturnType<typeof createClient>>, auto: boolean): Promise<boolean> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || isDemoEmail(user.email ?? "")) return true; // демо — общий аккаунт, согласие в куке (диалог)
  const { data: profile, error: readErr } = await supabase
    .from("profiles")
    .select("ai_consent_at, ai_consent_revoked_at")
    .eq("id", user.id)
    .maybeSingle();
  if (readErr || !profile) return false;
  if (profile.ai_consent_at && !profile.ai_consent_revoked_at) return true;
  if (profile.ai_consent_revoked_at && auto) return true;
  // `.select("id")`: ноль строк без ошибки = отказ RLS, а не «записано».
  const { data: written, error } = await supabase
    .from("profiles")
    .update({ ai_consent_at: new Date().toISOString(), ai_consent_revoked_at: null })
    .eq("id", user.id)
    .select("id");
  return !error && Boolean(written?.length);
}

/**
 * Фиксирует AVV для ВЛАДЕЛЬЦА его компании (дата/кто/IP), если ещё не принято.
 * AVV принимает компания, а не депо (127): владелец есть и в дочерних строках,
 * но юридическая запись ложится на головную. `false` — записать не удалось.
 */
async function recordAvvConsent(supabase: Awaited<ReturnType<typeof createClient>>): Promise<boolean> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return false;
  const { data: owned, error: ownedErr } = await supabase
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", user.id)
    .eq("is_active", true)
    .eq("is_owner", true);
  if (ownedErr) return false;
  const ownedIds = (owned ?? []).map((r) => r.organization_id as string);
  if (!ownedIds.length) return true; // не владелец — принимать нечего
  const { data: org, error: orgErr } = await supabase
    .from("organizations")
    .select("id, avv_accepted_at")
    .in("id", ownedIds)
    .is("parent_id", null)
    .limit(1)
    .maybeSingle();
  if (orgErr) return false;
  if (!org || org.avv_accepted_at) return true;
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  // `.select("id")`: ноль строк без ошибки = отказ RLS, а не «записано».
  const { data: written, error } = await supabase
    .from("organizations")
    .update({ avv_accepted_at: new Date().toISOString(), avv_accepted_by: user.id, avv_accepted_ip: ip })
    .eq("id", org.id)
    .select("id");
  return !error && Boolean(written?.length);
}

/**
 * Второй шаг входа пройден: дописать согласие с AVV, отложенное в `signIn`.
 * Зовёт экран кода сразу после успешной проверки. Без куки — ничего не делает.
 */
export async function completeLoginConsent(): Promise<{ ok: boolean }> {
  // qa-map: public — дописывает согласие СВОЕЙ сессии только на aal2 и только по своей куке.
  const store = await cookies();
  const avvPending = store.get(AVV_PENDING_COOKIE)?.value === "1";
  const aiPending = store.get(AI_PENDING_COOKIE)?.value;
  if (!avvPending && !aiPending) return { ok: true };
  const supabase = await createClient();
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel !== "aal2") return { ok: false };
  let ok = true;
  if (avvPending) {
    const avvOk = await recordAvvConsent(supabase);
    // Не записалось — куку оставляем: следующий вход с галочкой повторит.
    if (avvOk) store.delete(AVV_PENDING_COOKIE);
    else console.error("[auth] AVV consent after 2FA not recorded");
    ok &&= avvOk;
  }
  if (aiPending) {
    const aiOk = await recordAiConsent(supabase, aiPending === "auto");
    if (aiOk) store.delete(AI_PENDING_COOKIE);
    else console.error("[auth] AI consent after 2FA not recorded");
    ok &&= aiOk;
  }
  return { ok };
}

export async function signOut() {
  // qa-map: public — выход своей сессии; чужого ничего не трогает.
  const supabase = await createClient();
  // Push этого устройства (203, Р14): подписку удаляем ДО выхода, пока сессия
  // ещё своя, — на общем планшете следующий вошедший не получит чужих
  // уведомлений. Не удалилось — ночная уборка и переход подписки к вошедшему
  // (`push_subscribe`) доберут; выход из-за этого не задерживаем.
  const store = await cookies();
  const pushDevice = store.get(PUSH_DEVICE_COOKIE)?.value;
  if (pushDevice) {
    const { error: pushErr } = await supabase.from("push_subscriptions").delete().eq("id", pushDevice).select("id");
    if (pushErr) console.error("[auth] push subscription not removed on sign-out:", pushErr.message);
    store.delete(PUSH_DEVICE_COOKIE);
  }
  // Демо-посетитель — один аккаунт на всех: глобальный выход выкинул бы из
  // демо каждого, кто сейчас в нём. Ему — выход только в этом браузере.
  const {
    data: { user: leaving },
  } = await supabase.auth.getUser();
  await supabase.auth.signOut(isDemoEmail(leaving?.email) ? { scope: "local" } : undefined);
  // Cookie активного депо/компании не переживает выход: на общем браузере
  // следующий вошедший начинал бы с чужой организации. Метка «Все локации» —
  // туда же.
  store.delete("kepwise-active-org");
  store.delete(SCOPE_COOKIE);
  redirect("/login");
}

// «Забыл пароль»: письмо со ссылкой на /auth/reset. По решению владельца
// отвечаем честно («аккаунт не найден»), а не нейтрально: сотрудники часто не
// знают, на какой email их завёл админ. Перебор адресов сдерживают Turnstile
// (капча на каждый запрос) и rate limit Supabase.
export async function requestPasswordReset(formData: FormData) {
  // qa-map: public — сброс пароля до сессии; защита — Turnstile и лимит Supabase.
  const email = String(formData.get("email") ?? "").trim();
  const captchaToken = String(formData.get("cf-turnstile-response") ?? "") || undefined;
  if (!email) redirect("/login/forgot");
  // Демо (212): адреса .invalid писем не получают, а «аккаунт не найден» выдал
  // бы устройство демо. Молча отвечаем, как будто письмо ушло.
  if (email.toLowerCase().endsWith("@kepwise.invalid")) redirect("/login/forgot?sent=1");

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

  // redirectTo — текущий origin (локально 127.0.0.1, на проде kepwise.de или кабинет
  // платформы), но только из своего списка: заголовок присылает клиент. Supabase
  // сверит адрес ещё раз со списком Redirect URLs — это второй слой, не единственный.
  const origin = trustedOrigin((await headers()).get("origin"));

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
//
// M5 (прогон 27.09): результат раньше не проверялся, и по устаревшей ссылке
// человек видел форму пароля — а если в браузере уже был вошедший ДРУГОЙ
// человек, форма ставила пароль ЕМУ. Теперь: отказ ссылки — код для экрана
// «ссылка устарела»; чужая сессия, которую заменила ссылка, гасится (только
// она, `local`) вместе с cookie активной фирмы — та принадлежала прежнему.
export async function establishInviteSession(input: {
  accessToken?: string;
  refreshToken?: string;
  tokenHash?: string;
  type?: string;
}): Promise<{ ok: boolean; error?: string; email?: string }> {
  // qa-map: public — сессия из ссылки письма; право даёт сам токен, GoTrue его проверяет.
  const supabase = await createClient();
  const { data: prev } = await supabase.auth.getSession();
  const prevUserId = prev.session?.user?.id ?? null;
  const prevToken = prev.session?.access_token ?? null;

  let userId: string | null = null;
  let email: string | null = null;
  if (input.accessToken && input.refreshToken) {
    const { data, error } = await supabase.auth.setSession({
      access_token: input.accessToken,
      refresh_token: input.refreshToken,
    });
    if (error || !data.user) return { ok: false, error: "inviteLinkInvalid" };
    userId = data.user.id;
    email = data.user.email ?? null;
  } else if (input.tokenHash && input.type) {
    const allowed = ["invite", "recovery", "email", "signup", "magiclink"] as const;
    const type = allowed.find((a) => a === input.type);
    if (!type) return { ok: false, error: "inviteLinkInvalid" };
    const { data, error } = await supabase.auth.verifyOtp({ token_hash: input.tokenHash, type });
    if (error || !data.user) return { ok: false, error: "inviteLinkInvalid" };
    userId = data.user.id;
    email = data.user.email ?? null;
  } else {
    return { ok: false, error: "inviteLinkInvalid" };
  }

  if (prevUserId && prevUserId !== userId) {
    // Куки уже заменены сессией из ссылки; прежнюю сессию гасим на сервере,
    // чтобы её refresh-токен не жил дальше в этом браузере.
    const store = await cookies();
    store.delete("kepwise-active-org");
    store.delete(SCOPE_COOKIE);
    if (prevToken) {
      try {
        const { error } = await createAdminClient().auth.admin.signOut(prevToken, "local");
        if (error) console.warn("[establishInviteSession] previous session not revoked:", error.message);
      } catch {
        // без сервисного ключа — прежняя сессия просто истечёт сама
      }
    }
  }
  return { ok: true, email: email ?? undefined };
}

/**
 * Можно ли в этой сессии задать пароль без старого (страница открыта повторно,
 * токена в адресе уже нет). Та же проверка, что в `setInitialPassword`, —
 * экран не показывает форму, которую сервер всё равно отклонит.
 */
export async function linkSessionStatus(): Promise<{ ok: boolean; email?: string }> {
  // qa-map: public — только читает свою сессию (свежая ли она из письма), ничего не пишет.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false };
  const { data } = await supabase.auth.getClaims();
  if (!isFreshLinkSession(amrOf(data?.claims), Math.floor(Date.now() / 1000))) return { ok: false };
  return { ok: true, email: user.email ?? undefined };
}

// Задать СВОЙ пароль без проверки старого — только сессии из письма
// (приглашение или «Забыли пароль?»), не старше часа (M3, 27.09). Раньше —
// любой сессии: кто сел за чужой открытый браузер, открывал /auth/callback и
// ставил владельцу свой пароль.
export async function setInitialPassword(password: string): Promise<{ ok: boolean; error?: string }> {
  if (password.trim().length < 6) return { ok: false, error: "passwordTooShort" };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "unauthorized" };
  if (await demoAccountLocked(user.email)) return { ok: false, error: "errDemoRestricted" };
  const { data } = await supabase.auth.getClaims();
  if (!isFreshLinkSession(amrOf(data?.claims), Math.floor(Date.now() / 1000))) {
    return { ok: false, error: "errPasswordLinkOnly" };
  }
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { ok: false, error: authErrorKey(error.message) };
  return { ok: true };
}

/**
 * Подтвердить, что за экраном — владелец аккаунта: текущий пароль проверяется
 * на сервере (капча к такой проверке не применяется, см. verify-password.ts).
 * Проверить не удалось — пускаем только только что вошедшего (10 минут), иначе
 * просим войти заново. Пропуска проверки, как до 27.09, больше нет.
 */
async function confirmOwnPassword(
  supabase: Awaited<ReturnType<typeof createClient>>,
  email: string,
  password: string,
): Promise<string | null> {
  const check = await verifyOwnPassword(email, password);
  if (check === "ok") return null;
  if (check === "wrong") return "wrongPassword";
  if (check === "rate_limited") return "loginErrorTooMany";
  const { data } = await supabase.auth.getClaims();
  if (isRecentLogin(amrOf(data?.claims), Math.floor(Date.now() / 1000))) return null;
  return "errReauthRequired";
}

// Проверить СВОЙ пароль, ничего не меняя: перед тем как положить его в Keychain
// для входа по Face ID (Профиль, § 7 спека Face ID). Сессия человека не трогается —
// `verifyOwnPassword` гасит свою временную. «Проверить не удалось» — отказ, не «ok».
// На успех отдаём почту входа из сессии: клиент кладёт в Keychain её, а не адрес,
// с которым страница отрисовалась (почту могли сменить на той же странице).
export async function checkOwnPassword(password: string): Promise<{ ok: boolean; error?: string; email?: string }> {
  const session = await getSessionContext();
  if (!session?.email) return { ok: false, error: "unauthorized" };
  if (isDemoEmail(session.email) || isDemoSession(session)) return { ok: false, error: "errDemoRestricted" };
  const check = await verifyOwnPassword(session.email, password);
  if (check === "ok") return { ok: true, email: session.email };
  if (check === "wrong") return { ok: false, error: "wrongPassword" };
  if (check === "rate_limited") return { ok: false, error: "loginErrorTooMany" };
  return { ok: false, error: "error" };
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
  if (await demoAccountLocked(user.email)) return { ok: false, error: "errDemoRestricted" };
  // Без кода 2FA у того, кто фактор включил, — ничего (28.09): угнанный пароль
  // не должен сам себя менять, оставляя хозяина без входа.
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") return { ok: false, error: "errTwoFaCodeRequired" };

  const refusal = await confirmOwnPassword(supabase, user.email, oldPassword);
  if (refusal) return { ok: false, error: refusal };

  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) return { ok: false, error: authErrorKey(error.message) };
  return { ok: true };
}

// Сменить СВОЙ email (логин). С 27.09 (M3): текущий пароль, код 2FA у тех, кто
// его включил, и письмо на СТАРЫЙ адрес — иначе угнанная сессия меняла почту
// входа, а с ней и «Забыли пароль?», и хозяин узнавал об этом, только не сумев войти.
//
// С 13.11 (проверка безопасности, строка 60) адрес не меняется сразу: раньше
// служебный ключ ставил новый адрес «подтверждённым», и любой аккаунт мог записать
// на себя чужой ящик — а фирма, позже пригласив этот адрес, молча прикрепляла к
// себе захватчика. Теперь заявку подаёт сам человек своей сессией, GoTrue шлёт на
// НОВЫЙ адрес ссылку (шаблон supabase/templates/email-change.html → /auth/email-change),
// и адрес меняется только по ней. `pending: true` — письмо ушло; без него — адрес
// тот же (или GoTrue сменил его сразу, если в проекте отключено подтверждение).
export async function changeOwnEmail(
  email: string,
  currentPassword = "",
): Promise<{ ok: boolean; error?: string; pending?: boolean }> {
  const next = email.trim();
  if (!next) return { ok: false, error: "error" };
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) return { ok: false, error: "unauthorized" };
  if (await demoAccountLocked(user.email)) return { ok: false, error: "errDemoRestricted" };
  if (next.toLowerCase() === user.email.toLowerCase()) return { ok: true };

  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") return { ok: false, error: "errTwoFaCodeRequired" };
  if (!currentPassword) return { ok: false, error: "wrongPassword" };
  const refusal = await confirmOwnPassword(supabase, user.email, currentPassword);
  if (refusal) return { ok: false, error: refusal };

  const oldEmail = user.email;
  // redirect_to нужен только письму из шаблона Supabase по умолчанию (наш шаблон
  // ведёт на {{ .SiteURL }}/auth/email-change сам); origin — только из своего списка.
  const origin = trustedOrigin((await headers()).get("origin"));
  const { data: updated, error } = await supabase.auth.updateUser(
    { email: next },
    { emailRedirectTo: `${origin}/auth/email-change` },
  );
  // Сырой текст GoTrue пользователю не показываем — сопоставляем через общий
  // маппер (см. auth-errors.ts): адрес занят, лимит писем, неверный адрес.
  if (error) return { ok: false, error: authErrorKey(error.message) };
  const changedNow = updated.user?.email?.toLowerCase() === next.toLowerCase();

  // Письмо на старый адрес — best-effort: заявка уже принята, и отказ почтового
  // сервиса не повод говорить человеку «не получилось». Текст говорит правду о
  // моменте: пока ссылка не открыта, старый адрес действует.
  const { data: prof } = await supabase.from("profiles").select("locale").eq("id", user.id).maybeSingle();
  const locale = resolveLocale(prof?.locale as string | null | undefined);
  const [subject, body, notYou] = changedNow
    ? ["mailEmailChangedSubject", "mailEmailChangedBody", "mailEmailChangedNotYou"]
    : ["mailEmailChangeRequestedSubject", "mailEmailChangeRequestedBody", "mailEmailChangeRequestedNotYou"];
  const sent = await sendEmail(
    oldEmail,
    t(locale, subject),
    `<p>${escapeHtml(tFormat(locale, body, { email: next }))}</p>` + `<p>${escapeHtml(t(locale, notYou))}</p>`,
  );
  if (!sent) console.warn("[changeOwnEmail] notice to the old address not sent (mail not configured or refused)");
  return changedNow ? { ok: true } : { ok: true, pending: true };
}

/**
 * Ссылка из письма «смена почты входа» (/auth/email-change?token_hash=…).
 * Проверяет одноразовый хэш клиентом БЕЗ сохранения сессии: ссылку могли открыть
 * на чужом компьютере, и вход там оставаться не должен — человек потом входит
 * обычным образом. Сессию, которую GoTrue выдал на успех, тут же гасим.
 * Зовётся из браузера после загрузки страницы, а не при отрисовке на сервере:
 * почтовые сканеры открывают ссылки GET-запросом и сжигали бы одноразовый токен.
 */
export async function confirmEmailChange(tokenHash: string): Promise<{ outcome: EmailChangeOutcome }> {
  // qa-map: public — ссылка из письма смены почты; право даёт сам одноразовый токен, GoTrue его проверяет.
  const hash = String(tokenHash ?? "").trim();
  if (!hash || hash.length > 256) return { outcome: "invalid" };
  const client = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
  );
  const { data, error } = await client.auth.verifyOtp({ token_hash: hash, type: "email_change" });
  const outcome = verifyOutcome({ error, user: data.user, session: data.session });
  if (data.session) {
    try {
      await client.auth.signOut({ scope: "local" });
    } catch {
      // не погасили — refresh-токен никому не отдан и истечёт сам
    }
  }
  if (outcome === "invalid" && error) console.warn("[confirmEmailChange] link refused:", error.code ?? error.message);
  return { outcome };
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
