// src/lib/fuel/vehicle-caption.ts — подпись машины на экранах топлива.
//
// Госномер и водитель периода, без номера по программе (решение владельца 07.10, с 23.10 —
// везде: номер по программе человеку ничего не говорит, а кто ездил — говорит). Водителя нет — один госномер, без
// висящего разделителя.
export function vehicleCaption(plate: string, driver: string | null | undefined): string {
  const name = driver?.trim();
  return name ? `${plate} · ${name}` : plate;
}
