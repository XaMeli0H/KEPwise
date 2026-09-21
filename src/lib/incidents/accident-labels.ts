// src/lib/incidents/accident-labels.ts — подписи ДТП одной картой на продукт.
import type { AccidentFault, AccidentSignatureRole } from "@/types/database";
import type { AccidentBucket, AccidentStatus } from "./accident-status";

export const ACCIDENT_FAULT_KEY: Record<AccidentFault, string> = {
  ours: "accFaultOurs",
  third_party: "accFaultThird",
  unknown: "accFaultUnknown",
};

export const ACCIDENT_STATUS_KEY: Record<AccidentStatus, string> = {
  voided: "accStVoided",
  settled: "accStSettled",
  reported: "accStReported",
  ready: "accStReady",
  draft: "accStDraft",
};

export const ACCIDENT_BUCKET_KEY: Record<AccidentBucket, string> = {
  to_report: "accChipToReport",
  in_progress: "accChipInProgress",
  closed: "accChipClosed",
};

export const ACCIDENT_ROLE_KEY: Record<AccidentSignatureRole, string> = {
  driver: "accSignDriver",
  other_party: "accSignOther",
};
