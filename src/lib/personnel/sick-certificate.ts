// Состояние скана Krankenschein у больничного (186) — одно правило для
// карточки сотрудника и ленты напоминаний, иначе жёлтая строка в ленте и
// серая подпись в карточке разошлись бы на одних данных (урок 14.09).
//
// Решение владельца 26.09: больничный заводится и без скана, скан прикладывают
// потом. Напоминание «Krankenschein fehlt» появляется, когда:
//   • запись заведена ПОСЛЕ выпуска правила (SICK_CERT_RULE_SINCE) — старые
//     записи без скана остаются «kein Krankenschein hinterlegt», как раньше;
//   • скана нет и нет отметки «Скана не будет»;
//   • наступил четвёртый календарный день болезни (по часам фирмы): в
//     Германии AU нужна с четвёртого дня, раньше напоминать не о чем;
//   • больничный не закрыт за первые три дня: закрытый короткий (1–3 дня)
//     скана не требует вовсе — «не нужен», а не «fehlt» (ночной аудит 27.09, M2);
//   • больничный не задним числом больше чем на неделю от дня записи: так
//     дозаводят историю, и дособирать к ней бумаги некому.
import type { SickNoCertificateReason } from "@/types/database";

/** Момент выпуска правила «больничный без скана» (v0.45.1, выкладка 26.09). */
export const SICK_CERT_RULE_SINCE = "2026-09-26T09:15:00Z";
/**
 * Через сколько дней после начала больничного скан считается пропавшим:
 * начало + 3 = четвёртый календарный день, с него AU и нужна.
 */
export const SICK_CERT_GRACE_DAYS = 3;
/** Больничный, заведённый задним числом больше чем на столько дней, — история. */
export const SICK_CERT_BACKDATE_DAYS = 7;

export const SICK_NO_CERT_REASONS: readonly SickNoCertificateReason[] = [
  "eau",
  "original_in_office",
  "not_required",
  "other",
] as const;

export const SICK_NO_CERT_REASON_KEY: Record<SickNoCertificateReason, string> = {
  eau: "sickNoCertEau",
  original_in_office: "sickNoCertOriginal",
  not_required: "sickNoCertNotRequired",
  other: "sickNoCertOther",
};

export function isSickNoCertReason(v: unknown): v is SickNoCertificateReason {
  return typeof v === "string" && (SICK_NO_CERT_REASONS as readonly string[]).includes(v);
}

/** День YYYY-MM-DD плюс n дней — календарно, без часовых поясов. */
export function addIsoDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export type SickCertState =
  /** Хотя бы один скан приложен. */
  | "attached"
  /** Отметка «Скана не будет». */
  | "marked"
  /** Запись до правила или история задним числом: скана нет, и не ждём. */
  | "legacy"
  /** Закрытый больничный до трёх дней: скан не требуется. */
  | "not_needed"
  /** Скан ожидается — ещё не четвёртый день (серый). */
  | "pending"
  /** С четвёртого дня без скана (жёлтый, напоминание). */
  | "overdue";

export interface SickCertInput {
  starts_on: string;
  /** Конец; null — больничный открыт. */
  ends_on: string | null;
  /** Момент записи (timestamptz). */
  created_at: string;
  /** День записи в поясе фирмы (dateIn(created_at, tz)). */
  createdDay: string;
  certificates: number;
  no_certificate_at: string | null;
}

export function sickCertState(leave: SickCertInput, today: string): SickCertState {
  if (leave.certificates > 0) return "attached";
  if (leave.no_certificate_at) return "marked";
  if (leave.ends_on && leave.ends_on < addIsoDays(leave.starts_on, SICK_CERT_GRACE_DAYS)) return "not_needed";
  if (Date.parse(leave.created_at) < Date.parse(SICK_CERT_RULE_SINCE)) return "legacy";
  if (leave.starts_on < addIsoDays(leave.createdDay, -SICK_CERT_BACKDATE_DAYS)) return "legacy";
  return today >= addIsoDays(leave.starts_on, SICK_CERT_GRACE_DAYS) ? "overdue" : "pending";
}

/** Пересекаются ли два периода (конец null — открытый больничный). */
export function sickPeriodsOverlap(
  a: { starts_on: string; ends_on: string | null },
  b: { starts_on: string; ends_on: string | null },
): boolean {
  const aEnd = a.ends_on ?? "9999-12-31";
  const bEnd = b.ends_on ?? "9999-12-31";
  return a.starts_on <= bEnd && b.starts_on <= aEnd;
}
