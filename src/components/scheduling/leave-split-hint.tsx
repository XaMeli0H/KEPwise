"use client";

// Предупреждение под формой отпуска: дней просят больше, чем осталось.
// Не запрет — отпуск за свой счёт законен. Важно лишь, чтобы человек узнал об
// этом здесь, а не из расчётного листка.
//
// Клиентский блок слушает СВОЮ форму по событиям, а не оборачивает её поля:
// форма рендерится на сервере вместе с server action, и разбирать её ради
// подсказки было бы дороже пользы.
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { tFormat } from "@/lib/i18n/messages";
import { splitPaidUnpaid, workdaysInclusive, type VacationWeek } from "@/lib/scheduling/vacation";

export function LeaveSplitHint({
  remainingById,
  week,
  holidays,
}: {
  /** Остаток отпуска по сотрудникам; null — лимит не задан, делить нечего. */
  remainingById: Record<string, number | null>;
  /** Какие дни списываются (134): пн–пт или пн–сб. */
  week?: VacationWeek;
  /** Праздники земли (148), ISO-даты — не списываются. */
  holidays?: string[];
}) {
  const { locale } = useI18n();
  // Массив приходит новым на каждый рендер; в зависимостях — его содержимое.
  const holidayKey = (holidays ?? []).join(",");
  const box = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState<{ paid: number; unpaid: number } | null>(null);

  useEffect(() => {
    const form = box.current?.closest("form");
    if (!form) return;
    // Первого чтения нет намеренно: форма открывается пустой, считать нечего,
    // а setState прямо в эффекте — та самая ошибка, что ловит линтер.
    const read = () => {
      const data = new FormData(form);
      const value = (name: string) => String(data.get(name) ?? "");
      // Неоплачиваемый отпуск и «прочее» делить не на что.
      if (value("leave_type") !== "vacation") return setSplit(null);
      // Рабочие дни компании, как и остаток: две недели — 10 или 12 дней, а не 14.
      const days = workdaysInclusive(value("starts_on"), value("ends_on"), week, new Set(holidayKey ? holidayKey.split(",") : []));
      setSplit(splitPaidUnpaid(days, remainingById[value("employee_id")] ?? null));
    };
    form.addEventListener("input", read);
    form.addEventListener("change", read);
    return () => {
      form.removeEventListener("input", read);
      form.removeEventListener("change", read);
    };
  }, [remainingById, week, holidayKey]);

  // Обёртка рендерится всегда: по ней эффект и находит форму. Если прятать её
  // целиком, ссылки не будет и подсказка не появится никогда.
  return (
    <div ref={box}>
      {split && split.unpaid > 0 && (
        <p className="rounded-xl border border-warning/40 bg-warning/10 p-2 text-xs text-warning">
          {tFormat(locale, "leaveSplitWarning", { paid: split.paid, unpaid: split.unpaid })}
        </p>
      )}
    </div>
  );
}
