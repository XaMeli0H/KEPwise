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
import { vehicleCaption } from "@/lib/fuel/vehicle-caption";
import { cardHandoverHref, findingText, ruleNameKey, type FindingRow, type SubjectLabels } from "@/lib/fuel-audit/findings-query";
import { depotLabel } from "@/lib/auth/active-org";
import type { BatchView, SubjectPlace, SubjectPlaces } from "@/lib/fuel-audit/finding-details-server";
import { buttonClasses } from "@/components/ui/button";
import { AppIcon } from "@/components/ui/app-icon";
import { fuelVehicleHref } from "@/lib/fuel/vehicle-link";
import { FindingActions } from "./finding-actions";
import { FindingDetails } from "./finding-details";
import { AssignmentUndo } from "./assignment-undo";

/** Переход в стиле «Проверено» / «Объяснено» (B2): вторичная кнопка с иконкой, не синяя ссылка. */
const LINK_BUTTON = buttonClasses("secondary", "px-3 text-xs");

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
  drivers,
  places,
  here,
  canOpenFleet,
  batches,
  empty,
}: {
  rows: FindingRow[];
  locale: Locale;
  /** Пояс организации: моменты показываем в нём, а не в поясе браузера. */
  tz: string;
  canEdit: boolean;
  labels: SubjectLabels;
  /** Машина → водитель периода (`vehicleDriverNames`): подпись «госномер · водитель». */
  drivers: Map<string, string>;
  /** В какой локации компании машина и карта находки (B2): ссылка — только в свою. */
  places: SubjectPlaces;
  /** Текущая локация человека (`session.organization.id`). */
  here: string;
  /** Пустит ли карточка автопарка: право «Автопарк» или «Мастерская» (vehicle-link.ts). */
  canOpenFleet: boolean;
  /** Пачки «Указать машину» по находкам — строка «Машина указана … · Отменить». */
  batches: Map<string, BatchView[]>;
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
  // Объект в другой локации компании: страница депо ответит отказом или «не найдено» —
  // вместо ссылки подпись, где он числится; остальное видно в «Подробнее».
  const elsewhere = (p: SubjectPlace | undefined) =>
    p && p.orgId !== here && p.place
      ? tFormat(locale, "auditInLocation", { name: depotLabel(p.place, t(locale, "depotHead")) })
      : null;

  return (
    <ul className="space-y-2">
      {rows.map((f) => {
        const severity = SEVERITY_STYLE[f.severity] ?? SEVERITY_STYLE.info;
        const statusKey = STATUS_KEY[f.status] ?? null;
        const text = findingText(f, fmt);
        const vehicle = f.vehicle_id ? labels.vehicles.get(f.vehicle_id) : undefined;
        const card = f.card_id ? labels.cards.get(f.card_id) : undefined;
        const vehiclePlace = f.vehicle_id ? places.vehicles.get(f.vehicle_id) : undefined;
        const cardPlace = f.card_id ? places.cards.get(f.card_id) : undefined;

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

            {/* Номер карты и период — подписью: по ним человек сводит экран со счётом. */}
            {(card || (f.period_from && f.period_to)) && (
              <p className="mt-1 flex flex-wrap gap-x-3 text-xs tabular-nums text-muted-foreground">
                {/* Только номер карты: метку убрали из продукта 21.09 (дублировала номер).
                    Номер — то, что печатает счёт провайдера. */}
                {card && <span>{card.card_number}</span>}
                {f.period_from && f.period_to && (
                  <span>
                    {fmt.date(f.period_from)} – {fmt.date(f.period_to)}
                  </span>
                )}
              </p>
            )}

            {/* Объект: по нему человек идёт чинить причину. Переходы — кнопками в одном ряду с
                «Подробнее» (B2): машина — в карточку автопарка (норму и бак заполняет он же,
                решение 41), карта — в её журнал передач, заправка — в строку выписки. */}
            {/* Ключ — с пачками: после «Отменить» раскрытый блок показывал бы снятую привязку,
                поэтому он перемонтируется (и закрывается) вместе со сменой пачек. */}
            <FindingDetails
              key={(batches.get(f.id) ?? []).map((b) => `${b.at}|${b.vehicleId}`).join(",")}
              findingId={f.id}
              tz={tz}
            >
              {/* Машина открывается всегда: своя локация и право «Автопарк» — в автопарк, иначе в
                  топливную карточку машины, которая читает машину любого депо (решение 2). */}
              {vehicle && f.vehicle_id && (
                <Link
                  prefetch={false}
                  href={fuelVehicleHref({ vehicleId: f.vehicle_id, vehicleOrgId: vehiclePlace?.orgId ?? null, hereOrgId: here, canOpenFleet })}
                  className={LINK_BUTTON}
                >
                  <AppIcon name="truck" className="size-4" />
                  {vehicleCaption(vehicle.plate_number, drivers.get(f.vehicle_id))}
                  {elsewhere(vehiclePlace) && <span className="font-normal text-muted-foreground"> · {elsewhere(vehiclePlace)}</span>}
                </Link>
              )}
              {/* Водитель в находке взят из журнала передач карты (fuel_card_handovers) — если
                  журнал отстаёт (карту передали в пятницу, запись сделали в понедельник), назван
                  не тот человек. Правка — только там, поэтому переход сразу в карточку карты с
                  журналом. Гейт тот же, что у самой карточки (`fuel: view`). */}
              {card && cardHandoverHref(f) &&
                (cardPlace?.orgId === here ? (
                  <Link prefetch={false} href={cardHandoverHref(f)!} className={LINK_BUTTON}>
                    <AppIcon name="card" className="size-4" />
                    {t(locale, "auditCardHandoverLink")}
                  </Link>
                ) : (
                  elsewhere(cardPlace) && (
                    <span className="text-xs text-muted-foreground">
                      {/* Номер карты уже стоит строкой выше — здесь только где её журнал. */}
                      {t(locale, "auditCardHandoverLink")}: {elsewhere(cardPlace)}
                    </span>
                  )
                ))}
              {f.transaction_id && (
                <Link prefetch={false} href={`/fuel/transactions/${f.transaction_id}`} className={LINK_BUTTON}>
                  <AppIcon name="fuel" className="size-4" />
                  {t(locale, "auditOpenTransaction")}
                </Link>
              )}
            </FindingDetails>

            {/* Пачки «Указать машину»: видны и у находки в «Больше не актуально» — туда A9
                уходит после привязки, и отмена должна быть там, где её ищут. */}
            {(batches.get(f.id) ?? []).map((b) => (
              <AssignmentUndo key={`${b.by}|${b.at}|${b.vehicleId}`} findingId={f.id} batch={b} canEdit={canEdit} />
            ))}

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
