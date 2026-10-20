"use client";

// Вход по Face ID / Touch ID на /login — только в приложении на iPhone (спек
// 2026-10-20-face-id-app-lock, § 5). Вне приложения — ничего.
//  * Галочка «Входить по Face ID на этом телефоне» над кнопкой «Войти»: по
//    умолчанию включена, пока записи нет. На сервер не нужна — её читает
//    перехват отправки формы.
//  * Отправка кнопкой «Войти» с галочкой: перехват, `save(email, password)` в
//    Keychain, отметка `pending`, та же форма уходит той же кнопкой. Без галочки —
//    запись стирается (общий планшет, второй человек). «Demo ansehen» (`formAction`,
//    `formNoValidate`) не перехватывается никогда.
//  * Запись есть — кнопка «Войти по Face ID» наверху формы; сама нажимается один раз,
//    если в адресе нет `?error=` и `?signout=` (иначе череда системных окон и лимит GoTrue).
//  * Вернулись с `?error=invalid_credentials` — разбор до автозапуска (`afterLoginError`).
import { useCallback, useEffect, useRef, useState } from "react";
import type { Locale } from "@/lib/i18n/locales";
import { I18nProvider, useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { useTurnstileReady } from "@/components/auth/login-submit";
import { isNativeApp } from "@/lib/native/bridge";
import {
  afterLoginError,
  biometricErrorKey,
  checkboxDefault,
  methodLabel,
  shouldAutoStart,
  type BiometricKind,
} from "@/lib/native/biometric";
import {
  biometricAvailable,
  biometricStored,
  clearBiometric,
  clearPending,
  readBiometric,
  readPending,
  saveBiometric,
  setPending,
} from "@/lib/native/biometric-client";

type Props = {
  errorParam: string | null;
  signoutParam: boolean;
  locale: Locale;
  messages: Record<string, string>;
  /** Turnstile включён — после Face ID ждём его токен, как `LoginSubmit`. */
  gated?: boolean;
};

type Notice = "faceIdCleared" | "faceIdLockout" | "faceIdFailed";

const TURNSTILE_WAIT_MS = 30_000;

export function BiometricLoginBlock({ locale, messages, ...rest }: Props) {
  return (
    <I18nProvider locale={locale} messages={messages}>
      <Block {...rest} />
    </I18nProvider>
  );
}

function field(form: HTMLFormElement, name: string): HTMLInputElement | null {
  const el = form.elements.namedItem(name);
  return el instanceof HTMLInputElement ? el : null;
}

function Block({ errorParam, signoutParam, gated = false }: Omit<Props, "locale" | "messages">) {
  const { t, tf } = useI18n();
  const [kind, setKind] = useState<BiometricKind | null>(null);
  const [stored, setStored] = useState(false);
  const [remember, setRemember] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);

  const anchorRef = useRef<HTMLLabelElement>(null);
  const rememberRef = useRef<HTMLInputElement>(null);
  /** Следующая отправка формы — наша собственная, не перехватывать. */
  const passThrough = useRef(false);
  /** Идёт запись в Keychain — повторный тап «Войти» не отправляет форму второй раз. */
  const saving = useRef(false);
  const autoTried = useRef(false);
  /** Автозапуск решён — окно откроется, когда блок уже в форме (нужны её поля). */
  const autoStart = useRef(false);

  const ready = useTurnstileReady(gated);
  const readyRef = useRef(ready);
  useEffect(() => {
    readyRef.current = ready;
  }, [ready]);

  const form = () => anchorRef.current?.closest("form") ?? null;

  const waitForTurnstile = useCallback(async () => {
    const until = Date.now() + TURNSTILE_WAIT_MS;
    while (!readyRef.current && Date.now() < until) await new Promise((r) => setTimeout(r, 200));
    return readyRef.current;
  }, []);

  const startFaceId = useCallback(async () => {
    setNotice(null);
    setBusy(true);
    try {
      const { account, secret } = await readBiometric(t("faceIdReason"));
      const f = anchorRef.current?.closest("form");
      if (!f) return;
      const email = field(f, "email");
      const password = field(f, "password");
      const consent = field(f, "consent");
      if (email) email.value = account;
      if (password) password.value = secret;
      if (consent) consent.checked = true;
      // Запись уже есть: если человек нажмёт «Войти» сам (Turnstile не успел), галочка
      // должна быть отмечена, иначе ветка «без галочки» сотрёт запись.
      setRemember(true);
      if (!(await waitForTurnstile())) return; // токена нет — человек нажмёт «Войти» сам
      setPending("faceid");
      passThrough.current = true;
      f.requestSubmit();
      // requestSubmit синхронен; не прошёл проверку полей — флаг не должен залипнуть.
      passThrough.current = false;
    } catch (e) {
      const code = (e as { code?: string } | null)?.code;
      if (code === "notFound") setStored(false);
      const key = biometricErrorKey(code);
      if (key) setNotice(key);
    } finally {
      setBusy(false);
    }
  }, [t, waitForTurnstile]);

  // Что умеет телефон, есть ли запись, разбор ?error=, автозапуск — один раз.
  useEffect(() => {
    if (!isNativeApp()) return;
    let alive = true;
    void (async () => {
      const [{ available, kind: k }, has] = await Promise.all([biometricAvailable(), biometricStored()]);
      if (!alive || !available || !k) return;
      let isStored = has;
      const verdict = afterLoginError({ error: errorParam, pending: readPending(), stored: has });
      if (verdict !== "keep") {
        clearPending();
        await clearBiometric();
        if (!alive) return;
        isStored = false;
        if (verdict === "clear-and-tell") setNotice("faceIdCleared");
      }
      if (
        shouldAutoStart({
          stored: isStored,
          hasErrorParam: Boolean(errorParam),
          hasSignoutParam: signoutParam,
          alreadyTried: autoTried.current,
        })
      ) {
        autoTried.current = true;
        autoStart.current = true;
      }
      setKind(k);
      setStored(isStored);
      setRemember(checkboxDefault({ available, stored: isStored }));
    })();
    return () => {
      alive = false;
    };
    // Разбор и автозапуск — на загрузку страницы, не на каждую перерисовку.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!kind || !autoStart.current) return;
    autoStart.current = false;
    void startFaceId();
  }, [kind, startFaceId]);

  // Перехват отправки формы главной кнопкой «Войти».
  useEffect(() => {
    if (!kind) return;
    const f = form();
    if (!f) return;
    const onSubmit = (e: SubmitEvent) => {
      if (passThrough.current) {
        passThrough.current = false;
        return;
      }
      if (saving.current) {
        e.preventDefault();
        return;
      }
      // Только «Войти» (или отправка без кнопки — Enter в поле): у «Demo ansehen» есть
      // formAction и formNoValidate.
      const s = e.submitter as HTMLButtonElement | null;
      if (s && (s.type !== "submit" || s.formNoValidate || s.hasAttribute("formaction"))) return;
      if (!rememberRef.current?.checked) {
        clearPending();
        void clearBiometric();
        setStored(false);
        return;
      }
      const email = field(f, "email")?.value.trim() ?? "";
      const password = field(f, "password")?.value ?? "";
      if (!email || !password) return;
      e.preventDefault();
      saving.current = true;
      void saveBiometric(email, password)
        .then(() => setPending("save"))
        .catch(() => clearPending()) // не сохранилось — вход всё равно идёт, замок не включаем
        .finally(() => {
          saving.current = false;
          passThrough.current = true;
          f.requestSubmit(s ?? undefined);
          // requestSubmit синхронен; не прошёл проверку полей — флаг не должен залипнуть.
          passThrough.current = false;
        });
    };
    f.addEventListener("submit", onSubmit);
    return () => f.removeEventListener("submit", onSubmit);
  }, [kind]);

  if (!kind) return null;
  const method = methodLabel(kind);

  return (
    <>
      {(stored || notice) && (
        <div className="order-first space-y-2">
          {stored && (
            <Button
              type="button"
              data-testid="faceid-login"
              className="w-full"
              loading={busy}
              disabled={busy}
              onClick={() => void startFaceId()}
            >
              {tf("faceIdLogin", { method })}
            </Button>
          )}
          {notice && (
            <p role="alert" className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              {tf(notice, { method })}
            </p>
          )}
        </div>
      )}
      <label ref={anchorRef} className="flex items-start gap-2 text-sm">
        <input
          ref={rememberRef}
          type="checkbox"
          name="faceid"
          checked={remember}
          onChange={(e) => setRemember(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0"
        />
        <span>
          {tf("faceIdRemember", { method })}
          <span className="mt-0.5 block text-xs text-muted-foreground">{tf("faceIdHint", { method })}</span>
        </span>
      </label>
    </>
  );
}
