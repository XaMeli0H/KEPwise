// src/lib/import/wizard-payload.ts — какие строки раздела мастер отправляет на запись.
//
// Исключённые галочкой строки не уходят — кроме слитых повторов штрафов (`merged_away`):
// они в предпросмотре серые и не переключаются, но сервер пересобирает план целиком и
// дописывает даты прежних строк в заметку получателя («Frühere Zustellungen: …»). Не
// пришла строка — заметка не соберётся, и даты тихо пропадут.

type MaybePlanned = { plan?: { code?: string } };

export function payloadRowsFor<T>(section: string, rows: T[], excluded: ReadonlySet<string>): T[] {
  return rows.filter((row, i) => {
    if (!excluded.has(`${section}:${i}`)) return true;
    return section === "fines" && (row as MaybePlanned).plan?.code === "merged_away";
  });
}
