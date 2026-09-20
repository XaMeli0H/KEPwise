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
import { formatDate } from "@/lib/i18n/datetime";
import { splitPaidUnpaid, workdaysInclusive, type VacationWeek } from "@/lib/scheduling/vacation";

export function LeaveSplitHint({
  remainingById,
  leavingById,
  week,
  holidays,
}: {
  /** Остаток отпуска по сотрудникам; null — лимит не задан, делить нечего. */
  remainingById: Record<string, number | null>;
  /**
   * Дата ухода по сотрудникам (`employed_until`); null — человек не уходит.
   * Нужна для второго предупреждения: «догулять остаток» перед увольнением —
   * обычное дело, но дни за датой ухода попадут в годовой расчёт, и бухгалтер
   * узнает об этом через месяц, если не сказать здесь.
   */
  leavingById?: Record<string, string | null>;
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
  /** Дата ухода, за которую вылезает отпуск; null — не вылезает. */
  const [pastLeaving, setPastLeaving] = useState<string | null>(null);

  useEffect(() => {
    const form = box.current?.closest("form");
    if (!form) return;
    // Первого чтения нет намеренно: форма открывается пустой, считать нечего,
    // а setState прямо в эффекте — та самая ошибка, что ловит линтер.
    const read = () => {
      const data = new FormData(form);
      const value = (name: string) => String(data.get(name) ?? "");
      // Выход за дату ухода считаем ДО проверки вида отпуска: за свой счёт и
      // «прочее» тоже не бывают после последнего рабочего дня.
      const until = leavingById?.[value("employee_id")] ?? null;
      const ends = value("ends_on");
      setPastLeaving(until && ends && ends > until ? until : null);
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
  }, [remainingById, leavingById, week, holidayKey]);

  // Обёртка рендерится всегда: по ней эффект и находит форму. Если прятать её
  // целиком, ссылки не будет и подсказка не появится никогда.
  return (
    <div ref={box} className="space-y-2">
      {split && split.unpaid > 0 && (
        <p className="rounded-xl border border-warning/40 bg-warning/10 p-2 text-xs text-warning">
          {tFormat(locale, "leaveSplitWarning", { paid: split.paid, unpaid: split.unpaid })}
        </p>
      )}
      {/* Не запрет: § 5 BUrlG допускает разные случаи, и решение за кадровиком. */}
      {pastLeaving && (
        <p className="rounded-xl border border-warning/40 bg-warning/10 p-2 text-xs text-warning">
          {tFormat(locale, "leaveAfterLeavingWarning", { date: formatDate(pastLeaving, null, locale) })}
        </p>
      )}
    </div>
  );
}
