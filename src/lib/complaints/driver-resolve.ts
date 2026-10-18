// Кто вёз тур Auftraggeber в день доставки. Чистая логика.
//
// Данные приходят из `complaint_driver_evidence` (257): план и FLEX-помощь уже отобраны
// на дату, журнал назначений — все события тура (до и после даты), текущее закрепление —
// только если событий по туру нет вообще. Здесь — оценка по таблице спека
// «знает / предполагает»: одно «знает» без противоречий подставляется, иначе — кандидаты
// и ручной выбор, ничего — «не определён».
import type { ComplaintDriverSource } from "@/types/database";
import { nameRefKeys } from "@/lib/import/name-keys";
import { dateIn } from "@/lib/i18n/datetime";

export type EvidenceSource = "plan" | "flex_help" | "regular_logged" | "regular_current";

export interface EvidenceRow {
  employee_id: string;
  full_name: string;
  is_active: boolean;
  source: EvidenceSource;
  tour_number: string;
  /** Время события журнала (timestamptz); у остальных источников null. */
  logged_at: string | null;
  absent: boolean;
  /** Только у `regular_logged`. */
  event?: "assigned" | "unassigned" | null;
}

export type CandidateReason = EvidenceSource | "client_name" | "same_day_change";

export interface DriverCandidate {
  employeeId: string;
  fullName: string;
  reason: CandidateReason;
  tourNumber?: string;
  absent: boolean;
  inactive: boolean;
}

export interface DriverResolution {
  driverId: string | null;
  source: ComplaintDriverSource | null;
  needsCheck: boolean;
  candidates: DriverCandidate[];
  /** Двое законно на одном тур-дне (замена + FLEX-помощь, две замены) — не конфликт. */
  together: boolean;
}

export interface ResolveDriverInput {
  /** Дата доставки (или поступления, если доставки нет) — YYYY-MM-DD. */
  on: string;
  byReceivedDate: boolean;
  clientName?: string;
  /** Ключ `nameRefKeys` → все id сотрудников с этим ключом. */
  nameIndex: Map<string, string[]>;
  people: Map<string, { fullName: string; isActive: boolean }>;
  evidence: EvidenceRow[];
  /** Пояс фирмы: день события журнала берётся в нём, не в UTC. */
  timeZone?: string;
}

/** «N/A», «-», меньше трёх букв или одно короткое слово — с этим не сопоставляем. */
export function isGarbageName(name: string | null | undefined): boolean {
  const clean = (name ?? "").trim();
  if (!clean) return true;
  if (/^(n\/?a|-+)$/i.test(clean)) return true;
  const letters = clean.match(/\p{L}/gu)?.length ?? 0;
  if (letters < 3) return true;
  const words = clean.replace(/,/g, " ").split(/\s+/).filter(Boolean);
  return words.length === 1 && words[0].length < 3;
}

/** Итог по одному номеру тура. */
type TourVerdict =
  | { kind: "none" }
  | { kind: "known"; source: EvidenceSource; candidates: DriverCandidate[] }
  | { kind: "guess"; candidates: DriverCandidate[] }
  | { kind: "together"; candidates: DriverCandidate[] }
  | { kind: "same_day"; candidates: DriverCandidate[] };

function candidateOf(r: EvidenceRow, reason: CandidateReason): DriverCandidate {
  return {
    employeeId: r.employee_id,
    fullName: r.full_name,
    reason,
    tourNumber: r.tour_number,
    absent: r.absent,
    inactive: !r.is_active,
  };
}

function uniqueByEmployee(list: DriverCandidate[]): DriverCandidate[] {
  const seen = new Set<string>();
  return list.filter((c) => (seen.has(c.employeeId) ? false : (seen.add(c.employeeId), true)));
}

function judgeTour(rows: EvidenceRow[], on: string, timeZone: string): TourVerdict {
  // План и FLEX-помощь на этот день — «знает»; журнал при них не нужен.
  const planned = rows.filter((r) => r.source === "plan" || r.source === "flex_help");
  if (planned.length > 0) {
    const people = uniqueByEmployee(planned.map((r) => candidateOf(r, r.source)));
    if (people.length === 1) return { kind: "known", source: planned[0].source, candidates: people };
    return { kind: "together", candidates: people };
  }

  const events = rows
    .filter((r) => r.source === "regular_logged" && r.event && r.logged_at)
    .map((r) => ({ r, day: dateIn(r.logged_at as string, timeZone), at: Date.parse(r.logged_at as string) }))
    .sort((a, b) => a.at - b.at);
  if (events.length > 0) {
    const before = events.filter((e) => e.day < on);
    const sameDay = events.filter((e) => e.day === on);
    const last = before[before.length - 1];
    const holder = last && last.r.event === "assigned" ? last.r : null;
    if (sameDay.length > 0) {
      // Время клика ≠ дата действия: в сам день могли вести оба — прежний и новый.
      const list = [
        ...(holder ? [candidateOf(holder, "same_day_change")] : []),
        ...sameDay.filter((e) => e.r.event === "assigned").map((e) => candidateOf(e.r, "same_day_change")),
      ];
      // Любое событие в сам день — только кандидаты, даже если человек один: снятие или
      // повторное назначение в этот день не говорит, кто реально вёз тур.
      const people = uniqueByEmployee(list);
      return people.length === 0 ? { kind: "none" } : { kind: "same_day", candidates: people };
    }
    // События только после даты: прежний водитель неизвестен — не определён, а не текущий.
    if (!holder) return { kind: "none" };
    return { kind: "known", source: "regular_logged", candidates: [candidateOf(holder, "regular_logged")] };
  }

  const current = rows.filter((r) => r.source === "regular_current");
  if (current.length > 0) {
    const people = uniqueByEmployee(current.map((r) => candidateOf(r, "regular_current")));
    return people.length === 1 ? { kind: "guess", candidates: people } : { kind: "same_day", candidates: people };
  }
  return { kind: "none" };
}

const SOURCE_RANK: Record<EvidenceSource, number> = {
  plan: 0,
  flex_help: 1,
  regular_logged: 2,
  regular_current: 3,
};

export function resolveComplaintDriver(input: ResolveDriverInput): DriverResolution {
  const timeZone = input.timeZone ?? "Europe/Berlin";

  // Номера туров в порядке появления: Tour-Nr и Fahrzeug-Nr — оба туры Auftraggeber.
  const byTour = new Map<string, EvidenceRow[]>();
  for (const r of input.evidence) byTour.set(r.tour_number, [...(byTour.get(r.tour_number) ?? []), r]);
  const verdicts = [...byTour.values()].map((rows) => judgeTour(rows, input.on, timeZone));

  const tourCandidates = uniqueByEmployee(verdicts.flatMap((v) => (v.kind === "none" ? [] : v.candidates)));
  const together = verdicts.some((v) => v.kind === "together");
  const evidenceOf = (id: string) => input.evidence.find((r) => r.employee_id === id);

  // Имя от Auftraggeber.
  const clientIds: string[] = [];
  if (!isGarbageName(input.clientName)) {
    for (const k of nameRefKeys(input.clientName)) {
      for (const id of input.nameIndex.get(k) ?? []) if (!clientIds.includes(id)) clientIds.push(id);
    }
  }
  const clientCandidates: DriverCandidate[] = clientIds.map((id) => {
    const person = input.people.get(id);
    const ev = evidenceOf(id);
    const onTour = tourCandidates.find((c) => c.employeeId === id);
    return {
      employeeId: id,
      fullName: person?.fullName ?? ev?.full_name ?? "",
      reason: "client_name",
      ...(onTour?.tourNumber !== undefined ? { tourNumber: onTour.tourNumber } : {}),
      absent: ev?.absent ?? false,
      inactive: person ? !person.isActive : ev ? !ev.is_active : false,
    };
  });

  if (clientCandidates.length > 0) {
    const others = tourCandidates.filter((c) => !clientIds.includes(c.employeeId));
    const candidates = [...clientCandidates, ...others];
    if (clientCandidates.length > 1) {
      return { driverId: null, source: null, needsCheck: true, candidates, together };
    }
    const g = clientCandidates[0];
    const gOnTour = tourCandidates.some((c) => c.employeeId === g.employeeId);
    // Туры называют другого, а человека Auftraggeber среди них нет — противоречие: только кандидаты.
    if (tourCandidates.length > 0 && !gOnTour) {
      return { driverId: null, source: null, needsCheck: true, candidates, together };
    }
    // Имя Auftraggeber выбирает одного из нескольких на тур-дне — подставляем, но «проверить».
    const pickedAmongSeveral = gOnTour && tourCandidates.length > 1;
    return {
      driverId: g.employeeId,
      source: "client_name",
      needsCheck: input.byReceivedDate || pickedAmongSeveral || g.absent,
      candidates,
      together,
    };
  }

  const decisive = verdicts.filter((v) => v.kind !== "none");
  if (decisive.length === 0) {
    return { driverId: null, source: null, needsCheck: false, candidates: [], together: false };
  }
  const ambiguous = decisive.some((v) => v.kind === "together" || v.kind === "same_day");
  if (ambiguous || tourCandidates.length !== 1) {
    return { driverId: null, source: null, needsCheck: true, candidates: tourCandidates, together };
  }

  const driver = tourCandidates[0];
  const known = decisive.filter((v): v is Extract<TourVerdict, { kind: "known" }> => v.kind === "known");
  const source: EvidenceSource =
    known.length > 0
      ? known.map((v) => v.source).sort((a, b) => SOURCE_RANK[a] - SOURCE_RANK[b])[0]
      : "regular_current";
  const best = verdicts
    .flatMap((v) => (v.kind === "none" ? [] : v.candidates))
    .find((c) => c.reason === source) ?? driver;
  return {
    driverId: driver.employeeId,
    source,
    needsCheck: input.byReceivedDate || source === "regular_current" || driver.absent,
    candidates: [{ ...driver, reason: best.reason, tourNumber: best.tourNumber }],
    together: false,
  };
}
