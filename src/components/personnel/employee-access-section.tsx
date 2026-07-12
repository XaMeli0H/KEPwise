"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import {
  grantEmployeeAccess,
  linkEmployeeAccount,
  unlinkEmployeeAccess,
} from "@/lib/actions/team";
import { type ModuleAccess, type ModuleLevel } from "@/types/database";
import { useI18n } from "@/lib/i18n/context";
import { CredentialsBox } from "@/components/team/credentials-box";

// Тот же набор модулей и уровней, что и в add-account-form.tsx / member-access-form.tsx.
const MODULES = ["fleet", "inspection", "maintenance", "claims", "hr", "scheduling", "fuel"] as const;
const MODULE_LABEL: Record<string, string> = { inspection: "walkaround" };
// Известные i18n-ключи ошибок экшенов; всё остальное — generic "error".
const KNOWN_ERRORS = new Set(["notFound", "alreadyLinked", "emailExists", "serviceKeyMissing"]);

export function EmployeeAccessSection({
  employeeId,
  employeeName,
  linked,
  unlinkedMembers,
  canManage,
}: {
  employeeId: string;
  employeeName: string;
  linked: { email: string; isActive: boolean; accessSummary: string } | null;
  unlinkedMembers: { memberId: string; email: string; fullName: string }[];
  canManage: boolean;
}) {
  const { t } = useI18n();
  const [pending, start] = useTransition();
  const [mode, setMode] = useState<null | "create" | "link">(null);
  const [name, setName] = useState(employeeName);
  const [email, setEmail] = useState("");
  const [access, setAccess] = useState<ModuleAccess>({});
  const [selectedMember, setSelectedMember] = useState("");
  const [error, setError] = useState("");
  // Креды показываются один раз и живут в клиентском state — переживают
  // ререндер серверных пропсов после revalidatePath.
  const [creds, setCreds] = useState<{ email: string; password: string } | null>(null);

  function showError(key?: string) {
    // Неизвестную ошибку маскируем generic-текстом, но не теряем — в консоль.
    if (key && !KNOWN_ERRORS.has(key)) console.error(key);
    setError(t(key && KNOWN_ERRORS.has(key) ? key : "error"));
  }

  function setLevel(key: string, value: "" | ModuleLevel) {
    const next: ModuleAccess = { ...access };
    if (value === "") delete next[key as keyof ModuleAccess];
    else next[key as keyof ModuleAccess] = value;
    setAccess(next);
  }

  const suggestion = !linked
    ? unlinkedMembers.find(
        (m) => m.email && m.fullName.trim().toLowerCase() === employeeName.trim().toLowerCase(),
      )
    : undefined;

  function runLink(memberId: string) {
    setError("");
    start(async () => {
      const res = await linkEmployeeAccount(employeeId, memberId);
      if (!res.ok) showError(res.error);
      else setMode(null);
    });
  }

  function runUnlink() {
    setError("");
    setCreds(null);
    start(async () => {
      const res = await unlinkEmployeeAccess(employeeId);
      if (!res.ok) showError(res.error);
    });
  }

  function submitCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !email.trim()) return;
    setError("");
    start(async () => {
      const res = await grantEmployeeAccess({
        employeeId,
        fullName: name,
        email,
        moduleAccess: access,
      });
      // Аккаунт мог создаться даже при ошибке связи — креды показываем в любом случае.
      if (res.email && res.password) setCreds({ email: res.email, password: res.password });
      if (!res.ok) {
        showError(res.error);
        return;
      }
      setMode(null);
    });
  }

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="mb-2 text-sm font-medium">🔑 {t("appAccessSection")}</p>

      {linked ? (
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {linked.email && <span className="text-sm font-medium">{linked.email}</span>}
            {!linked.isActive && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                {t("accountInactive")}
              </span>
            )}
          </div>
          {linked.accessSummary && (
            <p className="text-xs text-muted-foreground">{linked.accessSummary}</p>
          )}
          {canManage && (
            <div className="flex items-center gap-4 pt-1">
              <Link href="/settings/team" className="text-xs text-accent hover:underline">
                {t("team")} →
              </Link>
              <button
                type="button"
                disabled={pending}
                onClick={runUnlink}
                className="text-xs text-danger hover:underline disabled:opacity-50"
              >
                {t("unlinkAccountBtn")}
              </button>
            </div>
          )}
        </div>
      ) : !canManage ? (
        <p className="text-sm text-muted-foreground">{t("noAppAccess")}</p>
      ) : (
        <div className="space-y-3">
          {suggestion && mode === null && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/40 bg-accent/5 p-3">
              <p className="text-xs">{t("linkSuggestion").replace("{email}", suggestion.email)}</p>
              <button
                type="button"
                disabled={pending}
                onClick={() => runLink(suggestion.memberId)}
                className="rounded-full bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground disabled:opacity-50"
              >
                {t("linkAccountBtn")}
              </button>
            </div>
          )}

          {mode === null && (
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                onClick={() => {
                  setMode("create");
                  setError("");
                }}
                className="flex-1 rounded-full bg-accent px-3 py-2 text-sm font-medium text-accent-foreground"
              >
                ＋ {t("createAccountBtn")}
              </button>
              {unlinkedMembers.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMode("link");
                    setError("");
                  }}
                  className="flex-1 rounded-full border border-border px-3 py-2 text-sm"
                >
                  {t("linkAccountBtn")}
                </button>
              )}
            </div>
          )}

          {mode === "create" && (
            <form onSubmit={submitCreate} className="space-y-3 rounded-2xl border border-border p-3">
              <input
                className={field}
                placeholder={t("accountName")}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
              <input
                className={field}
                type="email"
                placeholder={t("accountEmail")}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              <div className="space-y-2 border-t border-border pt-3">
                {MODULES.map((m) => (
                  <div key={m} className="flex items-center justify-between gap-3">
                    <span className="text-sm">{t(MODULE_LABEL[m] ?? m)}</span>
                    <select
                      aria-label={t(MODULE_LABEL[m] ?? m)}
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
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setMode(null)}
                  className="flex-1 rounded-xl border border-border px-3 py-2 text-sm"
                >
                  {t("cancel")}
                </button>
                <button
                  type="submit"
                  disabled={pending}
                  className="flex-1 rounded-full bg-accent px-3 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50"
                >
                  {t("createAccountBtn")}
                </button>
              </div>
            </form>
          )}

          {mode === "link" && (
            <div className="space-y-3 rounded-2xl border border-border p-3">
              <select
                aria-label={t("linkAccountBtn")}
                className={field}
                value={selectedMember}
                onChange={(e) => setSelectedMember(e.target.value)}
              >
                <option value="">—</option>
                {unlinkedMembers.map((m) => (
                  <option key={m.memberId} value={m.memberId}>
                    {[m.fullName, m.email].filter(Boolean).join(" · ")}
                  </option>
                ))}
              </select>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setMode(null)}
                  className="flex-1 rounded-xl border border-border px-3 py-2 text-sm"
                >
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  disabled={pending || !selectedMember}
                  onClick={() => runLink(selectedMember)}
                  className="flex-1 rounded-full bg-accent px-3 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50"
                >
                  {t("linkAccountBtn")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {creds && (
        <div className="mt-3">
          <CredentialsBox email={creds.email} password={creds.password} />
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
