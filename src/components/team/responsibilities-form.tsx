"use client";

import { useState, useTransition } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { setResponsibility, clearResponsibility } from "@/lib/actions/responsibilities";
import { AppIcon } from "@/components/ui/app-icon";
import { InitialsAvatar } from "@/components/ui/initials-avatar";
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

  // Вид варианта 1 (редизайн 29.09): направление слева, справа — чип с
  // цветным аватаром ответственного, «Не назначен» — пунктиром. Внутри чипа
  // обычный <select> на всю его площадь: родной список на телефоне.
  return (
    <div>
      {error && <p className="mb-2 text-sm text-danger">{error}</p>}
      {RESPONSIBILITY_CATEGORIES.map((cat, i) => {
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
        const name = chosen ? chosen.fullName || chosen.userId : t("unassigned");
        return (
          <div
            key={cat}
            className={`py-2.5 ${i < RESPONSIBILITY_CATEGORIES.length - 1 ? "border-b border-border/60" : ""}`}
          >
            <div className="flex min-h-11 items-center justify-between gap-3">
              <span className="min-w-0 truncate text-sm font-medium">{t(cat)}</span>
              <span
                className={`relative flex min-h-9 max-w-[62%] shrink-0 items-center gap-2 rounded-full border py-0.5 pl-1 pr-2.5 text-sm ${
                  chosen
                    ? blind
                      ? "border-warning/60 bg-background"
                      : "border-border bg-background"
                    : "border-dashed border-border pl-3 text-muted-foreground"
                } ${pending || !canEdit ? "opacity-70" : ""}`}
              >
                {chosen && <InitialsAvatar name={name} seed={chosen.userId} size={28} />}
                <span className="truncate">{name}</span>
                {canEdit && <AppIcon name="chevron" className="size-3.5 shrink-0 text-muted-foreground" />}
                <select
                  aria-label={t(cat)}
                  value={current[cat] ?? ""}
                  disabled={pending || !canEdit}
                  onChange={(e) => change(cat, e.target.value)}
                  className="absolute inset-0 cursor-pointer opacity-0 disabled:cursor-default"
                >
                  <option value="">{t("unassigned")}</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.fullName || m.userId}
                    </option>
                  ))}
                </select>
              </span>
            </div>
            {blind && (
              <p className="mt-1 text-xs text-warning">
                {/* Называем право так, как оно подписано в «Правах»:
                    категория «Повреждения» включается правом «Авто Check-up». */}
                {t("respNoModuleWarn").replace("{module}", t(MODULE_LABEL[cat] ?? cat))}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}
