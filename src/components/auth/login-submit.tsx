"use client";

// Кнопка входа, которая ждёт токен Turnstile. В implicit-режиме виджет добавляет
// скрытое поле cf-turnstile-response асинхронно; если нажать «Войти» раньше, форма
// уходит без токена → Supabase отклоняет вход с невнятной ошибкой. Поэтому пока
// токена нет — кнопка заблокирована и показывает «Проверка…». useFormStatus
// дополнительно гасит кнопку на время самого сабмита (защита от двойного клика).

import { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import { KepwiseLogo } from "@/components/brand/kepwise-logo";

/** Токен Turnstile уже в форме (или капча выключена) — можно отправлять. */
export function useTurnstileReady(gated: boolean): boolean {
  const [ready, setReady] = useState(!gated);

  useEffect(() => {
    if (!gated) return;
    const check = () => {
      const input = document.querySelector<HTMLInputElement>(
        'input[name="cf-turnstile-response"]',
      );
      setReady(Boolean(input?.value));
    };
    check();
    // Значение поля Turnstile проставляет напрямую (без React-события), поэтому
    // наблюдаем и мутации DOM, и подстраховываемся коротким интервалом.
    const observer = new MutationObserver(check);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["value"],
    });
    const interval = setInterval(check, 400);
    return () => {
      observer.disconnect();
      clearInterval(interval);
    };
  }, [gated]);

  return ready;
}

export function LoginSubmit({
  label,
  waiting,
  gated,
}: {
  label: string;
  waiting: string;
  /** true, если Turnstile активен (есть site key) — тогда ждём токен. */
  gated: boolean;
}) {
  const { pending } = useFormStatus();
  const ready = useTurnstileReady(gated);

  return (
    <div className="space-y-3">
      {/* Пока идёт вход — знак крутится: человек видит, что его пускают, а не что зависло. */}
      {pending && (
        <div className="flex justify-center py-1" aria-hidden="true">
          <KepwiseLogo size={22} animate="loop" />
        </div>
      )}
      <Button type="submit" className="w-full" loading={pending} disabled={pending || !ready}>
        {ready ? label : waiting}
      </Button>
    </div>
  );
}

/**
 * «Demo ansehen» (212) — вторая кнопка той же формы: уходит в `demoSignIn` с тем
 * же токеном Turnstile, а поля почты, пароля и галочку согласия не проверяет
 * (`formNoValidate`) — посетитель демо их не заполняет.
 */
export function DemoSubmit({
  label,
  waiting,
  gated,
  action,
  highlighted,
}: {
  label: string;
  waiting: string;
  gated: boolean;
  action: (formData: FormData) => void | Promise<void>;
  /** Пришёл по ссылке /login?demo — кнопка главная. */
  highlighted: boolean;
}) {
  const { pending } = useFormStatus();
  const ready = useTurnstileReady(gated);
  return (
    <Button
      type="submit"
      formAction={action}
      formNoValidate
      variant={highlighted ? "primary" : "secondary"}
      className="w-full"
      disabled={pending || !ready}
    >
      {ready ? label : waiting}
    </Button>
  );
}
