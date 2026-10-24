// Разбор старых общих актов замены на отдельные — чистая логика без I/O.
//
// До 23.10 «Замена машины» сохраняла ОДИН HTML-акт на все ноги замены: один и тот же
// файл лежал под id каждой ноги, и в журнале хэшей у всех ног стоял один sha256. Сами
// ноги при этом всегда были отдельными строками `vehicle_handovers` со своими подписями,
// фото и пробегом — общим был только файл. Поэтому старый акт можно разложить на
// отдельные немецкие акты по данным ног, не трогая подписанный оригинал (решение
// владельца 23.10: «знакомая фирма, делаем»).
//
// I/O (чтение базы, скачивание подписей, заливка файлов) — в
// `scripts/split-combined-handover-acts.ts`; здесь — что считается общим актом, какая
// нога какой акт получает и какие повреждения были открыты на момент подписания.

export interface HashRow {
  handover_id: string;
  organization_id: string;
  report_html_sha256: string;
  created_at: string;
}

export interface CombinedGroup {
  orgId: string;
  sha256: string;
  /** Ноги, которым ещё нужен свой акт (в журнале одна строка — оригинал). */
  handoverIds: string[];
  /** Ноги, уже получившие свой акт (в журнале вторая строка). */
  doneIds: string[];
  /** Момент записи снимка — им отсекаем повреждения и ремонты «на момент акта». */
  snapshotAt: string;
}

/**
 * Группы ног, делящих один файл: один sha256 у ПЕРВОЙ строки журнала двух и более актов
 * одной организации. Вторая строка у акта — его уже перевыпустили (новый файл со своим
 * хэшем): такая нога в `doneIds`, и повторный запуск её не трогает, а остальные ноги той
 * же группы доделывает — скрипт мог остановиться посреди группы.
 */
export function combinedGroups(rows: HashRow[]): { groups: CombinedGroup[]; skipped: string[] } {
  const rowsByHandover = new Map<string, HashRow[]>();
  for (const r of rows) {
    const list = rowsByHandover.get(r.handover_id) ?? [];
    list.push(r);
    rowsByHandover.set(r.handover_id, list);
  }
  const byKey = new Map<string, CombinedGroup>();
  const skipped = new Set<string>();
  for (const [handoverId, list] of rowsByHandover) {
    const first = [...list].sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
    const done = list.length > 1;
    if (done) skipped.add(handoverId);
    const key = `${first.organization_id}:${first.report_html_sha256}`;
    const g = byKey.get(key) ?? {
      orgId: first.organization_id,
      sha256: first.report_html_sha256,
      handoverIds: [],
      doneIds: [],
      snapshotAt: first.created_at,
    };
    (done ? g.doneIds : g.handoverIds).push(handoverId);
    if (first.created_at > g.snapshotAt) g.snapshotAt = first.created_at;
    byKey.set(key, g);
  }
  const groups = [...byKey.values()].filter((g) => g.handoverIds.length + g.doneIds.length > 1 && g.handoverIds.length > 0);
  return { groups, skipped: [...skipped].sort() };
}

export interface LegRow {
  id: string;
  vehicleId: string;
  plate: string;
  fromEmployeeId: string | null;
  toEmployeeId: string | null;
  /** Роли подписей, которые реально стоят под актом (`vehicle_handover_signatures.role`). */
  signatureRoles: string[];
}

export interface LegPlan {
  id: string;
  kind: "issue" | "return";
  /** Водитель, который сдаёт или получает (сотрудник акта). */
  driverEmployeeId: string | null;
  /** Сдача без водителя: под актом нет его подписи (прежний водитель занятой машины). */
  driverAbsent: boolean;
  /** Строка «Teil eines Fahrzeugwechsels» — только у двух ног самого водителя. */
  replacement: { fromPlate: string; toPlate: string } | null;
}

/**
 * Какая нога — какой акт. Выдача — у ноги с получателем; возврат — у ноги без него.
 * Замена одного водителя связывает его возврат и его выдачу строкой «откуда → куда»;
 * сдача донором (водитель другой, подписи водителя нет) стоит особняком.
 */
export function planLegs(legs: LegRow[]): LegPlan[] {
  const issue = legs.find((l) => l.toEmployeeId);
  const driverId = issue?.toEmployeeId ?? null;
  const ownReturn = driverId ? legs.find((l) => !l.toEmployeeId && l.fromEmployeeId === driverId) : undefined;
  const replacement = issue && ownReturn ? { fromPlate: ownReturn.plate, toPlate: issue.plate } : null;
  return legs.map((l) => {
    const kind: LegPlan["kind"] = l.toEmployeeId ? "issue" : "return";
    const driverEmployeeId = kind === "issue" ? l.toEmployeeId : l.fromEmployeeId;
    const driverSigned = l.signatureRoles.some((r) => r === "driver_from" || r === "driver_to");
    const own = l.id === issue?.id || l.id === ownReturn?.id;
    return {
      id: l.id,
      kind,
      driverEmployeeId,
      driverAbsent: kind === "return" && !driverSigned,
      replacement: own ? replacement : null,
    };
  });
}

export interface MarkAtRow<T> {
  id: string;
  mark: T;
  createdAt: string;
  inspectionSubmitted: boolean;
}

/**
 * Повреждения, открытые на момент `cutoff`: метка уже была (и её осмотр подписан), а
 * ремонт, закрывший её, если и был, — позже. Это реконструкция по датам, не копия
 * старого снимка: в акте так и написано («составлен заново»).
 */
export function marksOpenAt<T>(marks: MarkAtRow<T>[], closures: { markId: string; closedAt: string }[], cutoff: string): T[] {
  const closedBefore = new Set(closures.filter((c) => c.closedAt <= cutoff).map((c) => c.markId));
  return marks
    .filter((m) => m.inspectionSubmitted && m.createdAt <= cutoff && !closedBefore.has(m.id))
    .map((m) => m.mark);
}
