"use client";

// 2FA (TOTP) — родной MFA Supabase. Используется и платформенным кабинетом,
// и любым пользователем через Настройки → Безопасность.
// TwoFactorEnroll: регистрация аутентификатора (QR + код).
// TwoFactorChallenge: ввод кода при входе (сессия aal1 → aal2).
// TwoFactorManage: статус + отключение (код обязателен).

import { AppIcon } from "@/components/ui/app-icon";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { completeLoginConsent } from "@/lib/actions/auth";
import { useI18n } from "@/lib/i18n/context";

// GoTrue отдаёт QR как SVG: либо data-URL с неэкранированным «#» (fill="#000"
// после «#» браузер считает фрагментом → белая сетка), либо голый <svg>-XML.
// Приводим к корректному data-URL.
function normalizeQr(qr: string): string {
  if (qr.startsWith("data:")) return qr.replace(/#/g, "%23");
  return `data:image/svg+xml;utf8,${encodeURIComponent(qr)}`;
}

export function TwoFactorEnroll({
  hintKey = "twoFaEnrollHint",
}: {
  /** Текст-подводка: платформа — «требует 2FA», настройки — нейтральный. */
  hintKey?: string;
} = {}) {
  const { t } = useI18n();
  const router = useRouter();
  const supabase = createClient();
  const [pending, start] = useTransition();
  const [factorId, setFactorId] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  function begin() {
    setError(null);
    start(async () => {
      // Убираем незавершённые попытки регистрации, чтобы enroll не падал
      const { data: existing } = await supabase.auth.mfa.listFactors();
      for (const f of existing?.all ?? []) {
        if (f.status === "unverified") {
          await supabase.auth.mfa.unenroll({ factorId: f.id });
        }
      }
      const { data, error: err } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "KEPwise Platform",
      });
      if (err || !data) {
        setError(err?.message ?? t("error"));
        return;
      }
      setFactorId(data.id);
      setQr(normalizeQr(data.totp.qr_code));
      setSecret(data.totp.secret);
    });
  }

  function verify() {
    if (!factorId) return;
    setError(null);
    start(async () => {
      const { data: ch, error: chErr } = await supabase.auth.mfa.challenge({ factorId });
      if (chErr || !ch) {
        setError(chErr?.message ?? t("error"));
        return;
      }
      const { error: vErr } = await supabase.auth.mfa.verify({
        factorId,
        challengeId: ch.id,
        code: code.trim(),
      });
      if (vErr) {
        setError(t("twoFaInvalidCode"));
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="mb-1 text-sm font-medium"><AppIcon name="lock" className="inline size-4 -translate-y-px" /> {t("twoFaTitle")}</p>
      <p className="mb-3 text-xs text-muted-foreground">{t(hintKey)}</p>
      {!qr ? (
        <button
          type="button"
          disabled={pending}
          onClick={begin}
          className="min-h-11 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
        >
          {t("twoFaStart")}
        </button>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">{t("twoFaScanQr")}</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt="TOTP QR" className="h-44 w-44 rounded-lg bg-white p-2" />
          {secret && (
            <p className="break-all font-mono text-xs text-muted-foreground">{secret}</p>
          )}
          <div className="flex items-center gap-2">
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder={t("twoFaCodePlaceholder")}
              className="min-h-11 w-32 rounded-lg border border-border bg-card px-3 text-center font-mono text-lg tracking-widest"
            />
            <button
              type="button"
              disabled={pending || code.trim().length < 6}
              onClick={verify}
              className="min-h-11 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
            >
              {t("twoFaVerify")}
            </button>
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
    </div>
  );
}

/** Настройки → Безопасность: 2FA включена — статус и отключение по коду. */
export function TwoFactorManage({ factorId }: { factorId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const supabase = createClient();
  const [pending, start] = useTransition();
  const [disabling, setDisabling] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  function disable() {
    setError(null);
    start(async () => {
      // Отключение — чувствительное действие: сначала код (aal2), потом unenroll
      const { data: ch, error: chErr } = await supabase.auth.mfa.challenge({ factorId });
      if (chErr || !ch) {
        setError(chErr?.message ?? t("error"));
        return;
      }
      const { error: vErr } = await supabase.auth.mfa.verify({
        factorId,
        challengeId: ch.id,
        code: code.trim(),
      });
      if (vErr) {
        setError(t("twoFaInvalidCode"));
        return;
      }
      const { error: uErr } = await supabase.auth.mfa.unenroll({ factorId });
      if (uErr) {
        setError(uErr.message);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div>
      <p className="text-sm text-success">✓ {t("twoFaEnabled")}</p>
      {!disabling ? (
        <button
          type="button"
          onClick={() => setDisabling(true)}
          className="mt-2 min-h-9 rounded-lg px-2 text-xs text-danger hover:underline"
        >
          {t("twoFaDisable")}
        </button>
      ) : (
        <div className="mt-2 flex items-center gap-2">
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder={t("twoFaCodePlaceholder")}
            className="min-h-11 w-32 rounded-lg border border-border bg-card px-3 text-center font-mono text-lg tracking-widest"
          />
          <button
            type="button"
            disabled={pending || code.trim().length < 6}
            onClick={disable}
            className="min-h-11 rounded-xl bg-danger px-4 text-sm font-medium text-white disabled:opacity-50"
          >
            {t("twoFaDisable")}
          </button>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
    </div>
  );
}

export function TwoFactorChallenge({
  factorId,
  redirectTo,
  onSuccess,
}: {
  factorId: string;
  /** Куда уйти после успешного кода (логин-челлендж); без — refresh страницы. */
  redirectTo?: string;
  /** Колбэк вместо навигации (сброс пароля: дальше шаг формы, не редирект). */
  onSuccess?: () => void;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const supabase = createClient();
  const [pending, start] = useTransition();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  function verify() {
    setError(null);
    start(async () => {
      const { data: ch, error: chErr } = await supabase.auth.mfa.challenge({ factorId });
      if (chErr || !ch) {
        setError(chErr?.message ?? t("error"));
        return;
      }
      const { error: vErr } = await supabase.auth.mfa.verify({
        factorId,
        challengeId: ch.id,
        code: code.trim(),
      });
      if (vErr) {
        setError(t("twoFaInvalidCode"));
        return;
      }
      if (onSuccess) onSuccess();
      else if (redirectTo) {
        // Вход: согласие с AVV, отложенное до кода (signIn на aal1 его не пишет, 197).
        await completeLoginConsent().catch(() => null);
        router.push(redirectTo);
      } else router.refresh();
    });
  }

  return (
    <div className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="mb-1 text-sm font-medium"><AppIcon name="lock" className="inline size-4 -translate-y-px" /> {t("twoFaTitle")}</p>
      <p className="mb-3 text-xs text-muted-foreground">{t("twoFaChallengeHint")}</p>
      <div className="flex items-center gap-2">
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && code.trim().length >= 6) verify();
          }}
          placeholder={t("twoFaCodePlaceholder")}
          className="min-h-11 w-32 rounded-lg border border-border bg-card px-3 text-center font-mono text-lg tracking-widest"
        />
        <button
          type="button"
          disabled={pending || code.trim().length < 6}
          onClick={verify}
          className="min-h-11 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
        >
          {t("twoFaVerify")}
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
    </div>
  );
}
