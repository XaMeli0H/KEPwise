// src/lib/incidents/fine-status.ts — статус штрафа и корзина для чипов списка.
//
// Статус НЕ хранится в базе (спек § 4.1): хранить его рядом с датами значит
// однажды получить «оплачен» без даты оплаты. Здесь одно правило на продукт —
// список, карточка, карточка машины и статистика читают его отсюда.
//
// Без I/O: те же правила нужны экранам и ночной ленте напоминаний.

/**
 * Поля дат исхода. Общий реестр типов штрафа (`src/types/database.ts`) приезжает
 * вместе с ключом модуля; до тех пор объявление живёт здесь, чтобы чистая логика
 * не ждала реестра. Значения те же — при слиянии остаётся импорт.
 */
type FineStatusDateField = "forwarded_on" | "paid_on" | "appealed_on";

export type FineStatus =
  | "voided"
  | "paid"
  | "appealed"
  | "forwarded"
  | "driver_known"
  | "driver_unresolved"
  | "received";

/** Поля, которых хватает для статуса: карточке не нужно тянуть всю строку. */
export interface FineStatusInput {
  voided_at: string | null;
  paid_on: string | null;
  appealed_on: string | null;
  forwarded_on: string | null;
  driver_id: string | null;
  /**
   * Водитель так, как он написан в письме, когда сотрудник не привязан (импорт).
   * Обязательное поле: забытый вызов должен падать в tsc, а не молча считать
   * «водитель не назван». Непустой текст — тоже названный водитель.
   */
  driver_name: string;
  /** «Водитель не установлен, платит фирма» — штатный исход, а не пустота. */
  driver_unresolved: boolean;
}

/**
 * Водитель назван: привязан сотрудник или в письме стоит человеческое имя. При
 * `driver_unresolved` текст в `driver_name` — название фирмы («Sigma Logistik»,
 * импорт), а не водитель: такая строка «не установлен, платит фирма», и называть
 * её «водитель известен» значило бы спрятать её из чипа «Водитель не установлен».
 */
function hasNamedDriver(f: Pick<FineStatusInput, "driver_id" | "driver_name" | "driver_unresolved">): boolean {
  return !!f.driver_id || (!f.driver_unresolved && f.driver_name.trim() !== "");
}

/**
 * Статус по датам, порядок — из спека § 4.1.
 *
 * `appealed_on` вместе с `paid_on` — законный путь (обжаловали, проиграли,
 * заплатили), поэтому оплата стоит выше обжалования и противоречием это не
 * считается. `voided_at` перебивает всё: ошибочный штраф остаётся в истории,
 * но ни расходом фирмы, ни счётом водителя он больше не является.
 */
export function fineStatus(f: FineStatusInput): FineStatus {
  if (f.voided_at) return "voided";
  if (f.paid_on) return "paid";
  if (f.appealed_on) return "appealed";
  if (f.forwarded_on) return "forwarded";
  if (hasNamedDriver(f)) return "driver_known";
  if (f.driver_unresolved) return "driver_unresolved";
  return "received";
}

export type FineBucket = "needs_driver" | "awaiting_authority" | "to_pay" | "closed";

/**
 * Корзина чипа. РОВНО ОДНА на штраф: корзины не пересекаются, поэтому счётчики
 * чипов складываются в общее число строк, и человек не ищет, где же «потерялся»
 * штраф, который попал сразу в два фильтра.
 *
 * Порядок проверок и есть решение спека § 4.2: чип «нужен водитель» исключает и
 * `driver_unresolved` (штатный исход «платит фирма»), и `forwarded_on` (ответ
 * «Fahrer nicht feststellbar» органу уже отправлен) — оба отпадают раньше.
 *
 * Дата `forwarded_on` покрывает оба случая: «Fahrer nicht feststellbar» органу
 * и переотправку штрафа водителю. В обоих срок оплаты для фирмы погашается
 * (см. `fineDeadlines`), поэтому корзина общая — «Переотправлен».
 */
export function fineBucket(f: FineStatusInput): FineBucket {
  if (f.voided_at || f.paid_on) return "closed";
  if (f.forwarded_on || f.appealed_on) return "awaiting_authority";
  if (!hasNamedDriver(f) && !f.driver_unresolved) return "needs_driver";
  return "to_pay";
}

/**
 * «Нужна сумма» — вопрос только корзины «к оплате» (спек § 7.3): у штрафа, где
 * сначала нужен водитель или который уже ушёл органу/водителю, пустая сумма
 * не требует действия, и красить её значило бы врать про очередь.
 */
export function fineNeedsAmount(f: FineStatusInput & { amount: number | null }): boolean {
  return fineBucket(f) === "to_pay" && f.amount == null;
}

/** Поле исхода → ключ подписи кнопки. Порядок — как на карточке. */
export const FINE_STATUS_FIELDS: { field: FineStatusDateField; labelKey: string }[] = [
  { field: "forwarded_on", labelKey: "fineForwarded" },
  { field: "paid_on", labelKey: "finePaid" },
  { field: "appealed_on", labelKey: "fineAppealed" },
];
