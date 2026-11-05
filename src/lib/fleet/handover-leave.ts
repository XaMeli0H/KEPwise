/**
 * Куда вести после подписанного акта, если у машины активен Digitaler Fahrzeugschein:
 * к его блоку на карточке (копию нужно сохранить сразу). `returnTo` в этом случае
 * не учитывается — копия важнее возврата в карточку сотрудника.
 * null — DFZ не активен, остаётся прежнее поведение мастера.
 */
export function dfzLeavePath(
  vehicleId: string,
  result: { dfzActive?: boolean; statusHeld?: boolean },
): string | null {
  if (!result.dfzActive) return null;
  return `/fleet/${vehicleId}?dfz=1${result.statusHeld ? "&held=1" : ""}`;
}
