// Плашка продукта у строки заправки (05.11). В счёте Hoyer AdBlue стоит отдельным блоком
// со своим «Zw.-Summe», а в списке KEPwise строки шли подряд с одной единицей «л» —
// 25,4 л AdBlue за 20,30 € читались как пропавшая из счёта заправка дизеля, и фирма
// начала подозревать импорт. Дизель — обычная строка без плашки: плашка на каждой
// строке стала бы шумом и спрятала бы ту, ради которой она есть.
//
// Без хуков: подпись передаёт вызывающий — список рисуется и на сервере (t(locale, …)),
// и в клиентских компонентах (useI18n).
import { isAuditedProduct } from "@/lib/fuel-audit/audited";
import type { FuelProduct } from "@/types/database";

/** Нужна ли строке плашка: всё, кроме дизеля. */
export function productNeedsBadge(product: FuelProduct): boolean {
  return product !== "diesel";
}

export function ProductBadge({
  product,
  label,
  notAudited,
}: {
  product: FuelProduct;
  label: string;
  /**
   * Подсказка «в аудите не проверяется» (12.11) — всплывает у продукта вне аудита (AdBlue),
   * места в строке не занимает. У проверяемых продуктов не выводится, даже если подана.
   */
  notAudited?: string;
}) {
  if (!productNeedsBadge(product)) return null;
  // AdBlue — синим (так его и узнают: синяя крышка, синий пистолет); прочее — нейтрально.
  // Сплошной синий с белым текстом — читается и в светлой, и в тёмной теме (полупрозрачный
  // синий текст на тёмно-синем фоне терял контраст).
  const tone = product === "adblue" ? "bg-accent text-accent-foreground" : "bg-muted text-foreground ring-1 ring-border";
  return (
    <span
      className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold leading-tight ${tone}`}
      title={notAudited && !isAuditedProduct(product) ? notAudited : undefined}
    >
      {label}
    </span>
  );
}
