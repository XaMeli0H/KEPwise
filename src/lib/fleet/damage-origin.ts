// Снимок повреждений, перенесённый передачей машины из связанной фирмы (237).
//
// У получателя открытые отметки приезжают строкой `vehicle_damage_inspections` с
// `origin = 'transfer'`: status 'submitted', подписей нет и не будет — акты с подписями
// остались у прежней фирмы. Без этой пометки снимок выглядел бы «лёгким» осмотром
// мастера замены (одна подпись водителя, ждёт дозаполнения): жёлтая строка в
// напоминаниях и кнопка «Дозаполнить» у каждой переданной машины. Чистая логика, без I/O.

/** Ждёт ли осмотр дозаполнения: нет подписи проверяющего — и это не снимок передачи. */
export function damageNeedsCompletion(i: { origin?: string | null; signatures: { role: string }[] }): boolean {
  if (i.origin === "transfer") return false;
  return !i.signatures.some((s) => s.role === "inspector");
}

/** Снимок и строка журнала пишутся одним вызовом функции передачи — секунды хватает с запасом. */
export const CARRIED_MATCH_MS = 60_000;

/**
 * Из какой фирмы снимок: строка журнала передач ЭТОЙ машины (получатель — она).
 * Строка одна — она и есть ответ. Строк несколько (машина возвращалась) — ближайшая
 * по времени к снимку. Снимок и строка журнала пишет один вызов функции
 * передачи, но разными часами (`now()` у снимка, время строки — позже на миллисекунды),
 * поэтому не «не позже снимка», а ближайшая в пределах минуты. Сравниваем как момент
 * (`Date.parse`), а не строкой: PostgREST отдаёт то `Z`, то `+00:00`. null — журнал не
 * виден (нет права на «Автопарк») или подходящей строки нет: подпись без названия.
 */
export function carriedFromName(
  submittedAt: string | null,
  journal: readonly { transferred_at: string; source_name: string }[],
): string | null {
  // Одна передача в эту машину — снимок только от неё, сравнивать время незачем.
  if (journal.length === 1) return journal[0].source_name || null;
  if (!submittedAt) return null;
  const at = Date.parse(submittedAt);
  if (Number.isNaN(at)) return null;
  let best: { gap: number; name: string } | null = null;
  for (const r of journal) {
    const t = Date.parse(r.transferred_at);
    if (Number.isNaN(t)) continue;
    const gap = Math.abs(t - at);
    if (gap > CARRIED_MATCH_MS) continue;
    if (!best || gap < best.gap) best = { gap, name: r.source_name };
  }
  return best?.name || null;
}
