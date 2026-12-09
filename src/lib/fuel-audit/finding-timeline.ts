// Хронология в «Подробнее» находки аудита топлива (задача №6 владельца, 08.12.2026).
//
// Зачем. Чтобы понять находку «машина не на ходу» или «пробег не вырос», человек открывал
// машину, её ремонты, акты, карточку водителя и сводил даты в голове: «3-го в сервис,
// 4-го заправка, 5-го выдана водителю». Здесь те же события одним списком по порядку.
//
// Только чтение и только то, что уже записано в базе: статусы машины, акты передачи,
// этапы ремонта, закрепления, выдача и сдача топливной карты, отсутствия водителя и
// заправки самой находки. Чистая функция: всё, что пришло, — сортирует и подписывает.
//
// Отсутствие водителя показываем одним словом «не на работе», без причины: больничный —
// данные о здоровье (ст. 9 DSGVO), а тому, кто смотрит топливо, хватает факта отсутствия.
import { addDays } from "./period";
import { localToUtcIso } from "./normalize";
import type { FuelProduct, VehicleStatus } from "@/types/database";

/** Дней до и после окна находки, которые показывает хронология. */
export const TIMELINE_PAD_DAYS = 7;
/** Больше строк человек не прочтёт; обрезаем самые ранние, заправки находки — никогда. */
export const TIMELINE_MAX = 80;

export type RepairStageTo = "new" | "in_progress" | "done" | "cancelled" | "deleted";

type Base = {
  /** Момент события (UTC). У событий «на день» — полночь этого дня в поясе организации. */
  at: string;
  /** Событие записано датой без времени (карта, отсутствие) — показываем только дату. */
  allDay: boolean;
  /** Номер машины, если в хронологии больше одной машины; иначе null. */
  plate: string | null;
  /** Событие раньше окна: «каким было положение на начало». */
  earlier: boolean;
  /** Из-за этого события находка и появилась — лента обводит его красным. */
  cause: boolean;
};

export type TimelineEvent = Base &
  (
    | { kind: "refuel"; liters: number; product: FuelProduct; station: string }
    | { kind: "status"; from: VehicleStatus | null; to: VehicleStatus }
    | { kind: "handover"; from: string | null; to: string | null }
    | { kind: "repair"; stage: RepairStageTo; byHandover: boolean; title: string }
    | { kind: "assigned"; name: string }
    | { kind: "released"; name: string }
    | { kind: "cardIssued"; name: string }
    | { kind: "cardReturned"; name: string }
    | { kind: "absent"; name: string; until: string | null }
    /** Показание пробега (журнал одометра): суть находок «одометр не сходится». */
    | { kind: "reading"; km: number }
    /**
     * Пробел в данных: на момент заправки машина по записям не на ходу (ремонт, вне
     * эксплуатации), а возврата на ход — ни статусом, ни актом выдачи — в истории нет.
     * Чаще всего это забытое закрытие ремонта, а не нарушение (замечание владельца 08.12).
     * `returnedAt` — когда машина вернулась на ход ПОЗЖЕ заправки (статусом или актом
     * выдачи); null — возврата в истории нет вовсе.
     */
    | { kind: "gap"; since: string; status: VehicleStatus; returnedAt: string | null }
  );

export type TimelineInput = {
  tz: string;
  /** Окно находки (локальные даты). */
  window: { from: string; to: string };
  plates: Map<string, string>;
  names: Map<string, string>;
  refuels: { occurred_at: string; vehicle_id: string | null; liters: number; product: FuelProduct; station: string }[];
  statuses: { vehicle_id: string; previous_status: VehicleStatus | null; new_status: VehicleStatus; created_at: string }[];
  handovers: { vehicle_id: string; submitted_at: string; from_employee_id: string | null; to_employee_id: string | null }[];
  /** `title` — что чинили (описание ремонта): без него два ремонта подряд не различить. */
  repairs: { vehicle_id: string; to_stage: RepairStageTo; reason: string; created_at: string; title?: string }[];
  assignments: { vehicle_id: string; employee_id: string; assigned_at: string; released_at: string | null; start_known: boolean }[];
  cardHandovers: { action: "issued" | "returned"; employee_id: string | null; occurred_on: string; created_at: string }[];
  /** Отпуска (утверждённые) и больничные вместе: причина не показывается. */
  absences: { employee_id: string; starts_on: string; ends_on: string | null }[];
  /** Показания пробега — только для находок о пробеге (`odometer`). */
  readings?: { vehicle_id: string; odometer: number; recorded_at: string }[];
  /** Что показывать: свой набор событий у каждого вида нарушения. По умолчанию — всё. */
  focus?: TimelineFocus;
  /** Моменты, из-за которых находка (концы отрезка пробега у `P`). */
  causeAt?: string[];
};

/**
 * Своя хронология у каждого вида нарушения (замечание владельца 08.12: «чтобы там были
 * те действия, которые связаны с конкретным нарушением, а не куча непонятной инфы»).
 *
 * - `drivers` — две заправки подряд, больше бака, мелкий долив, без привязки: вопрос
 *   «кто ездил и у кого была карта».
 * - `workday` — нерабочий день, праздник, вне окна: «был ли человек на работе».
 * - `offroad` — машина не на ходу: ремонт, статусы, акты.
 * - `odometer` — показания пробега не сходятся: сами показания, ремонт, акты.
 * - `month` — расход и пробег за месяц: что объясняет месяц (простой, ремонт, смена
 *   водителя); заправки и так перечислены выше, в ленте они были бы кучей.
 * - `price` — нет цены: к машине и людям отношения не имеет, только сама заправка.
 */
export type TimelineFocus = "drivers" | "workday" | "offroad" | "handover" | "odometer" | "month" | "price" | "all";

export function timelineFocus(rule: string, reason?: string | null): TimelineFocus {
  if (rule === "K" && reason === "readings") return "odometer";
  // A7 у акта передачи: смотреть на акты и карты, а не на ремонт (№628).
  if (rule === "A7" && reason === "handover") return "handover";
  switch (rule) {
    case "A1": case "A2": case "A3": case "A8": case "A9": return "drivers";
    case "A4": case "A5": case "A6": return "workday";
    case "A7": return "offroad";
    case "P": return "odometer";
    case "N": case "K": case "A11": return "month";
    case "A10": return "price";
    default: return "all";
  }
}

type Kind = TimelineEvent["kind"];
const WHO: Kind[] = ["refuel", "assigned", "released", "handover", "cardIssued", "cardReturned", "absent"];
const FOCUS_KINDS: Record<TimelineFocus, ReadonlySet<Kind> | null> = {
  drivers: new Set(WHO),
  workday: new Set(WHO),
  offroad: new Set<Kind>(["refuel", "status", "repair", "handover", "gap", "assigned", "released"]),
  handover: new Set<Kind>(["refuel", "handover", "assigned", "released", "cardIssued", "cardReturned"]),
  odometer: new Set<Kind>(["reading", "refuel", "status", "repair", "handover"]),
  month: new Set<Kind>(["status", "repair", "handover", "gap", "assigned", "released", "absent"]),
  price: new Set<Kind>(["refuel"]),
  all: null,
};

/** Границы хронологии: локальные даты и моменты `[fromAt, toAt)`. */
export function timelineRange(window: { from: string; to: string }, tz: string) {
  const from = addDays(window.from, -TIMELINE_PAD_DAYS);
  const to = addDays(window.to, TIMELINE_PAD_DAYS);
  return {
    from,
    to,
    fromAt: localToUtcIso(`${from}T00:00`, tz),
    toAt: localToUtcIso(`${addDays(to, 1)}T00:00`, tz),
  };
}

const KIND_ORDER: Record<TimelineEvent["kind"], number> = {
  absent: 0,
  cardReturned: 1,
  cardIssued: 2,
  released: 3,
  assigned: 4,
  status: 5,
  repair: 6,
  handover: 7,
  reading: 8,
  refuel: 9,
  gap: 10,
};

const OFF_ROAD = new Set<VehicleStatus>(["in_maintenance", "out_of_service"]);

/**
 * События по порядку. Статус и акт ДО начала хронологии берутся последним известным
 * (`earlier`): машина могла уйти в ремонт за месяц до заправки, и без этой строки список
 * начинался бы с середины истории.
 */
export function buildTimeline(input: TimelineInput): TimelineEvent[] {
  const range = timelineRange(input.window, input.tz);
  const a0 = Date.parse(range.fromAt);
  const b0 = Date.parse(range.toAt);
  const inRange = (at: string) => {
    const t = Date.parse(at);
    return t >= a0 && t < b0;
  };
  const vehicleIds = new Set<string>([
    ...input.statuses.map((s) => s.vehicle_id),
    ...input.handovers.map((h) => h.vehicle_id),
    ...input.repairs.map((r) => r.vehicle_id),
    ...input.assignments.map((a) => a.vehicle_id),
    ...input.refuels.map((r) => r.vehicle_id).filter((v): v is string => Boolean(v)),
  ]);
  const many = vehicleIds.size > 1;
  const plate = (id: string | null) => (many && id ? (input.plates.get(id) ?? null) : null);
  const name = (id: string | null) => (id ? (input.names.get(id) ?? "") : "");
  const dayAt = (day: string) => localToUtcIso(`${day}T00:00`, input.tz);

  const focus = input.focus ?? "all";
  const out: TimelineEvent[] = [];

  for (const r of input.refuels) {
    out.push({ kind: "refuel", at: r.occurred_at, allDay: false, plate: plate(r.vehicle_id), earlier: false, cause: false, liters: r.liters, product: r.product, station: r.station });
  }

  // Последнее до начала — по каждой машине отдельно.
  const lastBefore = <T extends { vehicle_id: string }>(rows: readonly T[], at: (r: T) => string): Set<T> => {
    const best = new Map<string, T>();
    for (const r of rows) {
      const t = Date.parse(at(r));
      if (t >= a0) continue;
      const cur = best.get(r.vehicle_id);
      if (!cur || Date.parse(at(cur)) <= t) best.set(r.vehicle_id, r);
    }
    return new Set(best.values());
  };

  const statusBefore = lastBefore(input.statuses, (s) => s.created_at);
  for (const s of input.statuses) {
    const earlier = statusBefore.has(s);
    if (!earlier && !inRange(s.created_at)) continue;
    out.push({ kind: "status", at: s.created_at, allDay: false, plate: plate(s.vehicle_id), earlier, cause: false, from: s.previous_status, to: s.new_status });
  }

  const handoverBefore = lastBefore(input.handovers, (h) => h.submitted_at);
  for (const h of input.handovers) {
    const earlier = handoverBefore.has(h);
    if (!earlier && !inRange(h.submitted_at)) continue;
    out.push({ kind: "handover", at: h.submitted_at, allDay: false, plate: plate(h.vehicle_id), earlier, cause: false, from: h.from_employee_id ? name(h.from_employee_id) : null, to: h.to_employee_id ? name(h.to_employee_id) : null });
  }

  for (const r of input.repairs) {
    if (!inRange(r.created_at)) continue;
    out.push({ kind: "repair", at: r.created_at, allDay: false, plate: plate(r.vehicle_id), earlier: false, cause: false, stage: r.to_stage, byHandover: r.reason === "handover", title: r.title ?? "" });
  }

  for (const a of input.assignments) {
    if (a.start_known && inRange(a.assigned_at)) {
      out.push({ kind: "assigned", at: a.assigned_at, allDay: false, plate: plate(a.vehicle_id), earlier: false, cause: false, name: name(a.employee_id) });
    }
    if (a.released_at && inRange(a.released_at)) {
      out.push({ kind: "released", at: a.released_at, allDay: false, plate: plate(a.vehicle_id), earlier: false, cause: false, name: name(a.employee_id) });
    }
  }

  for (const c of input.cardHandovers) {
    if (c.occurred_on < range.from || c.occurred_on > range.to) continue;
    out.push({ kind: c.action === "issued" ? "cardIssued" : "cardReturned", at: dayAt(c.occurred_on), allDay: true, plate: null, earlier: false, cause: false, name: name(c.employee_id) });
  }

  for (const x of input.absences) {
    if (x.starts_on > range.to || (x.ends_on !== null && x.ends_on < range.from)) continue;
    // Отсутствие, начатое раньше хронологии, — строкой «раньше» с его настоящей датой.
    const earlier = x.starts_on < range.from;
    out.push({ kind: "absent", at: dayAt(x.starts_on), allDay: true, plate: null, earlier, cause: false, name: name(x.employee_id), until: x.ends_on ? dayAt(x.ends_on) : null });
    // Вне рабочего дня человек не на работе, а заправка есть — это и есть суть находки.
    if (focus === "workday") {
      const a = Date.parse(dayAt(x.starts_on));
      const b = x.ends_on ? Date.parse(dayAt(addDays(x.ends_on, 1))) : Infinity;
      out[out.length - 1].cause = input.refuels.some((r) => Date.parse(r.occurred_at) >= a && Date.parse(r.occurred_at) < b);
    }
  }

  // Пробел — после первой заправки, сделанной «не на ходу» без возврата на ход.
  const flagged = new Set<string>();
  for (const r of input.refuels) {
    if (!r.vehicle_id) continue;
    const t = Date.parse(r.occurred_at);
    let last: TimelineInput["statuses"][number] | null = null;
    for (const s of input.statuses) {
      const st = Date.parse(s.created_at);
      if (s.vehicle_id === r.vehicle_id && st < t && (!last || Date.parse(last.created_at) <= st)) last = s;
    }
    if (!last || !OFF_ROAD.has(last.new_status)) continue;
    const since = Date.parse(last.created_at);
    const issued = input.handovers.some((h) => {
      const ht = Date.parse(h.submitted_at);
      return h.vehicle_id === r.vehicle_id && h.to_employee_id !== null && ht > since && ht < t;
    });
    const key = `${r.vehicle_id}|${last.created_at}`;
    if (issued || flagged.has(key)) continue;
    flagged.add(key);
    const back = [
      ...input.statuses.filter((s) => s.vehicle_id === r.vehicle_id && !OFF_ROAD.has(s.new_status)).map((s) => s.created_at),
      ...input.handovers.filter((h) => h.vehicle_id === r.vehicle_id && h.to_employee_id !== null).map((h) => h.submitted_at),
    ].filter((at) => Date.parse(at) > t).sort((a, b) => Date.parse(a) - Date.parse(b));
    out.push({ kind: "gap", at: r.occurred_at, allDay: false, plate: plate(r.vehicle_id), earlier: false, cause: false, since: last.created_at, status: last.new_status, returnedAt: back[0] ?? null });
  }

  const causeAt = new Set((input.causeAt ?? []).map((at) => Date.parse(at)));
  for (const r of input.readings ?? []) {
    if (!inRange(r.recorded_at)) continue;
    out.push({ kind: "reading", at: r.recorded_at, allDay: false, plate: plate(r.vehicle_id), earlier: false, cause: causeAt.has(Date.parse(r.recorded_at)), km: r.odometer });
  }

  // Причина. Заправка — у находок по заправке; у находок за месяц и о пробеге её нет:
  // там суть не в одной заправке. У «не на ходу» причина ещё и статус, с которого машина стоит.
  const gapSince = new Set(out.filter((e) => e.kind === "gap").map((e) => (e.kind === "gap" ? Date.parse(e.since) : 0)));
  for (const e of out) {
    if (e.kind === "refuel") e.cause = focus !== "month" && focus !== "odometer";
    if (e.kind === "status" && focus === "offroad") e.cause = gapSince.has(Date.parse(e.at));
  }

  const keep = FOCUS_KINDS[focus];
  if (keep) {
    const shown = out.filter((e) => keep.has(e.kind));
    out.length = 0;
    out.push(...shown);
  }

  out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);

  if (out.length <= TIMELINE_MAX) return out;
  // Длинный список режем с начала; причину и пробелы данных оставляем все.
  const kept = (e: TimelineEvent) => e.cause || e.kind === "gap" || (e.kind === "refuel" && focus !== "odometer");
  let drop = out.length - Math.max(TIMELINE_MAX, out.filter(kept).length);
  return out.filter((e) => {
    if (drop > 0 && !kept(e)) {
      drop--;
      return false;
    }
    return true;
  });
}
