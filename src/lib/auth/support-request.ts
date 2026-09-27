// Где искать запрос платформы на доступ (L13, прогон 27.09).
//
// Согласие на доступ провайдера — свойство КОМПАНИИ (127/128): его включает
// админ фирмы, и флаг лежит на головной организации. Запрос с 27.09 тоже
// кладётся на компанию, а старые запросы могли лечь на локацию. Админ фирмы
// видит и решает его из любой своей локации — поэтому ищем по компании и всем
// своим локациям сразу. Без I/O.
export function supportRequestOrgIds(session: {
  organization: { id: string } | null;
  company: { id: string } | null;
  depots: readonly { id: string }[];
}): string[] {
  const ids = [session.company?.id, session.organization?.id, ...session.depots.map((d) => d.id)];
  return [...new Set(ids.filter((id): id is string => Boolean(id)))];
}
