"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";

// Показывает сгенерированную ссылку-приглашение с кнопкой «Копировать».
export function InviteLinkBox({ link }: { link: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  return (
    <div className="space-y-2 rounded-xl border border-accent/40 bg-accent/5 p-3">
      <p className="text-xs font-medium text-foreground">{t("inviteLinkReady")}</p>
      <div className="flex items-center gap-2">
        <input
          readOnly
          value={link}
          onFocus={(e) => e.target.select()}
          className="min-h-9 flex-1 rounded-lg border border-border bg-card px-2 text-xs"
        />
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(link);
            } catch {
              /* буфер недоступен — пользователь скопирует вручную из поля */
            }
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
          className="min-h-9 shrink-0 rounded-lg bg-accent px-3 text-xs font-medium text-accent-foreground"
        >
          {copied ? t("copiedLink") : t("copyLink")}
        </button>
      </div>
    </div>
  );
}
