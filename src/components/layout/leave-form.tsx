"use client";

// Форма отдельного экрана («Править карточку», «Добавить документ») с серверным
// действием: после записи — шаг назад к экрану, откуда её открыли.
//
// Раньше такие действия заканчивались `redirect(карточка)`. В server action это
// push: под карточкой оставалась заполненная форма, и «назад» с карточки снова
// открывал её (17.10). Правило — src/lib/layout/leave.ts.
//
// Действие возвращает адрес, если вернуться надо с отметкой (`?vacationYearChanged=1`):
// тогда экран под формой заменяется этим адресом. Без `back` (форма не отдельным
// экраном) — только перечитать текущий.
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useLeave } from "@/components/layout/use-leave";

export function LeaveForm({
  action,
  back,
  className,
  children,
}: {
  action: (formData: FormData) => Promise<string | null | void>;
  back?: string;
  className?: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const leave = useLeave();
  return (
    <form
      className={className}
      action={async (formData) => {
        const mark = await action(formData);
        if (mark) leave.backTo(mark);
        else if (back) leave.back(back, { refresh: true });
        else router.refresh();
      }}
    >
      {children}
    </form>
  );
}
