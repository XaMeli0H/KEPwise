"use client";

// Раздел «Face ID» в Профиле (§ 7 спека Face ID). Только в приложении с плагином
// BiometricLogin и биометрией на телефоне — иначе ничего. Источник правды —
// Keychain (`has`) и флаг замка в плагине (`getLock`), не localStorage: Keychain
// переживает переустановку и стирается снятием кода с телефона.
import { useEffect, useState, useTransition } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { checkOwnPassword } from "@/lib/actions/auth";
import { methodLabel, type BiometricKind } from "@/lib/native/biometric";
import {
  biometricAvailable,
  biometricStored,
  clearBiometric,
  getLock,
  saveBiometric,
  setLock,
} from "@/lib/native/biometric-client";
import { useI18n } from "@/lib/i18n/context";

type State = { kind: BiometricKind; stored: boolean; lock: boolean };

async function readState(): Promise<{ stored: boolean; lock: boolean }> {
  const [stored, lock] = await Promise.all([biometricStored(), getLock()]);
  return { stored, lock: stored && lock };
}

export function FaceIdSection({ email }: { email: string }) {
  const { t, tf, tError } = useI18n();
  const [state, setState] = useState<State | null>(null);
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let alive = true;
    (async () => {
      const { available, kind } = await biometricAvailable();
      if (!available || !kind) return;
      const fresh = await readState();
      if (alive) setState({ kind, ...fresh });
    })();
    return () => {
      alive = false;
    };
  }, []);

  /** После каждого действия — снова из Keychain: ошибки плагина клиент глотает. */
  async function reread() {
    const fresh = await readState();
    setState((s) => (s ? { ...s, ...fresh } : s));
  }

  if (!state) return null;
  const method = methodLabel(state.kind);
  const onOff = (on: boolean) => (on ? t("faceIdOn") : t("faceIdOff"));

  function disable() {
    setError(null);
    start(async () => {
      await clearBiometric();
      await setLock(false);
      await reread();
    });
  }

  function toggleLock(next: boolean) {
    start(async () => {
      await setLock(next);
      await reread();
    });
  }

  function enable(e: React.FormEvent) {
    e.preventDefault();
    if (!password) return;
    setError(null);
    start(async () => {
      const res = await checkOwnPassword(password);
      if (!res.ok) {
        setError(tError(res.error));
        return;
      }
      try {
        // Почта входа — подтверждённая сервером: prop `email` устарел, если адрес
        // сменили на этой же странице.
        await saveBiometric(res.email ?? email, password);
      } catch (err) {
        // Отмена системного окна — не ошибка: человек передумал.
        if ((err as { code?: string } | null)?.code !== "cancelled") setError(tf("faceIdFailed", { method }));
        return;
      }
      await setLock(true);
      setPassword("");
      setAsking(false);
      await reread();
    });
  }

  return (
    <section id="faceid" className="scroll-mt-20 space-y-3 rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-sm font-medium">
        <AppIcon name="lock" className="inline size-4 -translate-y-px" /> {tf("faceIdTitle", { method })}
      </p>
      <p className="text-sm">
        {tf("faceIdLoginState", { method })}: <span className={state.stored ? "text-success" : "text-muted-foreground"}>{onOff(state.stored)}</span>
      </p>
      {state.stored && (
        <div className="space-y-1">
          <label className="flex items-center gap-3 text-sm">
            <input
              type="checkbox"
              checked={state.lock}
              disabled={pending}
              onChange={(e) => toggleLock(e.target.checked)}
              className="size-5 accent-accent"
            />
            <span>
              {t("faceIdLockState")}: <span className={state.lock ? "text-success" : "text-muted-foreground"}>{onOff(state.lock)}</span>
            </span>
          </label>
          <p className="text-xs text-muted-foreground">{tf("faceIdLockHint", { method })}</p>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{tf("faceIdHint", { method })}</p>
      {state.stored ? (
        <button
          type="button"
          onClick={disable}
          disabled={pending}
          className="rounded-xl border border-border px-3 py-2 text-sm font-medium disabled:opacity-50"
        >
          {t("faceIdDisable")}
        </button>
      ) : asking ? (
        <form onSubmit={enable} className="space-y-2">
          <input
            type="password"
            className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm"
            placeholder={tf("faceIdEnterPassword", { method })}
            aria-label={tf("faceIdEnterPassword", { method })}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setError(null);
            }}
            autoComplete="current-password"
            autoFocus
            required
          />
          {error && (
            <p role="alert" className="text-xs text-danger">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setAsking(false);
                setPassword("");
                setError(null);
              }}
              className="flex-1 rounded-xl border border-border px-3 py-2 text-sm disabled:opacity-50"
            >
              {t("cancel")}
            </button>
            <button
              type="submit"
              disabled={pending || !password}
              className="flex-1 rounded-full bg-accent px-3 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50"
            >
              {pending ? "…" : t("faceIdEnable")}
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setAsking(true)}
          className="rounded-xl border border-border px-3 py-2 text-sm font-medium"
        >
          {t("faceIdEnable")}
        </button>
      )}
    </section>
  );
}
