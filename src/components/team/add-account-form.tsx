"use client";

import { useState, useTransition } from "react";
import { inviteAccount } from "@/lib/actions/team";
import { type ModuleAccess, type ModuleLevel } from "@/types/database";
import { useI18n } from "@/lib/i18n/context";
import { CredentialsBox } from "@/components/team/credentials-box";

const MODULES = ["fleet", "inspection", "maintenance", "claims", "hr", "scheduling", "fuel"] as const;
const MODULE_LABEL: Record<string, string> = { inspection: "walkaround" };

export function AddAccountForm({ viewerIsOwner }: { viewerIsOwner: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [access, setAccess] = useState<ModuleAccess>({});
  const [error, setError] = useState("");
  const [creds, setCreds] = useState<{ email: string; password: string } | null>(null);

  function setLevel(key: string, value: "" | ModuleLevel) {
    const next: ModuleAccess = { ...access };
    if (value === "") delete next[key as keyof ModuleAccess];
    else next[key as keyof ModuleAccess] = value;
    setAccess(next);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !email.trim()) return;
    setError("");
    start(async () => {
      const res = await inviteAccount({ fullName: name, email, moduleAccess: access });
      if (!res.ok) {
        setError(t(res.error ?? "error"));
        return;
      }
      setOpen(false);
      setName("");
      setEmail("");
      setAccess({});
      setCreds(res.email && res.password ? { email: res.email, password: res.password } : null);
    });
  }

  if (!open) {
    return (
      <div className="space-y-3">
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            setCreds(null);
          }}
          className="w-full rounded-full bg-accent px-3 py-2.5 text-sm font-medium text-accent-foreground"
        >
          ＋ {t("addAccount")}
        </button>
        {creds && <CredentialsBox email={creds.email} password={creds.password} />}
      </div>
    );
  }

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl border border-border bg-card p-4">
      <input className={field} placeholder={t("accountName")} value={name} onChange={(e) => setName(e.target.value)} required />
      <input className={field} type="email" placeholder={t("accountEmail")} value={email} onChange={(e) => setEmail(e.target.value)} required />
      <p className="text-xs text-muted-foreground">{t("inviteHint")}</p>

      <div className="space-y-2 border-t border-border pt-3">
        {MODULES.map((m) => (
          <div key={m} className="flex items-center justify-between gap-3">
            <span className="text-sm">{t(MODULE_LABEL[m] ?? m)}</span>
            <select
              className="min-h-9 rounded-lg border border-border bg-card px-2 text-sm"
              value={access[m] ?? ""}
              onChange={(e) => setLevel(m, e.target.value as "" | ModuleLevel)}
            >
              <option value="">{t("accessNone")}</option>
              <option value="view">{t("accessView")}</option>
              <option value="edit">{t("accessEdit")}</option>
            </select>
          </div>
        ))}
        {viewerIsOwner && (
          <label className="flex items-center justify-between gap-3 border-t border-border pt-3 text-sm font-medium">
            <span>🛡 {t("adminArea")}</span>
            <input
              type="checkbox"
              className="size-5"
              checked={access.admin === "edit"}
              onChange={(e) => setLevel("admin", e.target.checked ? "edit" : "")}
            />
          </label>
        )}
      </div>

      {error && <p className="text-xs text-danger">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={() => setOpen(false)} className="flex-1 rounded-xl border border-border px-3 py-2 text-sm">
          {t("cancel")}
        </button>
        <button
          type="submit"
          disabled={pending}
          className="flex-1 rounded-full bg-accent px-3 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50"
        >
          {t("addAccount")}
        </button>
      </div>
    </form>
  );
}
