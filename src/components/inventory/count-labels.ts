// Подписи пересчёта (Inventur): вид, статус, причина разницы, итог строки и
// причина «нельзя закрыть». Без "use client" — карты нужны и серверным
// страницам, и клиентским экранам счёта и проверки.
import type { CloseCode, LineState } from "@/lib/inventory/count-logic";
import type { CountMethod, CountStatus, DifferenceReason } from "@/types/inventory";

export const INV_METHOD_KEY: Record<CountMethod, string> = {
  stichtag: "invMethodStichtag",
  verlegt: "invMethodVerlegt",
  permanent: "invMethodPermanent",
};

export const INV_COUNT_STATUS_KEY: Record<CountStatus, string> = {
  counting: "invCountStCounting",
  review: "invCountStReview",
  closed: "invCountStClosed",
  annulled: "invCountStAnnulled",
};

export const INV_COUNT_STATUS_TONE: Record<CountStatus, string> = {
  counting: "bg-accent/15 text-accent",
  review: "bg-warning/10 text-warning",
  closed: "bg-success/10 text-success",
  annulled: "bg-muted text-muted-foreground",
};

export const INV_REASON_KEY: Record<DifferenceReason, string> = {
  consumption: "invReasonConsumption",
  booking_error: "invReasonBookingError",
  misplaced: "invReasonMisplaced",
  lost: "invReasonLost",
  stolen: "invReasonStolen",
  defect: "invReasonDefect",
  found_unbooked: "invReasonFoundUnbooked",
  other: "invReasonOther",
};

export const INV_LINE_STATE_KEY: Record<LineState, string> = {
  open: "invLineOpen",
  ok: "invLineOk",
  missing: "invLineMissing",
  still_missing: "invLineStillMissing",
  surplus: "invLineSurplus",
  moved: "invLineMoved",
  found: "invLineFound",
  recorded: "invLineRecorded",
  conflict: "invLineConflict",
  withdrawn: "invLineWithdrawn",
};

export const INV_LINE_STATE_TONE: Record<LineState, string> = {
  open: "bg-muted text-muted-foreground",
  ok: "bg-success/10 text-success",
  missing: "bg-danger/10 text-danger",
  still_missing: "bg-danger/10 text-danger",
  surplus: "bg-warning/10 text-warning",
  moved: "bg-warning/10 text-warning",
  found: "bg-success/10 text-success",
  recorded: "bg-accent/15 text-accent",
  conflict: "bg-danger/10 text-danger",
  withdrawn: "bg-muted text-muted-foreground",
};

/** Код `canClose` → тот же текст, что покажет отказ базы (explain-error). */
export const INV_CLOSE_CODE_KEY: Record<CloseCode, string> = {
  lines_open: "invErrLinesOpen",
  added_line_zero: "invErrAddedLineZero",
  reason_missing: "invErrReasonMissing",
  counter_signature_missing: "invErrCounterSignatureMissing",
  counter_signature_stale: "invErrCounterSignatureStale",
  leader_signature_missing: "invErrLeaderSignatureMissing",
};

/**
 * Места пересчёта словами (обзор, баннер открытого пересчёта): видимые подписи, затем
 * «и ещё N» за места, которых человек не видит (их подписи не раскрываем). Нечего
 * перечислять (старый пересчёт на всю локацию) — «вся локация».
 */
export function countScopeText(
  s: { labels: string[]; hidden: number },
  t: (key: string) => string,
  tf: (key: string, vars: Record<string, string | number>) => string,
): string {
  // «Вся локация» — только у старых пересчётов (до 240) с place_ids = null: у пересчёта фирмы список мест есть всегда.
  if (s.labels.length === 0) return s.hidden > 0 ? tf("invCountPlacesHidden", { n: s.hidden }) : t("invCountScopeAll");
  const list = s.labels.join(", ");
  return s.hidden > 0 ? `${list} ${tf("invCountMorePlaces", { n: s.hidden })}` : list;
}
