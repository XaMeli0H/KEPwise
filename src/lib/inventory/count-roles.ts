// Роли в пересчёте фирмы (спек 2026-10-08 § 3.3, решение 6). Чистая логика: что человек
// видит и какие кнопки ему показывать. Решает база (242: `inventory_count_leader`,
// `inventory_count_full_view`, `inventory_count_counter`) — здесь только экран, чтобы он
// не обещал того, в чём база откажет.
//
//   • Руководитель — видит и правит все места пересчёта: проверка, причины, подписи,
//     закрытие, аннулирование, печать.
//   • Считающий — право правки «Инвентаря», но не все места: отмечает строки своих мест,
//     добавляет найденное, исправляет свои отметки.
//   • Наблюдатель — без права правки (или подписка «только чтение»).
// Протокол PDF открывает тот, кто видит ВСЕ места пересчёта (`fullView`), — и наблюдатель.
import type { LineState } from "./count-logic";
import type { PlaceRow } from "./place-tree";

export type CountRole = "leader" | "counter" | "viewer";

export interface CountAccess {
  role: CountRole;
  /** Все места пересчёта видны человеку (`inventory_count_full_view`). */
  fullView: boolean;
}

export interface CountRoleView<L> {
  /** Строки, которые экран показывает. */
  lines: L[];
  /** Экран счёта, исправление своих отметок, «добавлено по ошибке», «та же вещь». */
  canCount: boolean;
  /** Проверка: статус, причины разницы, «остальное не найдено». */
  canLead: boolean;
  canSign: boolean;
  canClose: boolean;
  canAnnul: boolean;
  /** «Поставить печать» закрытому без печати. */
  canSeal: boolean;
  canOpenProtocol: boolean;
  /** Подписи видит только тот, кто видит все места (RLS 242). */
  showSignatures: boolean;
}

/**
 * Что показать человеку в пересчёте. Строки: при полном виде — все; иначе только строки
 * видимых ему мест (строка без места — только при полном виде, как в политике 242).
 */
export function countRoleView<L extends { place_id: string | null }>(
  access: CountAccess,
  lines: L[],
  visiblePlaceIds: ReadonlySet<string>,
  /** Рамка пересчёта; null — старый пересчёт на всю локацию. */
  scopePlaceIds: string[] | null,
): CountRoleView<L> {
  const leader = access.role === "leader";
  const shown =
    leader || access.fullView ? lines : lines.filter((l) => l.place_id !== null && visiblePlaceIds.has(l.place_id));
  // Считать есть где, только если человек видит хоть одно место рамки: иначе «Считать»
  // вело бы на пустой экран.
  const hasOwnPlace = scopePlaceIds === null ? visiblePlaceIds.size > 0 : scopePlaceIds.some((id) => visiblePlaceIds.has(id));
  return {
    lines: shown,
    canCount: access.role !== "viewer" && (leader || hasOwnPlace),
    canLead: leader,
    canSign: leader,
    canClose: leader,
    canAnnul: leader,
    canSeal: leader,
    canOpenProtocol: access.fullView,
    showSignatures: access.fullView,
  };
}

/**
 * Слепой счёт: скрыто ли «должно быть» вещей по количеству. Экран счёта — всегда при
 * `blind_stock`; остальные экраны открытого пересчёта — всем, кроме руководителя (спек
 * 2026-10-06: «слепой счёт касается и самих считающих»; проверка — экран руководителя).
 * Закрытый и аннулированный — видно всем.
 */
export function expectedHiddenFor(
  count: { blind_stock: boolean; status: string },
  role: CountRole,
  forCounter: boolean,
): boolean {
  const open = count.status === "counting" || count.status === "review";
  return count.blind_stock && (forCounter || (open && role !== "leader"));
}

/**
 * Итог строки на экране проверки при скрытом «должно быть»: у вещи по количеству из
 * снимка недостача/излишек/«сходится» выводятся из «должно быть» — их не показываем
 * (null: без метки итога), иначе метка выдала бы остаток. «Не посчитано», «спор» и
 * снятые строки от «должно быть» не зависят.
 */
export function reviewStateFor(
  line: { item_kind: string; source: string },
  state: LineState,
  expectedHidden: boolean,
): LineState | null {
  if (!expectedHidden || line.item_kind !== "stock" || line.source !== "snapshot") return state;
  return state === "open" || state === "conflict" || state === "withdrawn" ? state : null;
}

/**
 * Места пересчёта для баннера и обзора. Комнаты, чья локация целиком в пересчёте, не
 * перечисляются отдельно — их покрывает подпись локации. Места, которых человек не видит,
 * не называются, только считаются («и ещё N»). `null` (старый пересчёт на всю локацию) —
 * перечислять нечего.
 */
export function countScopeSummary(
  placeIds: string[] | null,
  rows: Pick<PlaceRow, "id" | "kind" | "parent_place_id">[],
  labels: ReadonlyMap<string, string>,
): { labels: string[]; hidden: number } {
  if (!placeIds) return { labels: [], hidden: 0 };
  const inScope = new Set(placeIds);
  const byId = new Map(rows.map((r) => [r.id, r] as const));
  const out: string[] = [];
  let hidden = 0;
  for (const id of new Set(placeIds)) {
    const label = labels.get(id);
    if (label === undefined) {
      hidden += 1;
      continue;
    }
    const row = byId.get(id);
    if (row?.kind === "room" && row.parent_place_id && inScope.has(row.parent_place_id) && labels.has(row.parent_place_id)) {
      continue;
    }
    out.push(label);
  }
  return { labels: out, hidden };
}
