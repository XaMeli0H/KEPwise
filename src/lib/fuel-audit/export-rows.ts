// src/lib/fuel-audit/export-rows.ts — листы выгрузки «Заправки за период». Чистые, без БД.
//
// Пустая привязка и отсутствующая цена — пустая ячейка, а не ноль: ноль в Excel читается
// как «бесплатно» и молча попадает в сумму столбца, которую бухгалтер сверяет со счётом.
//
// Аннулированная строка из файла НЕ исчезает (решение 15): иначе выгрузка не сходится с
// экраном и с самой выпиской провайдера. Отличает её колонка «Статус», а отдельная
// колонка «Аннулирована» называет ПРИЧИНУ (решение 55): аннулированные строки стоят вне
// всех сумм, а в счёте провайдера они есть — и разницу «по строкам − по счёту» из файла
// иначе нечем объяснить. По той же причине у них свой лист итогов.
//
// Имя водителя проходит через `person` (решение 47): без галочки «Имена водителей» в
// файле стоит «Водитель 1…N». Файл уходит внешнему бухгалтеру и не отзывается.
import { lineNet } from "./line-net";
import { productLabelKey, productUnitKey, resolutionLabelKey } from "./labels";
import type { TransactionListRow } from "./query";
import type { Totals } from "./totals";
import type { FuelProduct } from "@/types/database";
import { stationLabel } from "./station-name";

export type ExportLabels = {
  t: (key: string) => string;
  formatDateTime: (iso: string) => string;
  /**
   * Имя человека для файла. Не передали — пишем как есть (так работают внутренние
   * вызовы и тесты); экран выгрузок передаёт обезличивание по галочке.
   */
  person?: (employeeId: string | null, fullName: string | null) => string;
};
type Sheet = { headers: string[]; rows: (string | number | null)[][] };

function personName(r: TransactionListRow, l: ExportLabels): string {
  return l.person ? l.person(r.employee_id, r.employee?.full_name ?? null) : (r.employee?.full_name ?? "");
}

export function transactionSheet(rows: TransactionListRow[], l: ExportLabels): Sheet {
  return {
    headers: [
      l.t("fuelExportColDateTime"), l.t("fcNumber"), l.t("driver"), l.t("vehicle"), l.t("fleetNumber"),
      l.t("fuelStation"), l.t("fuelPriceProduct"), l.t("fuelExportColQuantity"), l.t("fuelExportColUnit"),
      l.t("fuelTotalGrossPump"), l.t("fuelExportColNetPrice"), l.t("fuelTotalNet"), l.t("fuelExportColStatus"),
      l.t("fuelExportColVoided"),
    ],
    rows: rows.map((r) => {
      const resolution = resolutionLabelKey(r.resolution);
      return [
        l.formatDateTime(r.occurred_at),
        r.card_number_raw,
        personName(r, l),
        // Машина — госномер, номер в парке — своей колонкой (07.10): в одной ячейке «№ · госномер»
        // по нему не отфильтровать и не отсортировать.
        r.vehicle?.plate_number ?? "",
        r.vehicle?.fleet_number ?? "",
        // Короткое имя станции — то же, что во всех списках: заданное или составленное.
        stationLabel(r.station),
        l.t(productLabelKey(r.product)),
        r.liters,
        l.t(productUnitKey(r.product)),
        r.pump_amount_gross,
        r.net_price,
        // Нетто строки — одно правило с итогом (lineNet): иначе сумма колонки не сходилась
        // с листом итогов у периода, закрытого счётом.
        lineNet(r),
        r.voided_at ? l.t("fuelExportVoided") : resolution ? l.t(resolution) : "",
        // Причина аннулирования обязательна при отмене, но у строк старше правила её
        // может не быть — тогда хотя бы слово, а не пустая ячейка рядом со статусом.
        r.voided_at ? r.void_reason || l.t("fuelExportVoided") : "",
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

/** Фиксированный порядок продуктов — тот же, что в `totals.ts`. */
const PRODUCT_ORDER: FuelProduct[] = ["diesel", "petrol", "electric", "adblue", "other"];

/** Целые сотые, как в `totals.ts`: сумма float на длинном списке уезжает за цент. */
const toHundredths = (n: number) => Math.round(n * 100);

/**
 * Отдельный итог аннулированного (решение 55). Эти строки стоят вне всех сумм отчёта,
 * а в счёте провайдера они есть — поэтому «по строкам − по счёту» объясняется только
 * этим листом. Ничего аннулированного за период нет — лист всё равно есть, одной
 * строкой «нет аннулированных»: молчание читалось бы как «про это не сказали».
 */
export function voidedTotalsSheet(rows: readonly TransactionListRow[], l: ExportLabels): Sheet {
  const headers = [
    l.t("fuelPriceProduct"), l.t("fuelExportColQuantity"), l.t("fuelExportColUnit"),
    l.t("fuelTotalNet"), l.t("fuelTotalGrossPump"), l.t("fuelTotalCount"),
  ];
  const acc = new Map<FuelProduct, { liters: number; net: number; gross: number; grossRows: number; count: number }>();
  for (const r of rows) {
    if (!r.voided_at) continue;
    const cur = acc.get(r.product) ?? { liters: 0, net: 0, gross: 0, grossRows: 0, count: 0 };
    cur.liters += toHundredths(r.liters);
    cur.net += toHundredths(lineNet(r) ?? 0);
    // Цена на колонке есть не у всех строк: счёт её не печатает вовсе (168). Считаем
    // только то, что названо, и отдельно помним, было ли названо хоть раз — иначе
    // «0,00 €» в файле прочтут как «заправка досталась даром».
    if (r.pump_amount_gross !== null) {
      cur.gross += toHundredths(r.pump_amount_gross);
      cur.grossRows += 1;
    }
    cur.count += 1;
    acc.set(r.product, cur);
  }
  if (acc.size === 0) return { headers, rows: [[l.t("fuelExportNoVoided"), null, "", null, null, 0]] };
  return {
    headers,
    rows: PRODUCT_ORDER.filter((p) => acc.has(p)).map((p) => {
      const b = acc.get(p)!;
      return [
        l.t(productLabelKey(p)), b.liters / 100, l.t(productUnitKey(p)),
        // Ноль нетто у аннулированной строки — «цены не было», а не «стоило ноль».
        b.net > 0 ? b.net / 100 : null,
        // Ни у одной строки продукта цены на колонке не было — пустая ячейка, не ноль.
        b.grossRows > 0 ? b.gross / 100 : null,
        b.count,
      ];
    }),
  };
}
