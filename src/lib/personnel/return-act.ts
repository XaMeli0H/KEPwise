// Адрес акта «Возврат машины» с возвратом в карточку сотрудника — одна строка на
// форму увольнения (клиент) и полосу назначенного увольнения (сервер). Машина
// уходит от водителя только актом (решение владельца 17.10), и увольнение ведёт
// именно сюда.
export function returnActHref(employeeId: string): string {
  return `/fleet/handover?mode=return&employee=${employeeId}&back=${encodeURIComponent(`/employees/${employeeId}`)}`;
}
