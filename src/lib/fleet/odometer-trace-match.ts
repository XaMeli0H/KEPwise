// Какой след источника («с трекера» / «вручную (трекер: N км)») принадлежит точке
// журнала пробега. Чистая логика без I/O — следы машины загружает
// `loadVehicleOdometerTraces` (odometer-trace-server.ts), а здесь их сопоставляют.
//
// Почему сопоставление вообще нужно. След (266) привязан к ЗАПИСИ ПРОЦЕССА, а не к
// точке журнала: у «Внести пробег» и месячного обхода запись процесса — сама точка
// (`manual:<id точки>`, `monthly_round:<id точки>`), у акта — акт (`handover:<id акта>`,
// точка несёт `handover_id`), а у Check-up и ремонта — осмотр и ремонт
// (`inspection:<id осмотра>`, `repair_open:<id ремонта>`, `repair_finish:<id ремонта>`).
// Колонки «какой осмотр / ремонт записал точку» у точки нет, и общая лента машины
// показывала показания Check-up и ремонта без пометки, хотя след у них есть (18.10).
//
// Как находим след Check-up и ремонта. Точка и след пишутся одним и тем же запросом
// сервера: точка — в транзакции процесса, след — сразу за ней. Поэтому у них один
// автор, одно число и момент записи в пределах секунд. Берём ближайший по времени след
// подходящего процесса (точка `manual` ← осмотр, точка `repair` ← ремонт) с тем же
// числом и тем же автором в окне `MATCH_WINDOW_MS`. Это не доказательство — доказательство
// лежит в истории Check-up и карточке ремонта под id записи, — а подпись в ленте.
import type { TraceSource } from "@/lib/telematics/odometer-prefill";
import type { TraceProcess } from "@/lib/fleet/odometer-trace-server";

/** Строка `odometer_reading_traces` одной машины — то, что нужно, чтобы приписать её точке. */
export type VehicleOdometerTrace = TraceSource & {
  process: TraceProcess;
  recordId: string;
  odometer: number;
  recordedBy: string | null;
  createdAt: string;
};

/** Точка журнала пробега — поля, по которым ищется её след. */
export type OdometerPointRef = {
  id: string;
  source: string;
  odometer: number;
  recordedAt: string;
  recordedBy: string | null;
  handoverId?: string | null;
};

/**
 * Окно между моментом точки и записью следа. Один запрос сервера укладывается в секунды;
 * десять минут покрывают медленную сеть и ретраи, но не дают приписать точке след
 * другого Check-up того же человека с тем же числом в другой час.
 */
export const MATCH_WINDOW_MS = 10 * 60 * 1000;

/** Процессы, чей след привязан к записи процесса, а не к точке, и который ищут по времени. */
const BY_TIME: Record<string, TraceProcess[]> = {
  manual: ["inspection"],
  repair: ["repair_open", "repair_finish"],
};

const asSource = (r: VehicleOdometerTrace): TraceSource => ({
  source: r.source,
  telematicsKm: r.telematicsKm,
  telematicsAt: r.telematicsAt,
});

/**
 * След записи процесса по ключу `${process}:${recordId}`. Следов у одной записи может быть
 * несколько (пробег ремонта перенабрали — новая строка без трекера); побеждает поздняя,
 * как и в `loadOdometerTraces`.
 */
export function recordTrace(
  traces: readonly VehicleOdometerTrace[],
  process: TraceProcess,
  recordId: string,
): TraceSource | undefined {
  let best: VehicleOdometerTrace | undefined;
  for (const r of traces) {
    if (r.process !== process || r.recordId !== recordId) continue;
    if (!best || r.createdAt >= best.createdAt) best = r;
  }
  return best ? asSource(best) : undefined;
}

/**
 * След точки журнала. Порядок: прямой ключ (точка акта → акт; «Внести пробег» и месячный
 * обход → сама точка), иначе — ближайший по времени след Check-up или ремонта с тем же
 * числом и автором. Нет следа (старая запись, телематика, передача) — `undefined`.
 */
export function findPointTrace(
  point: OdometerPointRef,
  traces: readonly VehicleOdometerTrace[],
): TraceSource | undefined {
  if (point.source === "handover") {
    return point.handoverId ? recordTrace(traces, "handover", point.handoverId) : undefined;
  }
  const own = recordTrace(traces, "manual", point.id) ?? recordTrace(traces, "monthly_round", point.id);
  if (own) return own;

  const processes = BY_TIME[point.source];
  if (!processes) return undefined;
  const at = Date.parse(point.recordedAt);
  if (!Number.isFinite(at)) return undefined;
  let best: VehicleOdometerTrace | undefined;
  let bestGap = Infinity;
  for (const r of traces) {
    if (!processes.includes(r.process)) continue;
    if (r.odometer !== Math.round(point.odometer)) continue;
    // Автор обязан совпасть: точку и след пишет одна сессия. Без автора (обезличенный
    // след после удаления аккаунта, ст. 17 DSGVO) сравнивать нечем — такой след не берём.
    if (!r.recordedBy || !point.recordedBy || r.recordedBy !== point.recordedBy) continue;
    const gap = Math.abs(Date.parse(r.createdAt) - at);
    if (!Number.isFinite(gap) || gap > MATCH_WINDOW_MS) continue;
    if (gap < bestGap || (gap === bestGap && best && r.createdAt > best.createdAt)) {
      best = r;
      bestGap = gap;
    }
  }
  return best ? asSource(best) : undefined;
}
