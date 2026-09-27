"use client";

import { useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";

// Обычная GET-форма экранов статистики, которая отправляется сама при смене
// поля — без кнопки «Показать». Адрес тот же, что дала бы форма: поля формы
// в query, пустые не пишем. Без JS форма остаётся формой (кнопка в <noscript>
// у вызывающего). `resets`: смена поля сбрасывает зависимые (сменили компанию —
// прежний человек из другой компании больше не выбран).
export function AutoSubmitForm({
  className,
  resets,
  children,
}: {
  className?: string;
  resets?: Record<string, string[]>;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, start] = useTransition();

  const go = (form: HTMLFormElement, changed?: string) => {
    const q = new URLSearchParams();
    const drop = new Set(changed ? (resets?.[changed] ?? []) : []);
    new FormData(form).forEach((v, k) => {
      if (typeof v === "string" && v !== "" && !drop.has(k)) q.set(k, v);
    });
    start(() => router.replace(`${pathname}?${q.toString()}`, { scroll: false }));
  };

  return (
    <form
      method="get"
      className={`${className ?? ""} transition-opacity ${pending ? "opacity-60" : ""}`}
      aria-busy={pending || undefined}
      onChange={(e) => {
        const el = e.target as unknown as HTMLInputElement | HTMLSelectElement;
        // Поле даты шлёт change на каждую цифру года при ручном вводе («0002-…») —
        // ждём правдоподобную дату, иначе каждая цифра — лишний переход.
        if (el.type === "date" && el.value !== "" && !/^(19|20)\d{2}-\d{2}-\d{2}$/.test(el.value)) return;
        go(e.currentTarget, el.name);
      }}
      onSubmit={(e) => {
        e.preventDefault();
        go(e.currentTarget);
      }}
    >
      {children}
    </form>
  );
}
