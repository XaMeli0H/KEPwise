// /fleet/usage — ведомость по дням во всю ширину, без колонки (решение
// прогулки 03.10 № 12). Слот здесь отдаёт null сразу: без этой страницы Next
// рендерил бы `@list/default.tsx`, и парк читался бы ради колонки, которую
// SplitView на широкой странице всё равно не ставит.
export default function FleetListSlotUsage() {
  return null;
}
