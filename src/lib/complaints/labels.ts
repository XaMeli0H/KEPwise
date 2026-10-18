// src/lib/complaints/labels.ts — pure label maps for complaint enums.
import { t, type Locale } from "@/lib/i18n/messages";
import type {
  ComplaintKind,
  ComplaintStatus,
  ComplaintResolution,
  ComplaintDriverSource,
} from "@/types/database";

// Тип KEPwise, статус, итог закрытия (миграция 257). Ключи строятся из значения —
// поэтому их полноту сторожит labels.test.ts, а не keys-exist.
export const COMPLAINT_KINDS: readonly ComplaintKind[] = [
  "information", "not_received", "wrong_delivery", "ase_place", "parcelshop",
  "not_delivered", "redirect_ignored", "pickup", "damage", "other",
];
export const COMPLAINT_STATUSES: readonly ComplaintStatus[] = [
  "open", "waiting_client", "resolved", "lost", "no_consequence", "archived",
];
export const COMPLAINT_DRIVER_SOURCES: readonly ComplaintDriverSource[] = [
  "client_name", "plan", "flex_help", "regular_logged", "regular_current", "manual",
];

export const kindLabel = (x: ComplaintKind, l: Locale) => t(l, `ckind_${x}`);
export const statusLabel = (x: ComplaintStatus, l: Locale) => t(l, `cstatus_${x}`);
export const driverSourceLabel = (x: ComplaintDriverSource, l: Locale) => t(l, `cdrvsrc_${x}`);
/** Итог закрытия; у «ответ дан» своего ключа нет — его несёт статус `waiting_client`. */
export const resolutionLabel = (x: ComplaintResolution | null, l: Locale) =>
  x === "signature" || x === "lost" ? t(l, `cres_${x}`) : "";
