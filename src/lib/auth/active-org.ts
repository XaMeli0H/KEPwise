// src/lib/auth/active-org.ts — какая организация активна и что такое «компания».
//
// Депо (127) — организация с родителем. У человека может быть несколько
// членств: депо одной компании, а иногда и две компании. Активную выбирает
// cookie `kepwise-active-org`, но только среди СВОИХ членств: cookie от депо, из
// которого человека убрали, молча заменяется первым членством — «застрять»
// в чужом депо нельзя. Порядок членств детерминирован (created_at), поэтому
// «первое» не меняется от запроса к запросу; при равных датах — по id.
//
// Без I/O: те же правила нужны сессии и тестам.

export interface MembershipLite {
  organization_id: string;
  created_at: string;
}

export interface OrgLite {
  id: string;
  name: string;
  parent_id: string | null;
  /** Имя основной локации (133); у дочерних не используется. */
  location_name?: string | null;
  /** Земля локации (148); null у депо — земля компании. */
  federal_state?: string | null;
}

export interface DepotInfo {
  id: string;
  /** Имя локации. У основной — location_name (133), пусто → «Основная» (см. depotLabel). */
  name: string;
  /** Головная организация = компания = первое депо. */
  isHead: boolean;
  /** Своя земля локации (148); null — наследует землю компании. */
  federal_state: string | null;
}

/** Подпись локации для интерфейса: основная без своего имени — «Основная». */
export function depotLabel(d: Pick<DepotInfo, "name" | "isHead">, headLabel: string): string {
  return d.isHead && !d.name ? headLabel : d.name;
}

/** Организация из cookie, если человек её член; иначе первое членство. */
export function resolveActiveOrg(
  memberships: MembershipLite[],
  cookieOrg: string | null | undefined,
): string | null {
  // Тайбрейкер по id: строки одного insert получают одинаковый created_at, и
  // без него «первое» зависело от плана запроса.
  const sorted = [...memberships].sort(
    (a, b) => a.created_at.localeCompare(b.created_at) || a.organization_id.localeCompare(b.organization_id),
  );
  if (cookieOrg && sorted.some((m) => m.organization_id === cookieOrg)) return cookieOrg;
  return sorted[0]?.organization_id ?? null;
}

/** Компания активной организации: родитель или она сама. */
export function companyIdOf(org: { id: string; parent_id: string | null }): string {
  return org.parent_id ?? org.id;
}

/**
 * Депо человека внутри компании: его членства, отфильтрованные по компании,
 * головная первой, остальные по имени. Депо без членства сюда не попадают —
 * так о них не узнать ни из переключателя, ни из ссылок.
 */
export function depotsFor(orgs: OrgLite[], memberships: MembershipLite[], companyId: string): DepotInfo[] {
  const mine = new Set(memberships.map((m) => m.organization_id));
  return orgs
    .filter((o) => mine.has(o.id) && companyIdOf(o) === companyId)
    .map((o) => ({
      id: o.id,
      name: o.parent_id === null ? (o.location_name ?? "") : o.name,
      isHead: o.parent_id === null,
      federal_state: o.federal_state ?? null,
    }))
    .sort((a, b) => (a.isHead === b.isHead ? a.name.localeCompare(b.name) : a.isHead ? -1 : 1));
}
