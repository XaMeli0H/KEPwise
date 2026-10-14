// src/lib/complaints/labels.ts — pure label maps for complaint enums.
import { t, type Locale } from "@/lib/i18n/messages";
import type {
  ComplaintType,
  ComplaintGlsStatus,
  ComplaintInternalStatus,
  ComplaintKind,
  ComplaintStatus,
  ComplaintDriverSource,
} from "@/types/database";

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

// Новые поля (257): тип KEPwise, статус, итог закрытия. Ключи строятся из значения —
// поэтому их полноту сторожит labels.test.ts, а не keys-exist.
export const COMPLAINT_KINDS: readonly ComplaintKind[] = [
  "information", "not_received", "wrong_delivery", "ase_place", "parcelshop",
  "not_delivered", "redirect_ignored", "pickup", "damage", "other",
];
export const COMPLAINT_STATUSES: readonly ComplaintStatus[] = [
  "open", "waiting_gls", "resolved", "lost", "no_consequence", "archived",
];
export const COMPLAINT_DRIVER_SOURCES: readonly ComplaintDriverSource[] = [
  "gls_name", "plan", "flex_help", "regular_logged", "regular_current", "manual",
];

export const kindLabel = (x: ComplaintKind, l: Locale) => t(l, `ckind_${x}`);
export const statusLabel = (x: ComplaintStatus, l: Locale) => t(l, `cstatus_${x}`);
export const driverSourceLabel = (x: ComplaintDriverSource, l: Locale) => t(l, `cdrvsrc_${x}`);
