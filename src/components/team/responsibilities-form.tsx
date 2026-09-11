"use client";

import { useState, useTransition } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { setResponsibility, clearResponsibility } from "@/lib/actions/responsibilities";
import { Select } from "@/components/ui/input";
import { RESPONSIBILITY_CATEGORIES, type ResponsibilityCategory } from "@/types/database";
import { useI18n } from "@/lib/i18n/context";
import type { MemberInfo } from "@/lib/members/query";

export function ResponsibilitiesForm({
  members,
  current,
}: {
  members: MemberInfo[];
  /** category -> member_id */
  current: Record<string, string>;
}) {
  const { t, tError } = useI18n();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function change(category: ResponsibilityCategory, memberId: string) {
    setError(null);
    startTransition(async () => {
      // `void` раньше глотал отказ: в режиме только чтения выбор молча
      // возвращался к «Не назначен», и человек не понимал почему.
      try {
        if (memberId) await setResponsibility({ category, memberId });
        else await clearResponsibility(category);
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  }

  return (
    <div className="space-y-2">
      {error && <p className="text-sm text-danger">{error}</p>}
      {RESPONSIBILITY_CATEGORIES.map((cat) => (
        <label key={cat} className="flex min-h-11 items-center justify-between gap-3 text-sm">
          <span className="shrink-0 font-medium">{t(cat)}</span>
          <Select
            className="max-w-[60%]"
            value={current[cat] ?? ""}
            disabled={pending}
            onChange={(e) => change(cat, e.target.value)}
          >
            <option value="">{t("unassigned")}</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.fullName || m.userId}
              </option>
            ))}
          </Select>
        </label>
      ))}
    </div>
  );
}
