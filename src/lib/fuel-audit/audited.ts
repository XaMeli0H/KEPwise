// src/lib/fuel-audit/audited.ts — какой продукт аудит проверяет. ОДНО место на весь модуль.
//
// Решение владельца 12.11.2026 (спек 2026-11-12-audit-ignore-adblue): AdBlue вне аудита.
// Мочевину фирма заливает парой общих карт на все машины, литры ложатся на машину держателя
// карты, и правила видели «расход AdBlue 46 л/100 км», «мелкий долив» и «две подряд» там, где
// ничего не случилось. Поэтому по AdBlue аудит ничего не проверяет и ни о чём не спрашивает:
// ни одно правило не выдаёт замечание из-за заправки AdBlue, «расход AdBlue» не считается,
// привязать заправку AdBlue к машине не просят, и месяц она закрыть не мешает.
//
// Деньги — как раньше: заправки AdBlue в списке, в «Потрачено», в сверке со счётом и в
// выгрузках (`totals.ts`, `line-net.ts`, `export-rows.ts` этим файлом не пользуются для сумм).
//
// Исключение ровно одно и по названию продукта: «другое» (нераспознанное название, в том
// числе мочевина под чужим именем) аудит проверяет, как прежде.
import type { FuelProduct, FuelTransactionResolution } from "@/types/database";

/** Проверяет ли аудит заправки этого продукта. Нет — только у AdBlue. */
export function isAuditedProduct(product: FuelProduct): boolean {
  return product !== "adblue";
}

/**
 * Просит ли заправка привязки к машине: не привязана (`no_card` / `no_holder` / `no_vehicle`)
 * и её продукт аудит проверяет. Одно правило для замечания «заправки без привязки» (A9),
 * шага «Привязка» месяца, чипа и фильтра «Без привязки» в списке заправок.
 */
export function needsBinding(row: { product: FuelProduct; resolution: FuelTransactionResolution }): boolean {
  return isAuditedProduct(row.product) && row.resolution !== "resolved" && row.resolution !== "override";
}
