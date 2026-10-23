// Подпись машины и карты в досье сотрудника — одинаковая во всех разделах.
// Машина, которой в компании уже нет (удалена до появления досье), даёт прочерк, а не
// пустую клетку: пустая читается как «машины не было», а не «её больше не найти».
import type { EmployeeDossierData } from "./data";

export function vehicleLabel(data: EmployeeDossierData, vehicleId: string | null): string {
  if (!vehicleId) return "—";
  const v = data.vehicles.find((x) => x.id === vehicleId);
  if (!v) return "—";
  // Только госномер (23.10): внутренний номер парка — учётная цифра программы, в досье
  // и актах ей не место.
  return v.plate_number || "—";
}

export function cardLabel(data: EmployeeDossierData, cardId: string | null): string {
  if (!cardId) return "—";
  const c = data.cards.find((x) => x.id === cardId);
  if (!c) return "—";
  // Карта называется номером: метку убрали отовсюду 21.09 — она дублировала
  // держателя и расходилась с ним после передачи карты.
  return c.card_number || "—";
}
