"use client";

// Значение, которое копируется нажатием: телефон, адрес, налоговый номер,
// IBAN. Кадровик вбивает их в формы Lohnbüro и банка десятки раз — переписывать
// с экрана глупо. Отклик минимальный: «Скопировано» рядом на полторы секунды,
// без тостов поверх экрана.
//
// `copy` — то, что уходит в буфер, если оно отличается от показанного: IBAN
// и номера на экране с пробелами для глаз, а формы банков и DATEV ждут их
// без пробелов (ISO 13616).
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n/context";

export function CopyValue({ value, copy, className = "" }: { value: string; copy?: string; className?: string }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const id = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(id);
  }, [done]);

  const onClick = async () => {
    try {
      await navigator.clipboard.writeText(copy ?? value);
      setDone(true);
    } catch {
      // Буфер недоступен (http без TLS, старый браузер) — молча, значение всё
      // равно видно и выделяется пальцем.
    }
  };

  return (
    <button
      type="button"
      onClick={onClick}
      title={t("copyHint")}
      className={`inline-flex max-w-full items-start gap-1.5 rounded-md text-left hover:bg-muted/60 active:bg-muted ${className}`}
    >
      <span className="min-w-0 break-words">{value}</span>
      <span
        aria-live="polite"
        className={`shrink-0 text-[10px] font-normal text-emerald-500 transition-opacity ${done ? "opacity-100" : "opacity-0"}`}
      >
        {t("copied")}
      </span>
    </button>
  );
}
