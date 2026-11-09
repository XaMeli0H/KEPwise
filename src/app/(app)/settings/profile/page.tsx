// «Мой профиль»: личные настройки — аккаунт, второй фактор, уведомления, язык, оформление.
// Открыт каждому, в том числе в общем виде «Все локации» (путь в ALL_SCOPE_EXACT).
import { cookies, headers } from "next/headers";
import { isDesktopApp } from "@/lib/native/desktop";
import { redirect } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { TwoFactorEnroll, TwoFactorManage } from "@/components/auth/two-factor";
import { AppearanceSettings } from "@/components/layout/appearance-settings";
import { LanguageSwitcher } from "@/components/layout/language-switcher";
import { ChangePasswordForm } from "@/components/settings/change-password-form";
import { CredentialField } from "@/components/settings/credential-field";
import { FaceIdSection } from "@/components/settings/face-id-section";
import { ChatModerationSection } from "@/components/settings/chat-moderation-section";
import { PushSettingsSection } from "@/components/settings/push-settings-section";
import { AiConsentSection } from "@/components/settings/ai-consent-section";
import { DeleteAccountSection } from "@/components/settings/delete-account-section";
import { SettingsShell } from "@/components/settings/settings-shell";
import { changeOwnEmail } from "@/lib/actions/auth";
import { aiOrgEnabled } from "@/lib/ai/client";
import { consentState, type ConsentFields } from "@/lib/ai/consent";
import { LOOK_COOKIE, lookFromProfile, parseLook } from "@/lib/appearance/look";
import { getSessionContext, hasAiAccess, isDemoSession } from "@/lib/auth/session";
import { isDemoEmail } from "@/lib/demo/constants";
import { formatDate } from "@/lib/i18n/datetime";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { PUSH_DEVICE_COOKIE } from "@/lib/push/cookie";
import { apnsConfig } from "@/lib/push/apns-server";
import { pushPublicKey } from "@/lib/push/vapid-server";
import { createClient } from "@/lib/supabase/server";

export default async function SettingsProfilePage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);

  // Оформление (244): выбор — из профиля (источник правды); без профиля — из куки
  // первой отрисовки. Расхождение кука/профиль оболочка чинит сама (AppearanceSync).
  const [store, hdrs] = await Promise.all([cookies(), headers()]);
  // Демо-посетитель — общий аккаунт: его выбор живёт только в куке браузера.
  const look = session.profile && !isDemoEmail(session.email)
    ? lookFromProfile(session.profile.theme, session.profile.ui_style)
    : (parseLook(store.get(LOOK_COOKIE)?.value) ?? lookFromProfile("dark", "liquid_black"));

  // 2FA: есть ли у пользователя подтверждённый аутентификатор. Той же волной —
  // свои устройства с push (203; RLS: только свои строки).
  // «Уведомления чата» по каждой фирме человека — выключатель только здесь
  // (решение владельца 28.09); `company_chat_reads` отдаёт по RLS лишь свои строки.
  // Публичное демо (212): аккаунт общий на всех посетителей — почту входа,
  // пароль, 2FA и push здесь не показываем (сервер их всё равно отклонит).
  const demo = isDemoSession(session);
  const pushKey = demo ? null : pushPublicKey();
  const nativeEnabled = !demo && apnsConfig() !== null;
  const pushAvailable = Boolean(pushKey) || nativeEnabled;
  // Приложение для Windows: уведомлений на компьютере нет — раздел не показываем
  // вовсе (иначе остался бы заголовок без содержимого).
  const showPushSection = pushAvailable && !isDesktopApp(hdrs.get("user-agent"));
  // Согласие на ИИ (272): у демо-посетителя — из куки (в сессии), иначе из профиля с
  // обеими датами. Секция видна тому, у кого есть право на ИИ, и тому, у кого согласие
  // стоит, хотя право сняли (Datenschutz обещает отзыв именно здесь).
  const consent: ConsentFields = isDemoEmail(session.email)
    ? { ai_consent_at: session.aiConsentAt ?? null, ai_consent_revoked_at: null }
    : { ai_consent_at: session.profile?.ai_consent_at ?? null, ai_consent_revoked_at: session.profile?.ai_consent_revoked_at ?? null };
  const aiAccess = hasAiAccess(session);
  const showAiConsent = aiAccess || Boolean(consent.ai_consent_at);
  const supabase = await createClient();
  const [{ data: factors }, pushDevicesRes, chatMutesRes, aiOrgOn] = await Promise.all([
    demo ? Promise.resolve({ data: null }) : supabase.auth.mfa.listFactors(),
    pushAvailable
      ? supabase
          .from("push_subscriptions")
          .select("id, user_agent, created_at, kind")
          .order("created_at", { ascending: false })
          .limit(20)
      : Promise.resolve({ data: null }),
    pushAvailable && session.companies.length
      ? supabase
          .from("company_chat_reads")
          .select("organization_id, muted")
          .eq("user_id", session.userId)
          .in("organization_id", session.companies.map((c) => c.id))
          .limit(session.companies.length)
      : Promise.resolve({ data: null }),
    // Выключатель фирмы (216) — в той же волне: без него секция согласия предлагала бы
    // «Zustimmen» там, где ИИ всё равно не работает. «Widerrufen» он не прячет: согласие
    // одно на человека и действует в его других фирмах (qa/decisions.md 19.10).
    showAiConsent ? aiOrgEnabled(session.organization.id) : Promise.resolve(true),
  ]);
  const tz = session.organization.timezone;
  const consentOn = consent.ai_consent_at ? formatDate(consent.ai_consent_at, tz, locale) : null;
  const consentOff = consent.ai_consent_revoked_at ? formatDate(consent.ai_consent_revoked_at, tz, locale) : null;
  const pushDevices = (pushDevicesRes.data ?? []) as { id: string; user_agent: string; created_at: string; kind: string }[];
  const mutedCompanies = new Set(
    ((chatMutesRes.data ?? []) as { organization_id: string; muted: boolean }[])
      .filter((r) => r.muted)
      .map((r) => r.organization_id),
  );
  const verifiedTotp = (factors?.totp ?? []).find((f) => f.status === "verified");

  return (
    <SettingsShell session={session} locale={locale} active="profile">
      {demo ? (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <p className="text-sm font-medium">{t(locale, "myAccount")}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t(locale, "demoAccountLocked")}</p>
        </section>
      ) : (
        <>
          <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
            <p className="text-sm font-medium">{t(locale, "myAccount")}</p>
            <CredentialField label={t(locale, "accountEmail")} type="email" initial={session.email} confirmPassword ownLogin action={changeOwnEmail} />
            <ChangePasswordForm email={session.email} />
          </section>
          <section id="security" className="scroll-mt-20 rounded-2xl bg-card p-4 shadow-sm">
            <p className="mb-2 text-sm font-medium"><AppIcon name="lock" className="inline size-4 -translate-y-px" /> {t(locale, "securityTitle")}</p>
            {verifiedTotp ? <TwoFactorManage factorId={verifiedTotp.id} /> : <TwoFactorEnroll hintKey="twoFaEnrollHintUser" />}
          </section>
          {/* Face ID (§ 7): клиентский, вне приложения и без биометрии — пусто; сервер ничего не ждёт. */}
          <FaceIdSection email={session.email} />
        </>
      )}
      {showPushSection && (
        <section id="push" className="scroll-mt-20 rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium"><AppIcon name="chat" className="inline size-4 -translate-y-px" /> {t(locale, "pushSettingsTitle")}</p>
          <PushSettingsSection
            userId={session.userId}
            pushKey={pushKey ?? ""}
            nativeEnabled={nativeEnabled}
            nativeCanEnable={Boolean(session.membership)}
            devices={pushDevices}
            thisDeviceId={store.get(PUSH_DEVICE_COOKIE)?.value ?? null}
            companies={session.companies.map((c) => ({ id: c.id, name: c.name, muted: mutedCompanies.has(c.id) }))}
          />
        </section>
      )}
      {Boolean(session.membership) && !demo && (
        <section id="chat-moderation" className="scroll-mt-20 rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium"><AppIcon name="chat" className="inline size-4 -translate-y-px" /> {t(locale, "chatModerationTitle")}</p>
          <ChatModerationSection timezone={session.organization?.timezone ?? "Europe/Berlin"} />
        </section>
      )}
      {showAiConsent && (
        <section id="ai" className="scroll-mt-20 rounded-2xl bg-card p-4 shadow-sm">
          <p className="mb-2 text-sm font-medium"><AppIcon name="sparkles" className="inline size-4 -translate-y-px" /> {t(locale, "aiConsentTitle")}</p>
          <AiConsentSection
            state={consentState(consent)}
            grantedOn={consentOn}
            revokedOn={consentOff}
            orgOff={!aiOrgOn}
            canChange={aiAccess}
          />
        </section>
      )}
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "language")}</p>
        <LanguageSwitcher />
      </section>
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-2 text-sm font-medium">{t(locale, "appearance")}</p>
        <AppearanceSettings current={look} />
      </section>
      {/* Удаление своего аккаунта (273, Apple 5.1.1(v)) — последним: демо-аккаунт общий,
          у платформенного админа аккаунт платформы, не сотрудника. */}
      {!demo && !session.isPlatformAdmin && <DeleteAccountSection />}
    </SettingsShell>
  );
}
