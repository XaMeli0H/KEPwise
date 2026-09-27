"use client";

// Форма «Добавить отсутствие». До 27.09 была серверной формой: отказ действия
// (конец раньше начала, отпуск поверх отпуска) уводил на экран ошибки, и
// введённое пропадало (ночной аудит 27.09, S1-M4). Теперь отказ — строкой под
// кнопкой, поля остаются как были, а «по» не даёт выбрать день раньше «с».
//
// Отправка — через onSubmit, а не `<form action>`: React 19 после действия
// формы сбрасывает её поля, то есть при отказе человек снова терял бы ввод.
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";

export type LeaveAddResult = { error?: string } | void;

export function LeaveAddForm({
  action,
  submitLabel,
  className,
  children,
}: {
  action: (formData: FormData) => Promise<LeaveAddResult>;
  submitLabel: string;
  className?: string;
  children: ReactNode;
}) {
  const { tError } = useI18n();
  const form = useRef<HTMLFormElement>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // «По» не раньше «с»: браузер сам не даст выбрать и отправить такой день.
  useEffect(() => {
    const el = form.current;
    if (!el) return;
    const sync = () => {
      const starts = el.elements.namedItem("starts_on") as HTMLInputElement | null;
      const ends = el.elements.namedItem("ends_on") as HTMLInputElement | null;
      if (starts && ends) ends.min = starts.value;
    };
    el.addEventListener("change", sync);
    el.addEventListener("input", sync);
    return () => {
      el.removeEventListener("change", sync);
      el.removeEventListener("input", sync);
    };
  }, []);

  return (
    <form
      ref={form}
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        if (pending) return;
        const data = new FormData(e.currentTarget);
        setError(null);
        startTransition(async () => {
          const res = await action(data);
          if (res && res.error) setError(tError(res.error));
          // Успех без перехода (форма под списком): поля — к исходным, как было
          // у серверной формы; с переходом компонент просто размонтируется.
          else form.current?.reset();
        });
      }}
    >
      {children}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <Button type="submit" className="w-full" loading={pending} disabled={pending}>
        {submitLabel}
      </Button>
    </form>
  );
}
