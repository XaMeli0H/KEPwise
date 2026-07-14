"use client";

// Кнопка сабмита для форм с server action. Двухуровневая защита от дублей:
//  1) useFormStatus() → на время отправки кнопка дизейблится + спиннер (ловит
//     обычный двойной тап человека — клики с интервалом);
//  2) синхронный ref-замок на onClick → блокирует «залп» кликов в ОДИН тик
//     (быстрее, чем React успеет выставить disabled): первый клик ставит замок,
//     остальные гасятся preventDefault. Критично для append-only записей
//     (пробег, ремонты, документы), где каждый лишний сабмит = лишняя строка.
// Работает внутри любого <form action={...}>, в т.ч. в серверных компонентах.

import { useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/button";
import type { ComponentProps, MouseEvent } from "react";

type Props = Omit<ComponentProps<typeof Button>, "type" | "loading"> & {
  /** Внешняя блокировка (например, невалидная форма) поверх pending. */
  disabled?: boolean;
};

export function SubmitButton({ disabled, children, onClick, ...props }: Props) {
  const { pending } = useFormStatus();
  const locked = useRef(false);

  // Снимаем замок, когда сабмит завершился (pending снялся). При server action с
  // redirect компонент просто размонтируется — там сброс и не нужен.
  useEffect(() => {
    if (!pending) locked.current = false;
  }, [pending]);

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    const form = e.currentTarget.form;
    // Невалидную форму не запираем: сабмита всё равно не будет, пусть браузер
    // покажет нативную валидацию, а замок не «залипнет».
    if (form && !form.checkValidity()) {
      onClick?.(e);
      return;
    }
    if (locked.current) {
      e.preventDefault();
      return;
    }
    locked.current = true;
    onClick?.(e);
  };

  return (
    <Button
      type="submit"
      loading={pending}
      disabled={disabled || pending}
      {...props}
      onClick={handleClick}
    >
      {children}
    </Button>
  );
}
