/**
 * Куда вести после подписанного акта, если у машины активен Digitaler Fahrzeugschein:
 * к его блоку на карточке (копию нужно сохранить сразу). `returnTo` в этом случае
 * не учитывается — копия важнее возврата в карточку сотрудника.
 * null — DFZ не активен, остаётся прежнее поведение мастера.
 */
export function dfzLeavePath(
  vehicleId: string,
  result: { dfzActive?: boolean; statusHeld?: boolean; repairsClosed?: number },
): string | null {
  if (!result.dfzActive) return null;
  return `/fleet/${vehicleId}?dfz=1${result.statusHeld ? "&held=1" : ""}${closedParam(result, "&")}`;
}

/**
 * Акт выдачи закрыл открытый ремонт (292) или статус удержан ремонтом — карточка машины
 * с отметкой вместо мастера: человек должен увидеть, что ремонт закрылся сам.
 * null — отмечать нечего, мастер ведёт как обычно.
 */
export function noticeLeavePath(
  vehicleId: string,
  result: { statusHeld?: boolean; repairsClosed?: number },
): string | null {
  if (result.statusHeld) return `/fleet/${vehicleId}?held=1${closedParam(result, "&")}`;
  const closed = closedParam(result, "?");
  return closed ? `/fleet/${vehicleId}${closed}` : null;
}

function closedParam(result: { repairsClosed?: number }, sep: "?" | "&"): string {
  const n = result.repairsClosed ?? 0;
  return n > 0 ? `${sep}repairClosed=${n}` : "";
}
