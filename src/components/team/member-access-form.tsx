"use client";

import { useState, useTransition } from "react";
import {
  updateMemberAccess,
  setMemberActive,
  resetMemberPassword,
  changeMemberEmail,
  deleteMember,
} from "@/lib/actions/team";
import { type ModuleAccess, type ModuleLevel, type OrganizationMember } from "@/types/database";
import { useI18n } from "@/lib/i18n/context";
import { CredentialField } from "@/components/settings/credential-field";

// Функциональные модули с реальным UI (порядок как в ответственных).
const MODULES = ["fleet", "inspection", "maintenance", "claims", "hr", "scheduling", "fuel"] as const;
// Ярлык модуля: ключ "inspection" в i18n = «Повреждения», а модуль — обход (walkaround).
const MODULE_LABEL: Record<string, string> = { inspection: "walkaround" };

export function MemberAccessForm({
  member,
  viewerIsOwner,
  email,
}: {
  member: OrganizationMember;
  viewerIsOwner: boolean;
  email?: string;
}) {
  const { t } = useI18n();
  const [pending, start] = useTransition();
  const [access, setAccess] = useState<ModuleAccess>(member.module_access ?? {});

  function setLevel(key: string, value: "" | ModuleLevel) {
    const next: ModuleAccess = { ...access };
    if (value === "") delete next[key as keyof ModuleAccess];
    else next[key as keyof ModuleAccess] = value;
    setAccess(next);
    start(() => updateMemberAccess(member.id, next));
  }

  // Владелец — всегда полный доступ, права не редактируются.
  if (member.is_owner) {
    return (
      <div className="rounded-2xl border border-border bg-card p-4">
        <span className="rounded-full bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accent">
          ★ {t("owner")}
        </span>
        <p className="mt-2 text-xs text-muted-foreground">{t("ownerFullAccess")}</p>
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-2xl border border-border bg-card p-4">
      {MODULES.map((module) => (
        <div key={module} className="flex items-center justify-between gap-3">
          <span className="text-sm">{t(MODULE_LABEL[module] ?? module)}</span>
          <select
            value={access[module] ?? ""}
            disabled={pending}
            onChange={(e) => setLevel(module, e.target.value as "" | ModuleLevel)}
            className="min-h-9 rounded-lg border border-border bg-card px-2 text-sm"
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
            disabled={pending}
            checked={access.admin === "edit"}
            onChange={(e) => setLevel("admin", e.target.checked ? "edit" : "")}
          />
        </label>
      )}

      <div className="space-y-2 border-t border-border pt-3">
        <CredentialField
          label={t("accountEmail")}
          type="email"
          initial={email ?? ""}
          action={(v) => changeMemberEmail(member.id, v)}
        />
        <CredentialField
          label={t("accountPassword")}
          type="password"
          placeholder="••••••"
          action={(v) => resetMemberPassword(member.id, v)}
        />
        <div className="flex gap-4 pt-1">
          <button
            type="button"
            disabled={pending}
            onClick={() => start(() => setMemberActive(member.id, false))}
            className="text-xs text-muted-foreground hover:underline disabled:opacity-50"
          >
            {t("deactivate")}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              if (!confirm(t("deleteAccountConfirm"))) return;
              start(async () => {
                await deleteMember(member.id);
              });
            }}
            className="text-xs text-danger hover:underline disabled:opacity-50"
          >
            {t("deleteAccount")}
          </button>
        </div>
      </div>
    </div>
  );
}
