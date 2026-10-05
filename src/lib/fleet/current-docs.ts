// Действующие сроки документов машины — одно правило для плитки карточки
// (`key-tiles.ts`), шкалы «Сроки на 90 дней» (`dashboard/deadlines.ts`) и ленты
// напоминаний (`reminders/query.ts`). Продление документа — НОВАЯ строка
// `vehicle_documents` (блок документов карточки), старая остаётся как история.
// Без этого правила продлённый HU горел бы «просрочено» в ленте и на шкале,
// пока карточка уже показывает новый срок (QA 05.10).
//
// Правило:
//   1. документы без срока не участвуют (и не вытесняют датированные);
//   2. у одной машины и одного типа действует только ПОСЛЕДНИЙ срок;
//   3. исключение — `other`: разные бумаги под одним типом, каждая сама по себе.
// Порядок входа сохраняется. Чистая функция: ни базы, ни часов.

type DocLike = { doc_type: string; expires_on: string | null; vehicle_id?: string | null };

export function currentVehicleDocs<T extends DocLike>(docs: readonly T[]): (T & { expires_on: string })[] {
  const keyOf = (d: T) => `${d.vehicle_id ?? ""}|${d.doc_type}`;
  const latest = new Map<string, T>();
  for (const d of docs) {
    if (!d.expires_on || d.doc_type === "other") continue;
    const cur = latest.get(keyOf(d));
    if (!cur || d.expires_on > (cur.expires_on as string)) latest.set(keyOf(d), d);
  }
  return docs.filter(
    (d): d is T & { expires_on: string } =>
      Boolean(d.expires_on) && (d.doc_type === "other" || latest.get(keyOf(d)) === d),
  );
}
