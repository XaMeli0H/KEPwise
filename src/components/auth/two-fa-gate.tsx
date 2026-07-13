"use client";

import { AppIcon } from "@/components/ui/app-icon";
import { TwoFactorEnroll } from "@/components/auth/two-factor";
import { signOut } from "@/lib/actions/auth";
import { useI18n } from "@/lib/i18n/context";

// Блокирующий экран: 2FA обязательна для всех аккаунтов без исключений.
// Пока у пользователя нет подтверждённого TOTP-фактора, приложение недоступно
// (layout рендерит этот экран вместо AppShell, actions/API отклоняют сессию).
// После успешного verify TwoFactorEnroll делает router.refresh() — layout
// перерендерится уже с фактором и aal2, приложение откроется само.
export function TwoFaGate() {
  const { t } = useI18n();

  return (
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-center px-4 py-8">
      <div className="rounded-3xl bg-card p-6 shadow-sm">
        <h1 className="text-xl font-semibold text-foreground">
          <AppIcon name="lock" className="inline size-5 -translate-y-px" /> {t("twoFaGateTitle")}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">{t("twoFaGateIntro")}</p>

        <div className="mt-5">
          <TwoFactorEnroll hintKey="twoFaEnrollHintUser" />
        </div>

        <form action={signOut} className="mt-4 text-center">
          <button type="submit" className="text-xs text-muted-foreground underline">
            {t("logout")}
          </button>
        </form>
      </div>
    </div>
  );
}
