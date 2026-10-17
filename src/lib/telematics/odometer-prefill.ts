import { ACT_ODOMETER_JUMP_WARN_KM } from "@/lib/fleet/odometer-rules";

export type TrackerOdometer = { km: number; at: string };
export type PrefillDecision = "fill" | "jump" | "skip";

/** То, что уходит клиенту: только км, время, токен снимка. */
export type OdometerPrefill = {
  km: number;
  at: string;
  token: string;
  decision: PrefillDecision;
};

export type TraceSource = {
  source: "telematics" | "manual";
  telematicsKm: number | null;
  telematicsAt: string | null;
};

export function prefillDecision(
  tracker: TrackerOdometer | null,
  currentOdometer: number,
): PrefillDecision {
  if (!tracker || tracker.km < currentOdometer) return "skip";
  if (tracker.km - currentOdometer >= ACT_ODOMETER_JUMP_WARN_KM) return "jump";
  return "fill";
}

export function traceSource(
  savedKm: number,
  snapshot: TrackerOdometer | null,
  filled: boolean,
): TraceSource {
  return {
    source: snapshot && filled && savedKm === snapshot.km ? "telematics" : "manual",
    telematicsKm: snapshot?.km ?? null,
    telematicsAt: snapshot?.at ?? null,
  };
}
