// src/lib/reports/repairs-export.ts — строки выгрузки ремонтов фирмы (Excel / CSV / PDF).
//
// Чистая сборка: заголовки и строки из уже прочитанных ремонтов. Читает и отдаёт файл
// `src/app/api/maintenance/export/route.ts`.
//
// Правила (спек Веркштата 11.10):
//  * отменённый ремонт виден — со статусом и причиной, — но в суммах нулевой: работа не
//    сделана, запчасти вернулись на склад;
//  * «выполненная работа» (`recorded`) помечена видом — это обычный завершённый ремонт для
//    затрат, но машину с дороги она не снимала;
//  * «незакрытый» ремонт — новый или в работе (для PDF года);
//  * запчасть без известной цены в суммы не входит — их число стоит отдельной колонкой.
import { dateIn } from "@/lib/i18n/datetime";
import { REPAIR_STAGE_KEY } from "@/lib/workshop/labels";
import { t, type Locale } from "@/lib/i18n/messages";
import type { RepairListItem } from "@/lib/maintenance/query";
import { repairCauseKey } from "@/lib/workshop/repair-cause";

/** Новый или в работе. Отменённый и завершённый — закрыты. */
export function isOpenRepair(r: Pick<RepairListItem, "status">): boolean {
  return r.status === "new" || r.status === "in_progress";
}

export function repairExportHeaders(locale: Locale): string[] {
  return [
    t(locale, "repairVehicle"),
    t(locale, "allLocColumn"),
    t(locale, "repairDate"),
    t(locale, "exportRepairKind"),
    t(locale, "repairCause"),
    t(locale, "repairDefect"),
    t(locale, "repairStatus"),
    t(locale, "exportRepairStarted"),
    t(locale, "exportRepairFinished"),
    t(locale, "exportRepairCancelled"),
    t(locale, "repairCancelReason"),
    t(locale, "exportRepairOdoStart"),
    t(locale, "repairFinishedOdometer"),
    t(locale, "repairExternal"),
    t(locale, "repairServiceName"),
    t(locale, "repairWarranty"),
    t(locale, "repairWorkWarrantyUntil"),
    t(locale, "repairLabor"),
    t(locale, "repairParts"),
    t(locale, "repairTotalLabel"),
    t(locale, "exportRepairUnknownPrice"),
    t(locale, "repairInvoice"),
  ];
}

const day = (iso: string | null | undefined, tz: string | null) => (iso ? dateIn(iso, tz) : "");
const money = (n: number) => Number(n.toFixed(2));

export function repairExportRows(
  repairs: RepairListItem[],
  locale: Locale,
  timezone: string | null,
): (string | number)[][] {
  return repairs.map((r) => {
    const cancelled = r.status === "cancelled";
    return [
      r.plateNumber,
      r.locationLabel,
      r.occurred_on,
      r.kind === "recorded" ? t(locale, "repairKindRecorded") : t(locale, "exportRepairKindRepair"),
      // С 264 причина есть и у записанной работы (галочка «Работа уже сделана»).
      t(locale, repairCauseKey(r.cause)),
      r.description.replace(/[\r\n]+/g, " "),
      t(locale, REPAIR_STAGE_KEY[r.status]),
      day(r.started_at, timezone),
      day(r.finished_at, timezone),
      day(r.cancelled_at, timezone),
      cancelled ? r.cancel_reason.replace(/[\r\n]+/g, " ") : "",
      r.odometer ?? "",
      r.finished_odometer ?? "",
      r.is_external ? t(locale, "yes") : t(locale, "no"),
      r.service_name,
      r.under_warranty ? t(locale, "yes") : t(locale, "no"),
      r.work_warranty_until ?? "",
      // Отменённый ремонт в суммы не входит: работа не сделана, запчасти вернулись на склад.
      cancelled ? 0 : money(r.labor_cost),
      cancelled ? 0 : money(r.partsCost),
      cancelled ? 0 : money(r.total),
      // Запчасти без известной цены в суммы не вошли: больше нуля — итог строки занижен (как в досье).
      cancelled ? 0 : (r.unknownPriceParts ?? 0),
      r.invoice_number,
    ];
  });
}
