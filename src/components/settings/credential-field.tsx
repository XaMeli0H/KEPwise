"use client";

import { useState, useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { methodLabel } from "@/lib/native/biometric";
import { biometricAvailable, biometricStored, clearBiometric, setLock } from "@/lib/native/biometric-client";

/** Своя почта входа сменилась — запись Face ID со старым адресом больше не войдёт: стереть, снять замок. */
async function dropBiometric(): Promise<string | null> {
  if (!(await biometricStored())) return null;
  const { kind } = await biometricAvailable();
  await clearBiometric();
  await setLock(false);
  return kind ? methodLabel(kind) : "Face ID";
}

// Аккуратное поле смены логина/пароля: подпись + инпут + Сохранить + ✓/ошибка.
// `confirmPassword` (M3, 27.09): смена почты входа спрашивает текущий пароль —
// поле появляется, как только адрес изменён.
// `ownLogin` — поле меняет СВОЮ почту входа (Профиль): после успеха вход по Face ID
// в приложении выключается. Чужую почту (команда, платформа) это не касается.
export function CredentialField({
  label,
  type,
  initial = "",
  placeholder,
  confirmPassword = false,
  ownLogin = false,
  action,
}: {
  label: string;
  type: "email" | "password";
  initial?: string;
  placeholder?: string;
  confirmPassword?: boolean;
  ownLogin?: boolean;
  action: (value: string, currentPassword: string) => Promise<{ ok: boolean; error?: string }>;
}) {
  const { t, tf, tError } = useI18n();
  const [val, setVal] = useState(initial);
  const [pw, setPw] = useState("");
  const [saved, setSaved] = useState(initial);
  const askPassword = confirmPassword && val.trim() !== saved;
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <div>
      <label className="text-xs text-muted-foreground">{label}</label>
      <div className="flex items-center gap-2">
        <input
          type={type}
          value={val}
          onChange={(e) => {
            setVal(e.target.value);
            setMsg(null);
          }}
          placeholder={placeholder}
          className="min-h-10 flex-1 rounded-lg border border-border bg-card px-2 text-sm"
        />
        <button
          type="button"
          disabled={pending || !val.trim() || (askPassword && !pw)}
          onClick={() =>
            start(async () => {
              // `changeOwnEmail` отвечает ok и на тот же адрес — Face ID тогда не трогаем.
              const changed = val.trim().toLowerCase() !== saved.toLowerCase();
              const r = await action(val, pw);
              setMsg({ ok: r.ok, text: r.ok ? "✓" : tError(r.error) });
              if (r.ok) {
                setPw("");
                setSaved(val.trim());
              }
              if (r.ok && type === "password") setVal("");
              if (r.ok && ownLogin && type === "email" && changed) {
                const method = await dropBiometric();
                if (method) setMsg({ ok: true, text: tf("faceIdOffEmailChanged", { method }) });
              }
            })
          }
          className="min-h-10 shrink-0 rounded-lg bg-accent px-3 text-xs font-medium text-accent-foreground disabled:opacity-50"
        >
          {t("save")}
        </button>
      </div>
      {askPassword && (
        <input
          type="password"
          value={pw}
          onChange={(e) => {
            setPw(e.target.value);
            setMsg(null);
          }}
          placeholder={t("confirmWithPassword")}
          aria-label={t("confirmWithPassword")}
          autoComplete="current-password"
          className="mt-2 min-h-10 w-full rounded-lg border border-border bg-card px-2 text-sm"
        />
      )}
      {msg && <p className={`mt-0.5 text-xs ${msg.ok ? "text-success" : "text-danger"}`}>{msg.text}</p>}
    </div>
  );
}
