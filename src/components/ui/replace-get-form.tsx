"use client";

import { useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";

/**
 * GET-форма фильтра на экране списка (поиск, свой период), которая при отправке
 * ЗАМЕНЯЕТ адрес, а не кладёт новый в историю (решение владельца 01.10):
 * «назад» ведёт на прежний экран, а не на прежний фильтр. Адрес тот же, что
 * дала бы обычная форма: поля — в query, пустые не пишем. Без JS остаётся
 * обычной GET-формой (`action`/`method` на месте) — работает, просто с записью
 * в историю. Сторож — `src/lib/qa/filter-history.test.ts`.
 */
export function ReplaceGetForm({
  action,
  className,
  children,
}: {
  /** Путь, куда уходит форма; по умолчанию — текущий экран. */
  action?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, start] = useTransition();

  return (
    <form
      action={action}
      method="get"
      className={`${className ?? ""} transition-opacity ${pending ? "opacity-60" : ""}`}
      aria-busy={pending || undefined}
      onSubmit={(e) => {
        e.preventDefault();
        const q = new URLSearchParams();
        new FormData(e.currentTarget).forEach((v, k) => {
          if (typeof v === "string" && v !== "") q.set(k, v);
        });
        const qs = q.toString();
        const path = action ?? pathname;
        start(() => router.replace(qs ? `${path}?${qs}` : path, { scroll: false }));
      }}
    >
      {children}
    </form>
  );
}
