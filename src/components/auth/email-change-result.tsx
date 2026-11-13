"use client";

// Итог ссылки из письма «смена почты входа». Два пути:
// - наш шаблон (supabase/templates/email-change.html): `?token_hash=…&type=email_change` —
//   проверяет сервер (`confirmEmailChange`), сессию в этом браузере не оставляет;
// - шаблон Supabase по умолчанию (пока владелец не вставил наш): GoTrue уже обработал
//   ссылку и прислал сюда `?code=`, `?error=` или фрагмент `#…` — второй раз ничего не
//   проверяем и сессию из фрагмента не ставим, только показываем, чем кончилось.
// Проверка — после загрузки, а не при отрисовке: почтовые сканеры открывают ссылки и
// сожгли бы одноразовый токен, не выполняя скриптов.

import { useEffect, useRef, useState } from "react";
import { confirmEmailChange } from "@/lib/actions/auth";
import { EMAIL_CHANGE_OUTCOME_KEY, type EmailChangeOutcome, redirectOutcome } from "@/lib/auth/email-change-outcome";
import { useI18n } from "@/lib/i18n/context";

export function EmailChangeResult() {
  const { t } = useI18n();
  const [outcome, setOutcome] = useState<EmailChangeOutcome | null>(null);
  // StrictMode в dev запускает эффект дважды — второй вызов сжёг бы уже принятую ссылку.
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      const url = new URL(window.location.href);
      const fragment = new URLSearchParams(url.hash.replace(/^#/, ""));
      const tokenHash = url.searchParams.get("token_hash");
      // Токены и хэш из адресной строки убираем сразу: в истории браузера им не место.
      window.history.replaceState(null, "", window.location.pathname);
      let result: EmailChangeOutcome;
      if (tokenHash && url.searchParams.get("type") === "email_change") {
        try {
          result = (await confirmEmailChange(tokenHash)).outcome;
        } catch {
          result = "invalid";
        }
      } else {
        result = redirectOutcome(url.searchParams, fragment) ?? "invalid";
      }
      setOutcome(result);
    })();
  }, []);

  if (!outcome) return <p className="text-sm text-muted-foreground">…</p>;

  const good = outcome === "changed" || outcome === "confirmOther";
  return (
    <div className="space-y-3">
      <p
        role="status"
        className={`rounded-xl px-3 py-2 text-sm ${good ? "bg-success/10 text-success" : "bg-danger/10 text-danger"}`}
      >
        {t(EMAIL_CHANGE_OUTCOME_KEY[outcome])}
      </p>
      <a
        href="/login"
        className="block min-h-11 w-full rounded-full bg-accent px-3 py-3 text-center text-sm font-medium text-accent-foreground"
      >
        {t("login")}
      </a>
    </div>
  );
}
