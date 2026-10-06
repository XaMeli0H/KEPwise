// src/lib/inventory/seal.ts — печать протокола пересчёта (спек 5.1, 6.3 п. 5;
// по образцу печати годового инструктажа v2, src/lib/briefings/seal.ts).
//
// При закрытии сервер считает SHA-256 канонического содержания протокола и
// пишет его в хэш-журнал (`inventory_count_report_hashes`, `sealed`); протокол
// PDF пересчитывает его по текущим данным и сверяет с записанным («verändert»).
//
// Каноническое содержание — то, что доказывает протокол: заголовок пересчёта,
// все строки снимка с итогом, ВСЕ отметки (и заменённые — в протоколе они
// зачёркнуты), все подписи (живые, отменённые и «Unterschrift nicht möglich»)
// и SHA-256 каждого файла подписи. В него НЕ входят:
//   • статус и поля аннулирования пересчёта — законно меняются и печатаются
//     в документе плашкой;
//   • uuid учётных записей (`started_by`, `closed_by`, `annulled_by`,
//     `withdrawn_by`, `counted_by`, `signer_user_id`, `captured_by`,
//     `voided_by`) — они на `on delete set null`, и удаление аккаунта
//     уволенного считающего иначе навсегда рисовало бы «verändert» при
//     нетронутом протоколе (стыки инструктажа 28.09). Имена хранятся снимком
//     и входят;
//   • `item_id` строки — тоже `set null` (вещь, добавленную по ошибке, база
//     удаляет); номер и название вещи хранятся снимком;
//   • служебные `updated_at` и т. п.
//
// Чистая функция: порядок ключей и строк фиксирован, моменты времени приводятся
// к ISO в UTC, количества — к числу. Один протокол всегда даёт одну строку.

export interface SealCount {
  id: string;
  organization_id: string;
  count_no: number;
  title: string;
  method: string;
  reference_date: string;
  place_ids: string[] | null;
  blind_stock: boolean;
  instruction: string;
  snapshot_on: string;
  started_at: string;
  started_by_name: string;
  leader_name: string | null;
  closed_at: string | null;
  // Не входят в печать — допускаются, чтобы передавать строку базы как есть.
  status?: string;
  started_by?: string | null;
  closed_by?: string | null;
  annulled_at?: string | null;
  annulled_by?: string | null;
  annul_reason?: string | null;
}

export interface SealLine {
  id: string;
  line_no: number;
  source: string;
  item_kind: string;
  inventory_number: string;
  item_name: string;
  serial_number: string | null;
  unit: string;
  place_id: string | null;
  place_name: string | null;
  place_detail: string | null;
  expected_qty: number | null;
  expected_status: string | null;
  difference_reason: string | null;
  resolution_note: string | null;
  apply_move: boolean;
  withdrawn_at: string | null;
  withdrawn_reason: string | null;
  same_as_line_id: string | null;
  counted_qty: number | null;
  difference: number | null;
  result: string | null;
  item_id?: string | null;
  withdrawn_by?: string | null;
}

export interface SealEntry {
  id: string;
  line_id: string;
  counted_qty: number;
  found_place_id: string | null;
  found_place_name: string | null;
  condition: string | null;
  note: string | null;
  is_recount: boolean;
  correction_reason: string | null;
  counter_name: string;
  device_recorded_at: string | null;
  created_at: string;
  counted_by?: string | null;
}

export interface SealSignature {
  id: string;
  role: string;
  signer_name: string;
  signature_path: string | null;
  signed_at: string | null;
  status: string;
  unable_reason: string | null;
  voided_at: string | null;
  void_reason: string | null;
  created_at: string;
  signer_user_id?: string | null;
  captured_by?: string | null;
  voided_by?: string | null;
}

/** Момент времени → ISO UTC с миллисекундами; null остаётся null. */
function moment(value: string | null | undefined): string | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? value : new Date(t).toISOString();
}

/** numeric из PostgREST приходит числом, но может и строкой ("10.00") — к числу. */
function num(value: number | string | null | undefined): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function byId<T extends { id: string }>(rows: T[]): T[] {
  return [...rows].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
}

/**
 * Каноническая строка протокола. `fileHashes` — SHA-256 содержимого каждого
 * файла подписи по его пути (нет файла — `missing`: пропажа тоже меняет печать).
 */
export function sealPayload(
  count: SealCount,
  lines: SealLine[],
  entries: SealEntry[],
  signatures: SealSignature[],
  fileHashes: Record<string, string>,
): string {
  const c = count;
  const file = (path: string | null | undefined) => (path ? (fileHashes[path] ?? "missing") : null);
  const head = [
    c.id,
    c.organization_id,
    c.count_no,
    c.title,
    c.method,
    c.reference_date,
    c.place_ids ? [...c.place_ids].sort() : null,
    c.blind_stock,
    c.instruction,
    c.snapshot_on,
    moment(c.started_at),
    c.started_by_name,
    c.leader_name,
    moment(c.closed_at),
  ];
  const lineRows = byId(lines).map((l) => [
    l.id,
    l.line_no,
    l.source,
    l.item_kind,
    l.inventory_number,
    l.item_name,
    l.serial_number,
    l.unit,
    l.place_id,
    l.place_name,
    l.place_detail,
    num(l.expected_qty),
    l.expected_status,
    l.difference_reason,
    l.resolution_note,
    l.apply_move,
    moment(l.withdrawn_at),
    l.withdrawn_reason,
    l.same_as_line_id,
    num(l.counted_qty),
    num(l.difference),
    l.result,
  ]);
  const entryRows = byId(entries).map((e) => [
    e.id,
    e.line_id,
    num(e.counted_qty),
    e.found_place_id,
    e.found_place_name,
    e.condition,
    e.note,
    e.is_recount,
    e.correction_reason,
    e.counter_name,
    moment(e.device_recorded_at),
    moment(e.created_at),
  ]);
  const signatureRows = byId(signatures).map((s) => [
    s.id,
    s.role,
    s.signer_name,
    s.signature_path,
    file(s.signature_path),
    moment(s.signed_at),
    s.status,
    s.unable_reason,
    moment(s.voided_at),
    s.void_reason,
    moment(s.created_at),
  ]);
  return JSON.stringify({ v: 1, head, lines: lineRows, entries: entryRows, signatures: signatureRows });
}

/** Все пути файлов подписей, которые входят в печать (без повторов, по порядку). */
export function sealFilePaths(signatures: Pick<SealSignature, "signature_path">[]): string[] {
  const out = new Set<string>();
  for (const s of signatures) if (s.signature_path) out.add(s.signature_path);
  return [...out].sort();
}
