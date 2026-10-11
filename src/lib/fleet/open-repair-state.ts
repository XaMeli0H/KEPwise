// Что карточка машины делает с ответом «открытые ремонты» (спек 2026-10-11 § 3.3, 3.7).
// Три состояния: список с ремонтами, пустой список, «не удалось загрузить» (null). Сбой чтения
// не равен «ремонтов нет»: пустое состояние молча открыло бы смену статуса, которую держит ремонт,
// и убрало бы предупреждение «уже есть открытый ремонт».

export type OpenRepairState = {
  /** Статус считаем удержанным ремонтом: есть ремонты — или не знаем (безопасная сторона). */
  statusHeld: boolean;
  /** Для формы нового ремонта: true/false, а при сбое undefined — форма предупредит по статусу машины сама. */
  hasOpenRepair: boolean | undefined;
  /** Вместо блока показать строку «Не удалось загрузить ремонты». */
  showBlockError: boolean;
};

export function openRepairState(openRepairs: readonly unknown[] | null): OpenRepairState {
  if (openRepairs === null) return { statusHeld: true, hasOpenRepair: undefined, showBlockError: true };
  const any = openRepairs.length > 0;
  return { statusHeld: any, hasOpenRepair: any, showBlockError: false };
}
