"use client";

// Секция «KI-Funktionen» в Профиле (272): статус согласия с датой и кнопка
// «Zustimmen» / «Widerrufen» (образец — AiSwitch). «Zustimmen» идёт через тот же диалог,
// что и первая ИИ-функция (`ensure()`), — человек читает, на что соглашается.
// Datenschutz обещает отзыв именно здесь, поэтому секция видна и тому, у кого право
// на ИИ сняли, если согласие стоит (п. 5 прогулки). «Widerrufen» доступен всегда, пока
// согласие стоит — и при выключенном ИИ фирмы, и без права (qa/decisions.md 19.10);
// прячется только «Zustimmen»: без права или при выключенном ИИ — пояснение вместо него.
import { forgetAiConsents } from "@/lib/auth/consent-memory";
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
  /** Админ выключил ИИ всей фирме — «Zustimmen» не предлагаем; «Widerrufen» остаётся, пока согласие стоит. */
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
  // Между нажатием и перечитанной сессией даты в пропсах старые (после «Widerrufen» —
  // пустая, после повторного «Zustimmen» — прежняя): до ответа сервера статус без даты.
  const [stale, setStale] = useState(false);
  if (state !== seenState) {
    setSeenState(state);
    setCurrent(state);
    setStale(false);
  }
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function revoke() {
    setError(null);
    start(async () => {
      try {
        await setAiConsent(false);
        // Отзыв (05.11): экран входа этого устройства больше не ставит галочку ИИ сам.
        forgetAiConsents();
        setCurrent("revoked");
        setStale(true);
      } catch (e) {
        setError(errorCode(e));
      }
    });
  }

  async function agree() {
    setError(null);
    if (await ensure()) {
      setCurrent("granted");
      setStale(true);
    }
  }

  const status =
    current === "granted"
      ? stale
        ? t("aiConsentStatusGrantedNow")
        : tf("aiConsentStatusGranted", { date: grantedOn ?? "" })
      : current === "revoked"
        ? stale
          ? t("aiConsentStatusRevokedNow")
          : tf("aiConsentStatusRevoked", { date: revokedOn ?? "" })
        : t("aiConsentStatusNone");

  const granted = current === "granted";
  // Пояснение: ИИ фирмы выключен — почему «Zustimmen» нет (и что отзыв остаётся, если
  // согласие стоит); без права — что открывать некому, кроме админа; иначе — как спросим.
  const hint = orgOff
    ? granted
      ? t("aiConsentOrgOffGrantedHint")
      : t("aiConsentOrgOffHint")
    : !canChange && !granted
      ? t("aiConsentNoRightHint")
      : t("aiConsentSectionHint");

  return (
    <div className="space-y-2">
      <p className="text-sm">{status}</p>
      <p className="text-xs text-muted-foreground">{hint}</p>
      {granted ? (
        <button
          type="button"
          disabled={pending}
          onClick={revoke}
          className="min-h-11 rounded-full bg-muted px-4 text-sm font-medium disabled:opacity-50"
        >
          {t("aiConsentRevoke")}
        </button>
      ) : (
        canChange &&
        !orgOff && (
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
      {error && (
        <p role="alert" className="text-xs text-danger">
          {tError(error)}
        </p>
      )}
    </div>
  );
}
