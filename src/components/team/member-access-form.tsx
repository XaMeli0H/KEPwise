"use client";

import { useTransition } from "react";
import { updateMemberAccess } from "@/lib/actions/team";
import { MODULE_KEYS, type ModuleAccess, type OrganizationMember } from "@/types/database";
import { useI18n } from "@/lib/i18n/context";

export function MemberAccessForm({ member }: { member: OrganizationMember }) {
  const { t } = useI18n();
  const [pending, startTransition] = useTransition();
  const access = member.module_access ?? {};

  function toggle(module: string, enabled: boolean) {
    const next: ModuleAccess = { ...access, [module]: enabled };
    startTransition(() => updateMemberAccess(member.id, next));
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <p className="mb-3 text-sm font-semibold">{member.role}</p>
      <div className="space-y-2">
        {MODULE_KEYS.map((module) => (
          <label key={module} className="flex min-h-10 items-center justify-between text-sm">
            <span>{t(module)}</span>
            <input
              type="checkbox"
              className="size-5"
              checked={Boolean(access[module]) || member.role === "admin"}
              disabled={pending || member.role === "admin"}
              onChange={(e) => toggle(module, e.target.checked)}
            />
          </label>
        ))}
      </div>
    </div>
  );
}
