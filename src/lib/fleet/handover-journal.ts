// «История передач машин» за период (/fleet/handovers, 03.11; владелец: «смотреть все
// передачи авто, как с топливными картами»). ЧИСТЫЙ модуль: строки базы приходят
// готовыми, здесь — порядок, сторона передачи и итог; проверяется без базы.
//
// Строка журнала — одна подписанная нога акта (`vehicle_handovers`, status = submitted):
// выдача (есть `to_employee_id`) или возврат на базу (только `from_employee_id`), как в
// истории карточки машины (`handover-history.ts`). Замена машины — несколько ног одной
// операции, каждая со своим актом; в журнале они стоят отдельными строками с причиной.
// Черновики не показываем: неподписанный акт — ещё не передача.

export type JournalHandoverRow = {
  id: string;
  vehicle_id: string;
  from_employee_id: string | null;
  to_employee_id: string | null;
  odometer_km: number;
  reason: "breakdown" | "accident" | "scheduled" | "reassignment" | "archive_replacement" | "other";
  reason_note: string | null;
  note: string | null;
  submitted_at: string | null;
  created_at: string;
  created_by: string | null;
};

export type VehicleHandoverEvent = {
  id: string;
  kind: "issued" | "returned";
  /** День передачи в календаре компании — посчитан до сборки (`dateIn`). */
  day: string;
  /** Момент подписания — порядок внутри дня. */
  at: string;
  vehicleId: string;
  /** Кто получил (выдача) или кто сдал (возврат). */
  employeeId: string | null;
  odometerKm: number;
  reason: JournalHandoverRow["reason"];
  reasonNote: string;
  note: string;
  recordedBy: string | null;
};

/** Ключ словаря для причины — те же подписи, что в форме замены машины. */
export const HANDOVER_REASON_KEY: Record<JournalHandoverRow["reason"], string> = {
  breakdown: "replaceReasonBreakdown",
  accident: "replaceReasonAccident",
  scheduled: "replaceReasonScheduled",
  reassignment: "replaceReasonReassignment",
  archive_replacement: "replaceReasonArchive",
  other: "replaceReasonOther",
};

/** События периода по порядку: по дню, внутри дня — по моменту подписания. */
export function collectVehicleHandoverEvents(rows: JournalHandoverRow[], dayOf: (iso: string) => string): VehicleHandoverEvent[] {
  return rows
    .map((r): VehicleHandoverEvent => {
      const at = r.submitted_at ?? r.created_at;
      const issued = r.to_employee_id !== null;
      return {
        id: r.id,
        kind: issued ? "issued" : "returned",
        day: dayOf(at),
        at,
        vehicleId: r.vehicle_id,
        employeeId: issued ? r.to_employee_id : r.from_employee_id,
        odometerKm: r.odometer_km,
        reason: r.reason,
        reasonNote: r.reason_note ?? "",
        note: r.note ?? "",
        recordedBy: r.created_by,
      };
    })
    .sort((a, b) => (a.day === b.day ? a.at.localeCompare(b.at) : a.day.localeCompare(b.day)));
}

export type VehicleHandoverSummary = { issued: number; returned: number; vehicles: number; drivers: number };

/** Итог периода: выдач, возвратов, разных машин и разных водителей. */
export function summarizeVehicleHandovers(events: VehicleHandoverEvent[]): VehicleHandoverSummary {
  const vehicles = new Set<string>();
  const drivers = new Set<string>();
  let issued = 0;
  let returned = 0;
  for (const e of events) {
    if (e.kind === "issued") issued++;
    else returned++;
    vehicles.add(e.vehicleId);
    if (e.employeeId) drivers.add(e.employeeId);
  }
  return { issued, returned, vehicles: vehicles.size, drivers: drivers.size };
}

/**
 * Пометка причины у строки: «Организационная перестановка» — умолчание обычной выдачи и
 * возврата, её не показываем, чтобы не засорять журнал; остальные причины — пометкой,
 * у «Другое» — своим текстом, если он есть.
 */
export function handoverReasonBadge(e: Pick<VehicleHandoverEvent, "reason" | "reasonNote">, t: (key: string) => string): string | undefined {
  if (e.reason === "reassignment") return undefined;
  if (e.reason === "other" && e.reasonNote.trim()) return e.reasonNote.trim();
  return t(HANDOVER_REASON_KEY[e.reason]);
}

/**
 * Адрес выгрузки передач машин за период экрана (12.11). Период уходит ЯВНО (`p=custom` с
 * датами), даже у «Этого месяца»: вкладка могла простоять через границу месяца, а файл
 * обязан быть за то, что на экране. Маршрут читает его тем же `parseHandoverPeriod`.
 */
export function vehicleHandoverExportHref(p: { from: string; to: string }, format: "xlsx" | "pdf", locale: string): string {
  const q = new URLSearchParams({ p: "custom", from: p.from, to: p.to, format, locale });
  return `/api/fleet/handovers/export?${q}`;
}
