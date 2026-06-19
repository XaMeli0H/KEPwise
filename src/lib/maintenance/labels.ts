// src/lib/maintenance/labels.ts — pure label maps for repair enums.
import { t, type Locale } from "@/lib/i18n/messages";
import type { RepairSeverity, RepairStatus } from "@/types/database";

const SEVERITY_KEY: Record<RepairSeverity, string> = {
  minor: "repairMinor",
  major: "repairMajor",
};
const STATUS_KEY: Record<RepairStatus, string> = {
  open: "repairOpen",
  in_progress: "repairInProgress",
  done: "repairDone",
};

export const severityLabel = (x: RepairSeverity, l: Locale) => t(l, SEVERITY_KEY[x]);
export const statusLabel = (x: RepairStatus, l: Locale) => t(l, STATUS_KEY[x]);
