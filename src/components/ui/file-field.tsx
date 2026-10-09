"use client";

// Поле выбора файла на языке приложения (09.10). Голый <input type="file"> браузер
// рисует сам и подписывает на языке СВОИХ настроек: в немецком KEPwise у человека с
// русским браузером стояло «Выберите файл · Файл не выбран». Сам input здесь
// остаётся — с name, required, accept и ref, как был, — но визуально скрыт, а
// кнопка и подпись — наши, из словаря. Сторож — src/lib/qa/native-file-input.test.ts.

import { useId, useState, type InputHTMLAttributes, type Ref } from "react";
import { useI18n } from "@/lib/i18n/context";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "className"> & {
  ref?: Ref<HTMLInputElement>;
  /** Классы обёртки (ширина, отступы). */
  className?: string;
};

export function FileField({ id, ref, onChange, disabled, multiple, className, ...rest }: Props) {
  const { t, tf } = useI18n();
  const autoId = useId();
  const inputId = id ?? autoId;
  const [names, setNames] = useState<string[]>([]);

  const caption =
    names.length === 0 ? t("fileNoneChosen") : names.length === 1 ? names[0] : tf("filesChosen", { n: names.length });

  return (
    <div className={`flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm ${className ?? ""}`}>
      <input
        {...rest}
        ref={ref}
        id={inputId}
        type="file"
        multiple={multiple}
        disabled={disabled}
        className="peer sr-only"
        onChange={(e) => {
          setNames(Array.from(e.target.files ?? []).map((f) => f.name));
          onChange?.(e);
        }}
      />
      <label
        htmlFor={inputId}
        aria-hidden="true"
        className={`inline-flex min-h-11 shrink-0 items-center rounded-xl bg-muted px-4 font-medium text-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-accent ${
          disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
        }`}
      >
        {multiple ? t("filesChoose") : t("fileChoose")}
      </label>
      <span className="min-w-0 truncate text-muted-foreground" aria-live="polite">
        {caption}
      </span>
    </div>
  );
}
