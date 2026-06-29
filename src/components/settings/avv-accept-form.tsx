"use client";

import { useState, useTransition } from "react";
import { acceptAvv } from "@/lib/actions/organization";
import { useI18n } from "@/lib/i18n/context";

/**
 * Принятие Договора обработки данных (AVV/DPA) владельцем/админом.
 * Если уже принят — показываем дату. Иначе — чекбокс согласия + кнопка.
 */
export function AvvAcceptForm({ acceptedAt }: { acceptedAt: string | null }) {
  const { t } = useI18n();
  const [checked, setChecked] = useState(false);
  const [pending, startTransition] = useTransition();

  if (acceptedAt) {
    return (
      <p className="text-sm text-success">
        ✓ {t("dpaAccepted")} {acceptedAt.slice(0, 10)}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => setChecked(e.target.checked)}
          className="mt-0.5 h-4 w-4"
        />
        <span>{t("dpaConsentLabel")}</span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={!checked || pending}
          onClick={() => startTransition(async () => { await acceptAvv(); })}
          className="rounded-xl bg-accent px-3 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50"
        >
          {t("accept")}
        </button>
        <a href="/datenschutz" target="_blank" className="text-xs text-muted-foreground underline">
          {t("dpaReadMore")}
        </a>
      </div>
    </div>
  );
}
