"use client";

// Согласие на ИИ-функции (272, спек 2026-10-19-ai-consent-design): один контекст в
// оболочке (app)/layout.tsx и один общий диалог. Значение приходит из сессии
// (`session.aiConsentAt`, без лишнего запроса); `ensure()` зовут клиентские точки ИИ
// перед ПЕРВЫМ запросом: при согласии — сразу true, иначе открывается диалог и промис
// резолвится true после «Zustimmen» (server action записал) или false после «Nicht jetzt».
// Параллельные вызовы (пачка файлов) получают один и тот же промис — один диалог, без гонки.
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { setAiConsent } from "@/lib/actions/ai-consent";
import { errorCode } from "@/lib/i18n/action-errors";
import { AiConsentDialog } from "./ai-consent-dialog";

type Ctx = {
  /** Согласие действует (по сессии, после «Zustimmen» — сразу true). */
  consented: boolean;
  /** Спросить, если ещё не согласился. true — можно слать запрос к ИИ. */
  ensure: () => Promise<boolean>;
  /**
   * Сервер ответил, что согласия уже нет (отозвал в другой вкладке): `aiConsentRequired`
   * у подсказок и фото, `consent_revoked` (409) у маршрута чата. Состояние сбрасывается
   * и диалог показывается снова, как при `ai_disabled` — промис тот же, что у ensure().
   */
  reask: () => Promise<boolean>;
};

const AiConsentContext = createContext<Ctx>({
  consented: false,
  ensure: async () => false,
  reask: async () => false,
});

export function AiConsentProvider({ initial, children }: { initial: boolean; children: ReactNode }) {
  const [consented, setConsented] = useState(initial);
  // Сессия перечиталась (revalidatePath после «Widerrufen» в Профиле) — состояние следует
  // за ней: сброс по пропу во время рендера, без эффекта (react.dev «You might not need an effect»).
  const [seenInitial, setSeenInitial] = useState(initial);
  if (initial !== seenInitial) {
    setSeenInitial(initial);
    setConsented(initial);
  }
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const waiting = useRef<{ promise: Promise<boolean>; resolve: (v: boolean) => void } | null>(null);

  const ask = useCallback((): Promise<boolean> => {
    if (waiting.current) return waiting.current.promise;
    let resolve!: (v: boolean) => void;
    const promise = new Promise<boolean>((r) => {
      resolve = r;
    });
    waiting.current = { promise, resolve };
    setError(null);
    setOpen(true);
    return promise;
  }, []);

  const ensure = useCallback((): Promise<boolean> => (consented ? Promise.resolve(true) : ask()), [consented, ask]);
  const reask = useCallback((): Promise<boolean> => {
    setConsented(false);
    return ask();
  }, [ask]);

  const settle = (v: boolean) => {
    setOpen(false);
    const w = waiting.current;
    waiting.current = null;
    w?.resolve(v);
  };

  async function agree() {
    setPending(true);
    setError(null);
    try {
      await setAiConsent(true);
      setConsented(true);
      settle(true);
    } catch (e) {
      // Запись не прошла (RLS, сеть): диалог остаётся с причиной, запрос к ИИ не уйдёт.
      setError(errorCode(e) ?? "error");
    } finally {
      setPending(false);
    }
  }

  return (
    <AiConsentContext.Provider value={{ consented, ensure, reask }}>
      {children}
      {open && <AiConsentDialog pending={pending} error={error} onAgree={() => void agree()} onDecline={() => settle(false)} />}
    </AiConsentContext.Provider>
  );
}

export function useAiConsent() {
  return useContext(AiConsentContext);
}
