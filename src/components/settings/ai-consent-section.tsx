"use client";

// Секция «KI-Funktionen» в Профиле (272): статус согласия с датой и кнопка
// «Zustimmen» / «Widerrufen» (образец — AiSwitch). «Zustimmen» идёт через тот же диалог,
// что и первая ИИ-функция (`ensure()`), — человек читает, на что соглашается.
// Datenschutz обещает отзыв именно здесь, поэтому секция видна и тому, у кого право
// на ИИ сняли, если согласие стоит (п. 5 прогулки). ИИ фирмы выключен — пояснение без кнопки.
import { useState, useTransition } from "react";
import { useAiConsent } from "@/components/ai/ai-consent-provider";
import { setAiConsent } from "@/lib/actions/ai-consent";
import type { ConsentState } from "@/lib/ai/consent";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";

export function AiConsentSection({
  state,
  grantedOn,
  revokedOn,
  orgOff,
  canChange,
}: {
  state: ConsentState;
  /** Даты уже в формате локали и часового пояса фирмы (сервер форматирует). */
  grantedOn: string | null;
  revokedOn: string | null;
  /** Админ выключил ИИ всей фирме — только пояснение. */
  orgOff: boolean;
  /** Есть право на ИИ: можно согласиться. Отозвать можно всегда, пока согласие стоит. */
  canChange: boolean;
}) {
  const { t, tf, tError } = useI18n();
  const { ensure } = useAiConsent();
  const [current, setCurrent] = useState<ConsentState>(state);
  // Сессия перечиталась после действия — показываем, что записано (сброс состояния по
  // пропу во время рендера, без эффекта: react.dev «You might not need an effect»).
  const [seenState, setSeenState] = useState(state);
  if (state !== seenState) {
    setSeenState(state);
    setCurrent(state);
  }
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function revoke() {
    setError(null);
    start(async () => {
      try {
        await setAiConsent(false);
        setCurrent("revoked");
      } catch (e) {
        setError(errorCode(e));
      }
    });
  }

  async function agree() {
    setError(null);
    if (await ensure()) setCurrent("granted");
  }

  const status =
    current === "granted"
      ? tf("aiConsentStatusGranted", { date: grantedOn ?? "" })
      : current === "revoked"
        ? tf("aiConsentStatusRevoked", { date: revokedOn ?? "" })
        : t("aiConsentStatusNone");

  return (
    <div className="space-y-2">
      <p className="text-sm">{status}</p>
      {orgOff ? (
        <p className="text-xs text-muted-foreground">{t("aiConsentOrgOffHint")}</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{t("aiConsentSectionHint")}</p>
          {current === "granted" ? (
            <button
              type="button"
              disabled={pending}
              onClick={revoke}
              className="min-h-11 rounded-full bg-muted px-4 text-sm font-medium disabled:opacity-50"
            >
              {t("aiConsentRevoke")}
            </button>
          ) : (
            canChange && (
              <button
                type="button"
                disabled={pending}
                onClick={() => void agree()}
                className="min-h-11 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
              >
                {t("aiConsentAgree")}
              </button>
            )
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-xs text-danger">
          {tError(error)}
        </p>
      )}
    </div>
  );
}
