"use client";

import { useState, useTransition } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { setResponsibility, clearResponsibility } from "@/lib/actions/responsibilities";
import { Select } from "@/components/ui/input";
import { RESPONSIBILITY_CATEGORIES, type ResponsibilityCategory } from "@/types/database";
import { useI18n } from "@/lib/i18n/context";
import { MODULE_LABEL } from "@/lib/team/module-access";
import type { MemberInfo } from "@/lib/members/query";

export function ResponsibilitiesForm({
  members,
  current,
  canEdit = true,
}: {
  /** Право «Ответственные: изменять» (B3): без него выбор закрыт. */
  canEdit?: boolean;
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
      {RESPONSIBILITY_CATEGORIES.map((cat) => {
        // Назначать можно кого угодно — бывает «сначала назначил, потом выдал
        // право». Но молчать нельзя: без права на модуль человек не видит строк
        // области, и напоминания уходят владельцу. Категория называется так же,
        // как ключ модуля, поэтому проверка прямая.
        const chosen = members.find((m) => m.id === current[cat]);
        const blind =
          chosen &&
          !chosen.isOwner &&
          chosen.moduleAccess?.admin !== "edit" &&
          !["view", "edit"].includes(chosen.moduleAccess?.[cat] ?? "");
        return (
          <div key={cat}>
            <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
              <span className="shrink-0 font-medium">{t(cat)}</span>
              <Select
                className="max-w-[60%]"
                value={current[cat] ?? ""}
                disabled={pending || !canEdit}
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
            {blind && (
              <p className="mt-0.5 text-right text-xs text-warning">
                {/* Называем право так, как оно подписано в «Команде и правах»:
                    категория «Повреждения» включается галочкой «Обход», и без
                    имени человек ищет в списке то, чего там нет. */}
                {t("respNoModuleWarn").replace("{module}", t(MODULE_LABEL[cat] ?? cat))}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
