"use client";

// Кнопка «закрыть этот экран» для серверных страниц: шаг назад к экрану, откуда
// пришли, а без истории — на `fallback`. Ссылка на тот же экран здесь не годится:
// она кладёт его в историю второй раз, и «назад» после неё стоит на месте
// (правило в src/lib/layout/leave.ts).
import type { ReactNode } from "react";
import { useLeave } from "@/components/layout/use-leave";

export function LeaveButton({
  fallback,
  className,
  children,
}: {
  fallback: string;
  className?: string;
  children: ReactNode;
}) {
  const leave = useLeave();
  return (
    <button type="button" onClick={() => leave.back(fallback)} className={className}>
      {children}
    </button>
  );
}
