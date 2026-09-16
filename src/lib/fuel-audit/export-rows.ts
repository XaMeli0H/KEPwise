// src/lib/fuel-audit/export-rows.ts — листы выгрузки «Заправки за период». Чистые, без БД.
//
// Пустая привязка и отсутствующая цена — пустая ячейка, а не ноль: ноль в Excel читается
// как «бесплатно» и молча попадает в сумму столбца, которую бухгалтер сверяет со счётом.
//
// Аннулированная строка из файла НЕ исчезает (решение 15): иначе выгрузка не сходится с
// экраном и с самой выпиской провайдера. Отличает её колонка «Статус»; причина
// аннулирования отдельной колонкой не идёт — её место в карточке заправки.
import { productLabelKey, productUnitKey, resolutionLabelKey } from "./labels";
import type { TransactionListRow } from "./query";
import type { Totals } from "./totals";

export type ExportLabels = { t: (key: string) => string; formatDateTime: (iso: string) => string };
type Sheet = { headers: string[]; rows: (string | number | null)[][] };

export function transactionSheet(rows: TransactionListRow[], l: ExportLabels): Sheet {
  return {
    headers: [
      l.t("fuelExportColDateTime"), l.t("fcNumber"), l.t("fcLabel"), l.t("driver"), l.t("vehicle"),
      l.t("fuelStation"), l.t("fuelPriceProduct"), l.t("fuelExportColQuantity"), l.t("fuelExportColUnit"),
      l.t("fuelTotalGrossPump"), l.t("fuelExportColNetPrice"), l.t("fuelTotalNet"), l.t("fuelExportColStatus"),
    ],
    rows: rows.map((r) => {
      const resolution = resolutionLabelKey(r.resolution);
      return [
        l.formatDateTime(r.occurred_at),
        r.card_number_raw,
        r.card_label_raw,
        r.employee?.full_name ?? "",
        r.vehicle ? `${r.vehicle.fleet_number} · ${r.vehicle.plate_number}` : "",
        // Короткое имя станции — то же, что во всех списках; длинная строка из файла
        // остаётся запасным вариантом, пока короткого имени не завели.
        r.station?.short_name || r.station?.name_raw || "",
        l.t(productLabelKey(r.product)),
        r.liters,
        l.t(productUnitKey(r.product)),
        r.pump_amount_gross,
        r.net_price,
        r.net_amount,
        r.voided_at ? l.t("fuelExportVoided") : resolution ? l.t(resolution) : "",
      ];
    }),
  };
}

/**
 * Итоги по продуктам. Литры разных продуктов не складываются (решение 1), поэтому общей
 * строки «всего» нет. Последняя строка — сколько заправок осталось без цены: без неё
 * нетто выглядит полным, и расхождение со счётом спишут на провайдера, а дело в нашей
 * таблице цен. Строка стоит всегда, в том числе с нулём: её отсутствие читалось бы как
 * «про это не сказали», а не как «таких строк нет».
 */
export function productTotalsSheet(totals: Totals, l: ExportLabels): Sheet {
  return {
    headers: [
      l.t("fuelPriceProduct"), l.t("fuelExportColQuantity"), l.t("fuelExportColUnit"),
      l.t("fuelTotalNet"), l.t("fuelTotalCount"),
    ],
    rows: [
      ...totals.byProduct.map((b) => [
        l.t(productLabelKey(b.product)), b.liters, l.t(productUnitKey(b.product)),
        // Продукт, у которого нет ни одной цены, даёт сумму 0 — и «0,00 €» в файле
        // читается как «AdBlue достался бесплатно», а не «ещё не посчитано». Экран
        // здесь показывает пустоту (`b.netAmount > 0`), файл обязан говорить то же самое.
        b.netAmount > 0 ? b.netAmount : null,
        b.count,
      ]),
      [l.t("fuelUnpriced"), null, "", null, totals.unpriced],
    ],
  };
}
