// Список находок аудита: одна карточка — одно отклонение, названное словами и числами.
//
// Порядок чтения карточки задан вопросом экрана («что разбирать»): сверху важность и
// название правила, затем сама фраза с числами, затем объект (машина, карта, заправка) и
// период, и только потом кнопки разбора. Кода правила («A1») на экране нет нигде —
// ни в подписи, ни в ссылке (решения 24 и 35).
//
// Кто именно разобрал находку, здесь не показано намеренно: имя стоило бы отдельной
// выборки авторов на каждый список, а подпись и так лежит на строке в базе (status_by) —
// в споре смотрят туда, а не на экран.
import Link from "next/link";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate, formatDateTime, formatNumber } from "@/lib/i18n/datetime";
import { cardHandoverHref, findingText, ruleNameKey, type FindingRow, type SubjectLabels } from "@/lib/fuel-audit/findings-query";
import { FindingActions } from "./finding-actions";

const SEVERITY_STYLE: Record<string, { key: string; cls: string }> = {
  hard: { key: "auditSeverityHard", cls: "bg-danger/10 text-danger" },
  soft: { key: "auditSeveritySoft", cls: "bg-warning/15 text-warning" },
  info: { key: "auditSeverityInfo", cls: "bg-muted text-muted-foreground" },
};

/** Подпись статуса — те же слова, что на кнопках: «проверено» на карточке и в действии одно. */
const STATUS_KEY: Record<string, string | null> = {
  open: null,
  checked: "auditStatusChecked",
  explained: "auditStatusExplained",
};

export function FindingList({
  rows,
  locale,
  tz,
  canEdit,
  labels,
  empty,
}: {
  rows: FindingRow[];
  locale: Locale;
  /** Пояс организации: моменты показываем в нём, а не в поясе браузера. */
  tz: string;
  canEdit: boolean;
  labels: SubjectLabels;
  /** Текст пустого списка — у каждой вкладки он свой («ещё нет» ≠ «нет под фильтром»). */
  empty: string;
}) {
  if (rows.length === 0) {
    return <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{empty}</p>;
  }

  // Числа и даты фраза получает уже в локали пользователя: «12,4» и «20.09.2026»,
  // а не «12.4» и ISO-строка из базы.
  const fmt = {
    num: (value: number, digits = 0) => formatNumber(value, locale, digits),
    // Календарная дата: полдень UTC, иначе пояс сдвинет её на сутки.
    date: (iso: string) => (iso ? formatDate(`${iso.slice(0, 10)}T12:00:00Z`, tz, locale) : ""),
    dateTime: (iso: string) => (iso ? formatDateTime(iso, tz, locale) : ""),
    label: (key: string) => t(locale, key),
  };

  return (
    <ul className="space-y-2">
      {rows.map((f) => {
        const severity = SEVERITY_STYLE[f.severity] ?? SEVERITY_STYLE.info;
        const statusKey = STATUS_KEY[f.status] ?? null;
        const text = findingText(f, fmt);
        const vehicle = f.vehicle_id ? labels.vehicles.get(f.vehicle_id) : undefined;
        const card = f.card_id ? labels.cards.get(f.card_id) : undefined;

        return (
          <li key={f.id} className={`rounded-2xl bg-card p-4 shadow-sm ${f.resolved_gone ? "opacity-60" : ""}`}>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${severity.cls}`}>
                {t(locale, severity.key)}
              </span>
              {statusKey && (
                <span className="rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-medium text-success">
                  {t(locale, statusKey)}
                </span>
              )}
              {f.resolved_gone && (
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                  {t(locale, "auditGoneBadge")}
                </span>
              )}
            </div>

            <p className="mt-1.5 text-sm font-semibold">{t(locale, ruleNameKey(f))}</p>
            <p className="mt-0.5 text-sm leading-snug tabular-nums">{tFormat(locale, text.key, text.values)}</p>
            {text.extra && (
              <p className="mt-0.5 text-xs leading-snug tabular-nums text-muted-foreground">
                {tFormat(locale, text.extra.key, text.extra.values)}
              </p>
            )}

            {/* Объект: по нему человек идёт чинить причину. Машина — в карточку автопарка
                (норму и бак заполняет он же, решение 41), заправка — в строку выписки. */}
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
              {vehicle && (
                <Link prefetch={false} href={`/fleet/${f.vehicle_id}`} className="font-medium text-accent underline">
                  {vehicle.plate_number} · № {vehicle.fleet_number}
                </Link>
              )}
              {card && (
                <>
                  {/* Только номер карты: метку убрали из продукта 21.09 (дублировала
                      номер). Номер — то, что печатает счёт провайдера. */}
                  <span className="text-muted-foreground">{card.card_number}</span>
                  {/* Водитель в находке взят из журнала передач карты (fuel_card_handovers) —
                      если журнал отстаёт (карту передали в пятницу, запись сделали в
                      понедельник), назван не тот человек. Правка — только там, поэтому
                      ссылка сразу на карточку карты с журналом, а не на реестр. Гейт тот же,
                      что у самой карточки (`fuel: view`), поэтому здесь без проверки прав. */}
                  {cardHandoverHref(f) && (
                    <Link href={cardHandoverHref(f)!} className="font-medium text-accent underline">
                      {t(locale, "auditCardHandoverLink")}
                    </Link>
                  )}
                </>
              )}
              {f.transaction_id && (
                <Link prefetch={false} href={`/fuel/transactions/${f.transaction_id}`} className="font-medium text-accent underline">
                  {t(locale, "auditOpenTransaction")}
                </Link>
              )}
              {f.period_from && f.period_to && (
                <span className="tabular-nums text-muted-foreground">
                  {fmt.date(f.period_from)} – {fmt.date(f.period_to)}
                </span>
              )}
            </div>

            {f.note && <p className="mt-2 rounded-xl bg-muted p-2 text-xs leading-snug break-words">{f.note}</p>}
            {f.status_at && f.status !== "open" && (
              <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                {tFormat(locale, "auditReviewedAt", { date: fmt.dateTime(f.status_at) })}
              </p>
            )}

            {/* Право «просмотр» видит находку и разбор, но не кнопки: кнопка, которая
                откажет, — обещание, которого экран не держит. */}
            {canEdit && <FindingActions id={f.id} status={f.status} note={f.note} />}
          </li>
        );
      })}
    </ul>
  );
}
