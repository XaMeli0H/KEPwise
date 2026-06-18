// src/lib/complaints/labels.ts — pure label maps for complaint enums.
import { t, type Locale } from "@/lib/i18n/messages";
import type { ComplaintType, ComplaintGlsStatus, ComplaintInternalStatus } from "@/types/database";

const TYPE_KEY: Record<ComplaintType, string> = {
  damage: "complaintDamage",
  loss: "complaintLoss",
  delay: "complaintDelay",
  other: "complaintOther",
};
const GLS_KEY: Record<ComplaintGlsStatus, string> = {
  open: "glsOpen",
  submitted: "glsSubmitted",
  accepted: "glsAccepted",
  rejected: "glsRejected",
};
const INT_KEY: Record<ComplaintInternalStatus, string> = {
  open: "repairOpen",
  in_progress: "repairInProgress",
  resolved: "repairDone",
};

export const typeLabel = (x: ComplaintType, l: Locale) => t(l, TYPE_KEY[x]);
export const glsLabel = (x: ComplaintGlsStatus, l: Locale) => t(l, GLS_KEY[x]);
export const internalLabel = (x: ComplaintInternalStatus, l: Locale) => t(l, INT_KEY[x]);
