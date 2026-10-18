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
import type { ResponsibilitySlots } from "@/lib/responsibilities/resolve";

type Slot = 1 | 2;

export function ResponsibilitiesForm({
  members,
  current,
  canEdit = true,
}: {
  /** Право «Ответственные: изменять» (B3): без него выбор закрыт. */
  canEdit?: boolean;
  /** Участники организации, включая отключённых (`isActive: false`) — их видно в слоте. */
  members: MemberInfo[];
  /** category -> кто в первом и втором слоте (271). */
  current: Record<string, ResponsibilitySlots>;
}) {
  const { t, tError } = useI18n();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const active = members.filter((m) => m.isActive);

  // `expected` — кто стоял в слоте, когда человек открыл выбор (null — пусто): если
  // за это время место заняли или заменили, действие откажет «…занял…» (Р.3).
  function change(category: ResponsibilityCategory, slot: Slot, memberId: string, expected: string | null) {
    setError(null);
    startTransition(async () => {
      // `void` раньше глотал отказ: в режиме только чтения выбор молча
      // возвращался к «Не назначен», и человек не понимал почему.
      try {
        if (memberId) await setResponsibility({ category, slot, memberId, expectedMemberId: expected });
        else await clearResponsibility({ category, slot });
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  }

  // Назначать можно кого угодно — бывает «сначала назначил, потом выдал право».
  // Но молчать нельзя: без права на модуль человек не видит строк области, и
  // напоминания уходят другому ответственному или владельцу. Категория называется
  // так же, как ключ модуля, поэтому проверка прямая.
  const blind = (m: MemberInfo, cat: ResponsibilityCategory) =>
    !m.isOwner && m.moduleAccess?.admin !== "edit" && !["view", "edit"].includes(m.moduleAccess?.[cat] ?? "");

  // Вид варианта 1 (редизайн 29.09): направление слева, справа — чипы с цветным
  // аватаром ответственного, пустое место — пунктиром. Внутри чипа обычный
  // <select> на всю его площадь: родной список на телефоне. Второе место (271)
  // появляется под первым, когда первое занято.
  return (
    <div>
      {error && <p className="mb-2 text-sm text-danger">{error}</p>}
      {RESPONSIBILITY_CATEGORIES.map((cat, i) => {
        const slots = current[cat] ?? { slot1: null, slot2: null };
        const people = ([1, 2] as Slot[]).map((slot) => {
          const id = slot === 1 ? slots.slot1 : slots.slot2;
          return { slot, chosen: id ? members.find((m) => m.id === id) : undefined };
        });
        // Второе место — когда занято первое или само второе: одинокий второй (первый
        // снят каскадом при удалении участника) показывается на своём месте, и выбор
        // в нём заменяет его, а не добавляет нового.
        const shown = people.filter((p) => p.slot === 1 || slots.slot1 || slots.slot2);
        const filled = people.filter((p) => p.chosen).length;
        const warnings = people.flatMap(({ slot, chosen }): { key: string; text: string; clear?: Slot }[] => {
          if (!chosen) return [];
          const who = filled > 1 ? `${chosen.fullName || chosen.userId}: ` : "";
          // Отключённого снимают здесь же: на телефоне кнопка рядом с чипом съедала имя.
          if (!chosen.isActive) return [{ key: `${chosen.id}-off`, text: who + t("respInactiveWarn"), clear: slot }];
          if (blind(chosen, cat))
            return [
              {
                key: `${chosen.id}-blind`,
                // Называем право так, как оно подписано в «Правах»: категория
                // «Повреждения» включается правом «Авто Check-up».
                text: who + t("respNoModuleWarn").replace("{module}", t(MODULE_LABEL[cat] ?? cat)),
              },
            ];
          return [];
        });
        return (
          <div
            key={cat}
            className={`py-2.5 ${i < RESPONSIBILITY_CATEGORIES.length - 1 ? "border-b border-border/60" : ""}`}
          >
            <div className="flex min-h-11 items-start justify-between gap-3">
              <span className="flex min-h-9 min-w-0 items-center truncate text-sm font-medium">{t(cat)}</span>
              <div className="flex max-w-[62%] shrink-0 flex-col items-end gap-1.5">
                {shown.map(({ slot, chosen }) => {
                  const other = slot === 1 ? slots.slot2 : slots.slot1;
                  const off = chosen && !chosen.isActive;
                  const warn = chosen && (off || blind(chosen, cat));
                  const name = chosen
                    ? chosen.fullName || chosen.userId
                    : slot === 1
                      ? t("unassigned")
                      : t("respAddSecond");
                  const label = slot === 1 ? t(cat) : `${t(cat)} — ${t("respSecond")}`;
                  // В списке — активные, кроме того, кто уже стоит на другом месте; отключённого
                  // из этого места держим, чтобы выбор показывал его, а не «Не назначен».
                  const options = active.filter((m) => m.id !== other);
                  if (off && chosen) options.push(chosen);
                  return (
                    <div key={slot} className="flex max-w-full">
                      <span
                        className={`relative flex min-h-9 min-w-0 items-center gap-2 rounded-full border py-0.5 pl-1 pr-2.5 text-sm ${
                          chosen
                            ? warn
                              ? "border-warning/60 bg-background"
                              : "border-border bg-background"
                            : "border-dashed border-border pl-3 text-muted-foreground"
                        } ${pending || !canEdit ? "opacity-70" : ""}`}
                      >
                        {chosen && <InitialsAvatar name={name} seed={chosen.userId} size={28} />}
                        <span className={`truncate ${off ? "text-muted-foreground line-through" : ""}`}>{name}</span>
                        {off && (
                          <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[11px] leading-none text-muted-foreground">
                            {t("respMemberInactive")}
                          </span>
                        )}
                        {canEdit && <AppIcon name="chevron" className="size-3.5 shrink-0 text-muted-foreground" />}
                        <select
                          aria-label={label}
                          value={chosen?.id ?? ""}
                          disabled={pending || !canEdit}
                          onChange={(e) => change(cat, slot, e.target.value, (slot === 1 ? slots.slot1 : slots.slot2) ?? null)}
                          className="absolute inset-0 cursor-pointer opacity-0 disabled:cursor-default"
                        >
                          <option value="">{t("unassigned")}</option>
                          {options.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.fullName || m.userId}
                              {m.isActive ? "" : ` (${t("respMemberInactive")})`}
                            </option>
                          ))}
                        </select>
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
            {warnings.map((w) => (
              <p key={w.key} className="mt-1 text-xs text-warning">
                {w.text}
                {w.clear && canEdit && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => change(cat, w.clear!, "", null)}
                    className="ml-2 inline-flex min-h-9 items-center rounded-full border border-danger/50 px-3 align-middle text-xs font-medium text-danger hover:bg-danger/10 disabled:opacity-60"
                  >
                    {t("respClear")}
                  </button>
                )}
              </p>
            ))}
          </div>
        );
      })}
    </div>
  );
}
