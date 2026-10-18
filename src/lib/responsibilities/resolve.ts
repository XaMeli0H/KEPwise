// src/lib/responsibilities/resolve.ts
// Чистая логика маршрутизации: кто отвечает за категорию работ. Без I/O.
import type { OrgResponsibility, ResponsibilityCategory } from "@/types/database";
import type { RoutingMember } from "@/lib/reminders/query";

/**
 * Кому уходит дело раздела (271: до двух равных ответственных). Ответственные —
 * по порядку слотов, каждый проверяется отдельно: отключённый (`is_active=false`)
 * или без права (`canRoute`) выпадает, другой получает. Не осталось никого — уходит
 * владельцам (`ownerMemberIds`, как раньше). Без повторов: ответственный, он же
 * владелец, — один адресат. Пустой результат — адресата нет вовсе.
 */
export function resolveResponsibles(
  category: ResponsibilityCategory,
  rows: Pick<OrgResponsibility, "category" | "member_id" | "slot">[],
  members: RoutingMember[],
  canRoute: (m: RoutingMember) => boolean,
  ownerMemberIds: string[],
): string[] {
  const byId = new Map(members.map((m) => [m.id, m]));
  const out: string[] = [];
  for (const r of rows.filter((x) => x.category === category).sort((a, b) => a.slot - b.slot)) {
    const m = byId.get(r.member_id);
    if (!m || !m.is_active || !canRoute(m)) continue;
    if (!out.includes(m.id)) out.push(m.id);
  }
  if (out.length > 0) return out;
  return [...new Set(ownerMemberIds)];
}

export type ResponsibilitySlots = { slot1: string | null; slot2: string | null };

/** Раздел → кто стоит в первом и втором слоте (для экрана настроек). */
export function responsibilityMap(
  rows: Pick<OrgResponsibility, "category" | "member_id" | "slot">[],
): Record<string, ResponsibilitySlots> {
  const out: Record<string, ResponsibilitySlots> = {};
  for (const r of rows) {
    const cur = out[r.category] ?? { slot1: null, slot2: null };
    if (r.slot === 2) cur.slot2 = r.member_id;
    else cur.slot1 = r.member_id;
    out[r.category] = cur;
  }
  return out;
}
