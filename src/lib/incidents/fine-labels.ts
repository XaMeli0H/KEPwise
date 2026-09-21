// src/lib/incidents/fine-labels.ts — подписи штрафа одной картой на продукт.
//
// Вид нарушения, статус, корзина чипа и источник водителя называются одинаково
// в списке, в карточке и в статистике. Держать эти карты рядом с каждым экраном
// значит однажды написать «Rotlicht» в списке и «красный свет» в карточке — и
// человек решит, что это две разные вещи.
//
// Здесь только КЛЮЧИ словаря, не готовые строки: локаль знает страница.
import type { FineBucket, FineStatus } from "./fine-status";
import type { FineDriverSource, FineKind } from "@/types/database";

export const FINE_KIND_KEY: Record<FineKind, string> = {
  speed: "fineKindSpeed",
  parking: "fineKindParking",
  phone: "fineKindPhone",
  distance: "fineKindDistance",
  red_light: "fineKindRedLight",
  other: "fineKindOther",
};

export const FINE_STATUS_KEY: Record<FineStatus, string> = {
  voided: "fineStVoided",
  paid: "finePaid",
  appealed: "fineAppealed",
  forwarded: "fineForwarded",
  driver_known: "fineStDriverKnown",
  driver_unresolved: "fineStDriverUnresolved",
  received: "fineStReceived",
};

export const FINE_BUCKET_KEY: Record<FineBucket, string> = {
  needs_driver: "fineChipNeedsDriver",
  awaiting_authority: "fineChipAwaiting",
  to_pay: "fineChipToPay",
  closed: "fineChipClosed",
};

/**
 * Откуда взялся водитель. Пометку показываем ВСЕГДА, когда водитель есть:
 * имя без объяснения выглядит увереннее, чем оно есть, а «подставлено нынешним
 * водителем» и «выбрано человеком» — разной достоверности (спек § 3.2).
 */
export const FINE_SOURCE_KEY: Record<FineDriverSource, string> = {
  plan: "incSrcPlan",
  assignment: "incSrcAssignment",
  current: "incSrcCurrent",
  manual: "incSrcManual",
};

/**
 * Порядок видов в выпадающем списке — порядок карты выше: сначала то, что
 * приходит чаще (скорость и парковка), «прочее» последним.
 */
export const FINE_KINDS = Object.keys(FINE_KIND_KEY) as FineKind[];
