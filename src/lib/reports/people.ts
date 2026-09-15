// Имена в досье (решение владельца 11, спек § 6.3). Без галочки «Имена водителей и
// подписи» — «Водитель N», нумерация по первому появлению и стабильна в документе.
// Удалённый по ст. 17 DSGVO — обезличен всегда; признак — archive_reason, а не текст
// «Gelöschte Person» (немецкий литерал попал бы в русский документ).
export const DSGVO_DELETED_REASON = "DSGVO Art. 17";

export type PersonRow = { id: string; full_name: string; archive_reason: string | null };
export type PeopleOptions = { showNames: boolean; driverWord: string; deletedWord: string; unknownWord: string };

export function createPeople(rows: PersonRow[], opts: PeopleOptions) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const pseudo = new Map<string, string>();
  const isDeleted = (id: string | null | undefined) =>
    Boolean(id && byId.get(id)?.archive_reason === DSGVO_DELETED_REASON);
  return {
    isDeleted,
    name(id: string | null | undefined): string {
      if (!id || !byId.has(id)) return opts.unknownWord;
      if (isDeleted(id)) return opts.deletedWord;
      if (opts.showNames) return byId.get(id)!.full_name;
      if (!pseudo.has(id)) pseudo.set(id, `${opts.driverWord} ${pseudo.size + 1}`);
      return pseudo.get(id)!;
    },
  };
}
