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
import { SICK_KIND } from "./sick-kind";
import { formatDate, formatDays } from "@/lib/i18n/datetime";
import { splitLeaveByYear, splitPaidUnpaidByYear, type VacationWeek } from "@/lib/scheduling/vacation";
import { splitHintMessage } from "@/lib/scheduling/leave-label";

/** Остаток сотрудника для подсказки (спек 01.10, «Подсказка оплачиваемого»). */
export interface LeaveSplitBalance {
  /** Год остатка по поясу фирмы; null — гроссбуха нет. */
  year: number | null;
  remaining: number | null;
  /** Остаток следующего года — заявка через Новый год. */
  next: number | null;
  /** Перенос в следующий год считается сам из этого остатка. */
  nextCarryLinked: boolean;
  /** Остаток вписан вручную на эту дату: отпуск до неё в цифре уже учтён. */
  anchorDate: string | null;
  /** Перенос с прошлого года неизвестен: остаток посчитан без него. */
  carryUnknown?: boolean;
  /** Права ещё нет (стажёр без договора, договор с будущего года). */
  notYet?: boolean;
}

export function LeaveSplitHint({
  balanceById,
  leavingById,
  week,
  holidays,
}: {
  /** Остаток отпуска по сотрудникам: этот год и следующий. */
  balanceById: Record<string, LeaveSplitBalance>;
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
  const { tf, locale } = useI18n();
  // Массив приходит новым на каждый рендер; в зависимостях — его содержимое.
  const holidayKey = (holidays ?? []).join(",");
  const box = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState<
    { paid: number; unpaid: number; carryUnknownYear: number | null; notYet: boolean } | null
  >(null);
  /** Дата якоря, раньше которой начинается отпуск; null — не раньше. */
  const [beforeAnchor, setBeforeAnchor] = useState<string | null>(null);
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
      // Больничный — не отпуск: ни остатка, ни «после даты ухода» у него нет.
      if (value("leave_type") === SICK_KIND) {
        setPastLeaving(null);
        setBeforeAnchor(null);
        return setSplit(null);
      }
      const until = leavingById?.[value("employee_id")] ?? null;
      const ends = value("ends_on");
      setPastLeaving(until && ends && ends > until ? until : null);
      // Неоплачиваемый отпуск и «прочее» делить не на что.
      if (value("leave_type") !== "vacation") {
        setBeforeAnchor(null);
        return setSplit(null);
      }
      const balance = balanceById[value("employee_id")];
      const starts = value("starts_on");
      // Остаток вписан вручную на дату: отпуск раньше неё уже в цифре и
      // остаток не сдвинет — говорим, чтобы не ждали списания (спек 01.10).
      const anchor = balance?.anchorDate ?? null;
      const before = anchor && starts && starts < anchor && starts.slice(0, 4) === anchor.slice(0, 4) ? anchor : null;
      setBeforeAnchor(before);
      if (!balance || balance.year == null) return setSplit(null);
      // Рабочие дни компании, как и остаток: две недели — 10 или 12 дней, а не 14.
      // Через Новый год — по годам: дни каждого года против остатка своего года.
      // Дни до якоря остаток не трогают — их и не сверяем.
      const parts = splitLeaveByYear(
        before ?? starts,
        value("ends_on"),
        week,
        new Set(holidayKey ? holidayKey.split(",") : []),
      );
      const result = splitPaidUnpaidByYear(parts, {
        year: balance.year,
        remaining: balance.remaining,
        next: balance.next,
        nextCarryLinked: balance.nextCarryLinked,
      });
      // Перенос неизвестен — остаток занижен, «за свой счёт» может быть
      // неправдой: говорим об этом в самом предупреждении.
      const year = balance.year;
      setSplit(
        result && { ...result, carryUnknownYear: balance.carryUnknown ? year - 1 : null, notYet: Boolean(balance.notYet) },
      );
    };
    form.addEventListener("input", read);
    form.addEventListener("change", read);
    return () => {
      form.removeEventListener("input", read);
      form.removeEventListener("change", read);
    };
  }, [balanceById, leavingById, week, holidayKey]);

  const message = splitHintMessage(split, split ?? {});

  // Обёртка рендерится всегда: по ней эффект и находит форму. Если прятать её
  // целиком, ссылки не будет и подсказка не появится никогда.
  return (
    <div ref={box} className="space-y-2">
      {message && (
        <p className="rounded-xl border border-warning/40 bg-warning/10 p-2 text-xs text-warning">
          {tf(
            message.key,
            Object.fromEntries(
              Object.entries(message.params).map(([k, n]) => [k, k === "year" ? String(n) : formatDays(n, locale)]),
            ),
          )}
        </p>
      )}
      {beforeAnchor && (
        <p className="rounded-xl border border-border bg-muted/40 p-2 text-xs text-muted-foreground">
          {tf("vacationBeforeAnchorHint", { date: formatDate(beforeAnchor, null, locale) })}
        </p>
      )}
      {/* Не запрет: § 5 BUrlG допускает разные случаи, и решение за кадровиком. */}
      {pastLeaving && (
        <p className="rounded-xl border border-warning/40 bg-warning/10 p-2 text-xs text-warning">
          {tf("leaveAfterLeavingWarning", { date: formatDate(pastLeaving, null, locale) })}
        </p>
      )}
    </div>
  );
}
