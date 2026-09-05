// Ярлыки состояний карты. Отдельный модуль без "use client" — карты нужны и
// серверным страницам, и клиентским компонентам.
import type { CardHealth } from "./logic";
import type { FuelCardStatus } from "@/types/database";

export const FC_STATUS_KEY: Record<FuelCardStatus, string> = {
  active: "fcStActive",
  blocked: "fcStBlocked",
  lost: "fcStLost",
  archived: "fcStArchived",
};

/** Подпись состояния для бейджа: срок важен только у активной карты. */
export const FC_HEALTH_KEY: Record<CardHealth, string> = {
  ok: "fcStActive",
  expiring: "fcExpiring",
  expired: "fcExpired",
  blocked: "fcStBlocked",
  lost: "fcStLost",
  archived: "fcStArchived",
};

export type Tone = "danger" | "warning" | "success" | "muted";

export const FC_HEALTH_TONE: Record<CardHealth, Tone> = {
  ok: "success",
  expiring: "warning",
  expired: "danger",
  blocked: "danger",
  lost: "danger",
  archived: "muted",
};

export const TONE_PILL: Record<Tone, string> = {
  danger: "bg-danger/15 text-danger",
  warning: "bg-warning/15 text-warning",
  success: "bg-success/15 text-success",
  muted: "bg-muted text-muted-foreground",
};

export const TONE_RAIL: Record<Tone, string> = {
  danger: "bg-danger",
  warning: "bg-warning",
  success: "bg-success/50",
  muted: "bg-border",
};
