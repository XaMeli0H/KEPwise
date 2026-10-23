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
  handoverIds: string[];
  /** Момент записи снимка — им отсекаем повреждения и ремонты «на момент акта». */
  snapshotAt: string;
}

/**
 * Группы ног, делящих один файл: один sha256 у двух и более актов одной организации.
 * Акт, у которого в журнале больше одной строки, уже перевыпускали (или это не
 * старый общий акт) — такую группу не трогаем, её пропускает вызывающий по `skipped`.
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
  for (const r of rows) {
    if ((rowsByHandover.get(r.handover_id)?.length ?? 0) > 1) {
      skipped.add(r.handover_id);
      continue;
    }
    const key = `${r.organization_id}:${r.report_html_sha256}`;
    const g = byKey.get(key) ?? { orgId: r.organization_id, sha256: r.report_html_sha256, handoverIds: [], snapshotAt: r.created_at };
    g.handoverIds.push(r.handover_id);
    if (r.created_at > g.snapshotAt) g.snapshotAt = r.created_at;
    byKey.set(key, g);
  }
  const groups = [...byKey.values()].filter((g) => g.handoverIds.length > 1);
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
