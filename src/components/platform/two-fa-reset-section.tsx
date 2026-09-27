"use client";
// Кабинет платформы: сбросить 2FA любому аккаунту (U1, /qa 28.09) — владельцу,
// человеку из двух фирм, платформенному админу. Два шага: найти по точному
// адресу (экран показывает фирмы и число факторов — видно, кого сбрасываем) и
// подтвердить. Своё 2FA здесь не сбрасывается: его отключают в «Настройках» кодом.
import { useState, useTransition } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useI18n } from "@/lib/i18n/context";
import {
  platformResetTwoFa,
  platformTwoFaLookup,
  type PlatformTwoFaAccount,
} from "@/lib/actions/platform-accounts";

export function TwoFaResetSection() {
  const { t, tf, tError } = useI18n();
  const { confirm, dialog } = useConfirm();
  const [pending, start] = useTransition();
  const [email, setEmail] = useState("");
  const [account, setAccount] = useState<PlatformTwoFaAccount | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const lookup = () => {
    setMsg(null);
    setAccount(null);
    start(async () => {
      try {
        const r = await platformTwoFaLookup(email);
        if (r.ok) setAccount(r.account);
        else setMsg({ tone: "err", text: tError(r.error) });
      } catch {
        setMsg({ tone: "err", text: tError("error") });
      }
    });
  };

  const reset = async (a: PlatformTwoFaAccount) => {
    const firms = a.firms.length ? a.firms.join(", ") : t("platformTwoFaNoFirms");
    if (!(await confirm(tf("platformTwoFaConfirm", { email: a.email, firms, n: a.factors })))) return;
    setMsg(null);
    start(async () => {
      try {
        const r = await platformResetTwoFa(a.userId, a.email);
        if (r.ok) {
          setAccount({ ...a, factors: 0 });
          setMsg({ tone: "ok", text: tf("platformTwoFaDone", { n: r.factors }) });
        } else {
          setMsg({ tone: "err", text: tError(r.error) });
        }
      } catch {
        setMsg({ tone: "err", text: tError("error") });
      }
    });
  };

  return (
    <details className="rounded-2xl bg-card p-4 shadow-sm">
      <summary className="cursor-pointer text-sm font-medium">
        <AppIcon name="shield" className="inline size-4 -translate-y-px" /> {t("platformTwoFaTitle")}
      </summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs leading-snug text-muted-foreground">{t("platformTwoFaHint")}</p>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (email.trim() && !pending) lookup();
          }}
        >
          <label htmlFor="platform-2fa-email" className="sr-only">
            {t("email")}
          </label>
          <input
            id="platform-2fa-email"
            type="email"
            inputMode="email"
            autoComplete="off"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setAccount(null);
              setMsg(null);
            }}
            placeholder={t("email")}
            className="min-h-11 min-w-0 flex-1 rounded-lg border border-border bg-background px-3 text-base"
          />
          <button
            type="submit"
            disabled={pending || !email.trim()}
            className="min-h-11 rounded-lg border border-border px-4 text-sm disabled:opacity-50"
          >
            {t("platformTwoFaFind")}
          </button>
        </form>

        {account && (
          <div className="space-y-2 rounded-xl border border-border p-3 text-sm">
            <p className="break-all font-medium">{account.email}</p>
            <p className="text-xs text-muted-foreground">
              {t("platformTwoFaFirms")}: {account.firms.length ? account.firms.join(", ") : t("platformTwoFaNoFirms")}
              {account.isPlatformAdmin ? ` · ${t("platformTwoFaIsPlatform")}` : ""}
            </p>
            <p className="text-xs text-muted-foreground">{tf("platformTwoFaFactors", { n: account.factors })}</p>
            {account.self ? (
              <p className="text-xs text-muted-foreground">{t("platformTwoFaSelf")}</p>
            ) : account.factors === 0 ? (
              <p className="text-xs text-muted-foreground">{t("platformTwoFaNone")}</p>
            ) : (
              <button
                type="button"
                disabled={pending}
                onClick={() => reset(account)}
                className="min-h-11 rounded-lg border border-danger/40 px-4 text-sm text-danger disabled:opacity-50"
              >
                {t("twoFaReset")}
              </button>
            )}
          </div>
        )}

        {msg && (
          <p role={msg.tone === "err" ? "alert" : "status"} className={`text-xs ${msg.tone === "ok" ? "text-success" : "text-danger"}`}>
            {msg.text}
          </p>
        )}
        {dialog}
      </div>
    </details>
  );
}
