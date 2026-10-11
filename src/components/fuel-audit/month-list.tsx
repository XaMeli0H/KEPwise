// Строки списка месяцев аудита (спек § 4.2): название, статус словами, подстрока и кнопка
// «Продолжить» там, где от человека ждут действия (и он может его сделать: право записи). Вся строка — ссылка на экран месяца.
import Link from "next/link";
import { dateIn, formatDate, intlLocale } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import type { MonthView } from "@/lib/fuel-audit/month-server";
import type { MonthStatusKind } from "@/lib/fuel-audit/month";
import { monthTitle, needsAction, reopenReasonText, statusLabelKey } from "@/lib/fuel-audit/month-text";

/** Календарная дата «ГГГГ-ММ-ДД» — полдень UTC, чтобы пояс не сдвинул день. */
const day = (iso: string, locale: Locale) => formatDate(`${iso}T12:00:00Z`, "UTC", locale);

/** «12.09» — день и месяц события в поясе фирмы. */
const shortDay = (iso: string, tz: string, locale: Locale) =>
  new Intl.DateTimeFormat(intlLocale(locale), { day: "2-digit", month: "2-digit", timeZone: "UTC" }).format(
    new Date(`${dateIn(iso, tz)}T12:00:00Z`),
  );

/** Подстрока строки: что осталось, до какого числа возражение, кто проверил. */
export function monthSubline(v: MonthView, locale: Locale, tz: string, today: string): string {
  const parts: string[] = [];
  const left = v.summary.left;
  const objection = () => {
    if (!v.deadline) return;
    parts.push(tFormat(locale, v.deadline < today ? "fuelSubObjectionExpired" : "fuelSubObjection", { date: day(v.deadline, locale) }));
  };
  switch (v.status) {
    case "in_work":
      parts.push(tFormat(locale, "fuelSubLeft", { n: String(left) }));
      objection();
      break;
    case "waiting_invoice":
      if (left > 0) parts.push(tFormat(locale, "fuelSubLeft", { n: String(left) }));
      parts.push(t(locale, "fuelSubNoInvoice"));
      break;
    case "ready":
      parts.push(t(locale, "fuelSubAllDone"));
      objection();
      break;
    case "running":
      if (v.input.halves[0].hasInvoice) parts.push(t(locale, "fuelSubInvoice1"));
      break;
    case "reopened":
      if (left > 0) parts.push(tFormat(locale, "fuelSubLeft", { n: String(left) }));
      parts.push(
        v.reopenEvent
          ? `${reopenReasonText(locale, v.reopenEvent)} ${shortDay(v.reopenEvent.created_at, tz, locale)}`
          : reopenReasonText(locale, null),
      );
      break;
    case "closed": {
      const when = v.closedAt ? formatDate(v.closedAt, tz, locale) : "";
      const who = [v.closedBy, when].filter(Boolean).join(", ");
      if (who) parts.push(who);
      if (v.summary.lateSoft > 0) parts.push(tFormat(locale, "fuelSubLate", { n: String(v.summary.lateSoft) }));
      break;
    }
    default:
      break;
  }
  return parts.join(" · ");
}

const TONE: Record<MonthStatusKind, string> = {
  reopened: "text-warning",
  in_work: "text-accent",
  ready: "text-success",
  waiting_invoice: "text-warning",
  closed: "text-success",
  running: "text-muted-foreground",
  empty: "text-muted-foreground",
  before_start: "text-muted-foreground",
};

export function MonthList({
  views, locale, tz, today, canEdit,
}: {
  views: MonthView[]; locale: Locale; tz: string; today: string;
  /** «Продолжить» — приглашение работать: тому, кто только смотрит, её не показываем. */
  canEdit: boolean;
}) {
  return (
    <ul className="space-y-2">
      {views.map((v) => {
        const sub = monthSubline(v, locale, tz, today);
        const mark = v.status === "closed" ? (v.summary.lateSoft > 0 ? "" : " ✓") : v.status === "reopened" ? " ⚠" : "";
        return (
          <li key={v.month}>
            <Link
              href={`/fuel/audit/${v.month}`}
              prefetch={false}
              className="flex min-h-14 items-center gap-3 rounded-2xl bg-card px-4 py-3 shadow-sm transition-transform duration-100 active:scale-[0.99]"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold capitalize">{monthTitle(locale, v.month)}</span>
                <span className="block text-sm">
                  <span className={`font-medium ${TONE[v.status]}`}>
                    {t(locale, statusLabelKey(v.status))}
                    {mark}
                  </span>
                  {sub && <span className="text-muted-foreground"> · {sub}</span>}
                </span>
              </span>
              {canEdit && needsAction(v.status) && (
                <span className="shrink-0 rounded-full bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground">
                  {t(locale, "fuelListContinue")}
                </span>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
