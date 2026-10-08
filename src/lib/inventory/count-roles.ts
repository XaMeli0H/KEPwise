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
): CountRoleView<L> {
  const leader = access.role === "leader";
  const shown =
    leader || access.fullView ? lines : lines.filter((l) => l.place_id !== null && visiblePlaceIds.has(l.place_id));
  return {
    lines: shown,
    canCount: access.role !== "viewer",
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
