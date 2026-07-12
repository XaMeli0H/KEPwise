"use client";

import { useState, useTransition } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { acceptAvv } from "@/lib/actions/organization";
import { signOut } from "@/lib/actions/auth";
import { useI18n } from "@/lib/i18n/context";

// Блокирующий экран при входе: владелец/админ должен принять Договор обработки данных (AVV),
// иначе в приложение не попадает. Показывается, пока avv_accepted_at не заполнен.
export function AvvGate() {
  const { t } = useI18n();
  const [checked, setChecked] = useState(false);
  const [pending, start] = useTransition();

  return (
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-center px-4 py-8">
      <div className="rounded-3xl bg-card p-6 shadow-sm">
        <h1 className="text-xl font-semibold text-foreground"><AppIcon name="file" className="inline size-5 -translate-y-px" /> {t("dpaTitle")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t("dpaGateIntro")}</p>

        <a
          href="/legal/avv"
          target="_blank"
          className="mt-3 inline-block text-sm text-accent underline"
        >
          {t("dpaReadMore")}
        </a>

        <label className="mt-5 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            className="mt-0.5 h-4 w-4"
          />
          <span>{t("dpaConsentLabel")}</span>
        </label>

        <button
          type="button"
          disabled={!checked || pending}
          onClick={() =>
            start(async () => {
              await acceptAvv();
              window.location.reload();
            })
          }
          className="mt-5 min-h-11 w-full rounded-full bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
        >
          {t("accept")}
        </button>

        <form action={signOut} className="mt-3 text-center">
          <button type="submit" className="text-xs text-muted-foreground underline">
            {t("logout")}
          </button>
        </form>
      </div>
    </div>
  );
}
