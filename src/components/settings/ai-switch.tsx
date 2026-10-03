"use client";

// Выключатель всех ИИ-функций фирмы (216). Только для админа фирмы; провайдер
// в сессии поддержки видит состояние, но не меняет (решение фирмы).
import { useState, useTransition } from "react";
import { setAiEnabled } from "@/lib/actions/organization";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";

export function AiSwitch({ enabled, canChange }: { enabled: boolean; canChange: boolean }) {
  const { t, tError } = useI18n();
  const [on, setOn] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function toggle(next: boolean) {
    setError(null);
    setOn(next);
    start(async () => {
      try {
        await setAiEnabled(next);
      } catch (e) {
        setOn(!next);
        setError(errorCode(e));
      }
    });
  }

  return (
    <div className="space-y-2">
      <label className="flex items-center gap-3 text-sm">
        <input
          type="checkbox"
          checked={on}
          disabled={!canChange || pending}
          onChange={(e) => toggle(e.target.checked)}
          className="size-5 accent-accent"
        />
        <span>{t("aiSwitchLabel")}</span>
      </label>
      <p className="text-xs text-muted-foreground">{t("aiSwitchHint")}</p>
      {!canChange && <p className="text-xs text-muted-foreground">{t("consentOwnAccountOnly")}</p>}
      {error && <p role="alert" className="text-xs text-danger">{tError(error)}</p>}
    </div>
  );
}
