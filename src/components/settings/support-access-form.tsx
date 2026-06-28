"use client";

import { useState, useTransition } from "react";
import { setSupportAccess } from "@/lib/actions/organization";
import { useI18n } from "@/lib/i18n/context";

// «Обратиться в поддержку»: клиент даёт согласие на обработку данных → провайдер получает
// возможность зайти. Клиент может отключить доступ в любой момент.
export function SupportAccessForm({ enabled }: { enabled: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [consent, setConsent] = useState(false);
  const [pending, start] = useTransition();

  if (enabled) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-success">✓ {t("supportEnabled")}</p>
        <button
          type="button"
          disabled={pending}
          onClick={() => start(async () => { await setSupportAccess(false); })}
          className="rounded-xl border border-border px-3 py-2 text-sm disabled:opacity-50"
        >
          {t("supportDisable")}
        </button>
      </div>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-xl bg-accent px-3 py-2.5 text-sm font-medium text-accent-foreground"
      >
        🛟 {t("contactSupport")}
      </button>
    );
  }

  return (
    <div className="space-y-3">
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          className="mt-0.5 h-4 w-4"
        />
        <span>{t("supportConsentLabel")}</span>
      </label>
      <button
        type="button"
        disabled={!consent || pending}
        onClick={() => start(async () => { await setSupportAccess(true); })}
        className="w-full rounded-xl bg-accent px-3 py-2.5 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {t("supportEnable")}
      </button>
    </div>
  );
}
