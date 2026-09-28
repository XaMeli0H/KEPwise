// src/components/marktzugang/tracker-card.tsx — карточка трекера на обзоре:
// свои счётчики у каждого списка (ТЗ § 2 — никакого общего процента). У BNetzA
// сверху — статус регистрации; штраф «до 500 000 €» — только здесь и только
// при отмеченном «не подавал» (R-F3).
import Link from "next/link";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import { listShortName, type RegistrationView, type Tracker } from "@/lib/marktzugang/trackers";
import { AppIcon } from "@/components/ui/app-icon";
import { COLOR_BADGE } from "./status";

const KIND_KEY = { law: "maKindLaw", cert: "maKindCert", contract: "maKindContract" } as const;

export function listKindKey(tracker: Pick<Tracker, "list">): string {
  if (tracker.list.is_statutory) return KIND_KEY.law;
  return tracker.list.client_code ? KIND_KEY.contract : KIND_KEY.cert;
}

const REG_KEY: Record<RegistrationView["status"], string> = {
  unknown: "maRegStUnknown",
  not_submitted: "maRegStNotSubmitted",
  submitted: "maRegStSubmitted",
  provisional: "maRegStProvisional",
  registered: "maRegStRegistered",
  rejected: "maRegStRejected",
};

export function registrationLabel(locale: Locale, status: RegistrationView["status"]): string {
  return t(locale, REG_KEY[status]);
}

/** «N / M»: сколько пунктов закрыто действующим документом из всех, что считаются. */
export function trackerProgress(tracker: Tracker): { done: number; total: number; color: "green" | "yellow" | "red" | "gray" } {
  const { counts } = tracker;
  const done = counts.green + counts.yellow;
  const total = done + counts.red + counts.gray;
  const color = counts.red > 0 ? "red" : counts.yellow > 0 ? "yellow" : total > 0 && done === total ? "green" : "gray";
  return { done, total, color };
}

const BAR: Record<"green" | "yellow" | "red" | "gray", string> = {
  green: "bg-success",
  yellow: "bg-warning",
  red: "bg-danger",
  gray: "bg-muted-foreground/50",
};

/**
 * Карточка-шаг на обзоре (макет владельца 28.09): номер шага, «N / M» и полоска
 * по СВОЕМУ списку — общего процента нет (ТЗ § 13). У BNetzA цвет шага задаёт
 * регистрация, штраф — только при отмеченном «не подавал».
 */
export function TrackerCard({
  tracker,
  step,
  registration,
  locale,
  lockedByBnetza,
  checks = 0,
}: {
  tracker: Tracker;
  /** Открытые проверки этапа 4 (warning/critical) по этому списку. */
  checks?: number;
  step: number;
  registration: RegistrationView | null;
  locale: Locale;
  /**
   * PQ-KEP: подача откроется после заявки в BNetzA (R-F1): `not_filed` — заявки
   * нет, `waiting` — подана, ждём, пока примут. Слова разные: «ждёт
   * подтверждения» у неподанной заявки — неправда (QA 29.09).
   */
  lockedByBnetza?: "not_filed" | null;
}) {
  const { counts } = tracker;
  const p = trackerProgress(tracker);
  const color = registration && registration.color === "red" ? "red" : p.color;
  const pct = p.total === 0 ? 0 : Math.round((p.done / p.total) * 100);
  const details: string[] = [];
  if (counts.red - counts.problem > 0) details.push(tFormat(locale, "maCardExpired", { count: counts.red - counts.problem }));
  if (counts.problem) details.push(tFormat(locale, "maCardProblem", { count: counts.problem }));
  if (checks > 0) details.push(tFormat(locale, "maCardChecks", { count: checks }));
  if (counts.yellow) details.push(tFormat(locale, "maCardExpiring", { count: counts.yellow }));
  if (counts.missing) details.push(tFormat(locale, "maCardMissing", { count: counts.missing }));
  if (counts.unconfirmed) details.push(tFormat(locale, "maCardUnconfirmed", { count: counts.unconfirmed }));
  if (counts.undetermined) details.push(tFormat(locale, "maCardUndetermined", { count: counts.undetermined }));
  return (
    <Link prefetch={false}
      href={`/marktzugang/lists/${tracker.list.code}`}
      className="flex items-center gap-3.5 rounded-2xl bg-card p-4 shadow-sm hover:bg-muted/40"
    >
      <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl text-base font-extrabold ${COLOR_BADGE[color]}`}>
        {step}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-center justify-between gap-2">
          <span className="text-base font-bold">{listShortName(tracker.list.code)}</span>
          <span className={`text-sm font-bold tabular-nums ${COLOR_BADGE[color].split(" ")[1]}`}>
            {p.done} / {p.total}
          </span>
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {t(locale, listKindKey(tracker))}
          {registration ? ` · ${registrationLabel(locale, registration.status)}` : ""}
          {registration?.until && registration.status === "provisional"
            ? ` ${t(locale, "maUntilShort")} ${formatDate(registration.until, null, locale)}`
            : ""}
        </span>
        {lockedByBnetza === "not_filed" && (
          <span className="text-xs text-muted-foreground">🔒 {t(locale, "maCardLockedNotFiled")}</span>
        )}
        <span className="h-1.5 overflow-hidden rounded-full bg-muted">
          <span className={`block h-1.5 rounded-full ${BAR[color]}`} style={{ width: `${pct}%` }} />
        </span>
        {details.length > 0 && <span className="text-xs text-muted-foreground">{details.join(" · ")}</span>}
        {tracker.refreshForCheck > 0 && (
          <span className="text-xs text-warning">{tFormat(locale, "maRefreshForCheck", { count: tracker.refreshForCheck })}</span>
        )}
        {registration?.showFine && <span className="text-xs font-medium text-danger">{t(locale, "maFineBanner")}</span>}
      </span>
      <AppIcon name="chevron" className="size-4 shrink-0 -rotate-90 text-muted-foreground" />
    </Link>
  );
}
