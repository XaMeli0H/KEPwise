// Список находок аудита: одна карточка — одно отклонение, названное словами и числами.
//
// Порядок чтения карточки задан вопросом экрана («что разбирать»): сверху важность и
// название правила, затем сама фраза с числами, затем объект (машина, карта, заправка) и
// период, и только потом кнопки решения. Кода правила («A1») на экране нет нигде —
// ни в подписи, ни в ссылке (решения 24 и 35).
//
// С решением карточка подписана «кто, когда» (спек 2026-10-11, § 4.3). Имена читает
// страница одним запросом на список; человека, которого в команде уже нет, называем
// «бывший сотрудник» — журнал живёт 10 лет, и пустая подпись в нём хуже нейтральной.
import Link from "next/link";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate, formatDateTime, formatNumber, weekdayShortName } from "@/lib/i18n/datetime";
import { vehicleCaption } from "@/lib/fuel/vehicle-caption";
import { cardHandoverHref, findingText, ruleNameKey, secondLine, type FindingRow, type SubjectLabels } from "@/lib/fuel-audit/findings-query";
import { depotLabel } from "@/lib/auth/active-org";
import type { BatchView, SubjectPlace, SubjectPlaces } from "@/lib/fuel-audit/finding-details-server";
import type { BlockOwner } from "@/lib/fuel-audit/person-blocks";
import type { FlexNormLink } from "@/lib/tours/flex-norm-link";
import { buttonClasses } from "@/components/ui/button";
import { AppIcon } from "@/components/ui/app-icon";
import { DashLink } from "@/components/dashboard/dash-link";
import { normalizeStatus, type FindingVerdict } from "@/lib/fuel-audit/month";
import { noteRequirement } from "@/lib/fuel-audit/note-required";
import { snapshotDelta, type SnapshotField } from "@/lib/fuel-audit/verdict-snapshot";
import { kmSpanView, type KmSpanView } from "@/lib/fuel-audit/km-span";
import { FindingActions } from "./finding-actions";
import { FindingDetails } from "./finding-details";
import { AssignmentUndo } from "./assignment-undo";

/** Переход рядом с «Подробнее» (B2): вторичная кнопка с иконкой, не синяя ссылка. */
const LINK_BUTTON = buttonClasses("secondary", "px-3 text-xs");

const SEVERITY_STYLE: Record<string, { key: string; cls: string }> = {
  hard: { key: "auditSeverityHard", cls: "bg-danger/10 text-danger" },
  soft: { key: "auditSeveritySoft", cls: "bg-warning/15 text-warning" },
  info: { key: "auditSeverityInfo", cls: "bg-muted text-muted-foreground" },
};

/** Слова решения — те же, что на кнопках: «в порядке» на карточке и в действии одно. */
const VERDICT_KEY: Record<Exclude<FindingVerdict, "open">, string> = {
  ok: "fuelVerdictOk",
  wrong_vehicle: "fuelVerdictWrongVehicle",
  violation: "fuelVerdictViolation",
};

/** Что выросло после решения — своей фразой: «заправок было 1, стало 6». */
const SNAPSHOT_KEY: Record<SnapshotField, string> = {
  count: "fuelSnapChangedCount",
  liters: "fuelSnapChangedLiters",
  consumption: "fuelSnapChangedConsumption",
  km: "fuelSnapChangedKm",
};

type Snapshot = Record<string, string | number>;

/**
 * Решение погасло, потому что находка выросла (§ 3.6): пересчёт вернул её в «открыто» и
 * положил в `details` прежний снимок (`prev_decided`) и прежнее решение (`prev_status`).
 * Возвращает строку для карточки или null, если следа нет.
 */
function lapsedLine(f: FindingRow, locale: Locale, num: (value: number, digits?: number) => string): string | null {
  const details = f.details as unknown as Record<string, unknown>;
  const prevStatus = typeof details.prev_status === "string" ? details.prev_status : null;
  const prevDecided = details.prev_decided && typeof details.prev_decided === "object" ? (details.prev_decided as Snapshot) : null;
  if (!prevStatus && !prevDecided) return null;
  const delta = snapshotDelta(prevDecided, f.details);
  const digits = delta && (delta.field === "liters" || delta.field === "consumption") ? 1 : 0;
  const changed = delta
    ? tFormat(locale, SNAPSHOT_KEY[delta.field], { was: num(delta.was, digits), now: num(delta.now, digits) })
    : t(locale, "fuelSnapChangedGeneric");
  const verdict = prevStatus ? normalizeStatus(prevStatus as FindingRow["status"]) : "open";
  const known = verdict === "ok" || verdict === "wrong_vehicle" || verdict === "violation";
  return known ? `${changed} ${tFormat(locale, "fuelSnapPrev", { verdict: t(locale, VERDICT_KEY[verdict]) })}` : changed;
}

/** Всё, что списку нужно кроме самих строк: одно и то же у шага «Привязка» и шага «Находки». */
export type FindingListShared = {
  locale: Locale;
  /** Пояс организации: моменты показываем в нём, а не в поясе браузера. */
  tz: string;
  /** Показывать ли кнопки решения и отмену привязки: кнопка, которая откажет, — пустое обещание. */
  canEdit: boolean;
  /** Можно ли менять привязку заправки («Указать машину», «Не та машина», «Отменить»): в закрытом месяце — нет. */
  canRebind?: boolean;
  /** Месяц только на чтение (до начала аудита): в «Подробнее» нет и «Указать машину». */
  readOnly?: boolean;
  labels: SubjectLabels;
  /** Машина → имя водителя периода (`vehiclePeriodDrivers`): подпись «госномер · водитель». */
  drivers: Map<string, string>;
  /** В какой локации компании машина и карта находки (B2): ссылка — только в свою. */
  places: SubjectPlaces;
  /** Текущая локация человека (`session.organization.id`). */
  here: string;
  /**
   * Локации, чьи карточки топливных карт человек открывает (вся фирма, 05.11: в
   * «Hauptstandort» — все депо с правом «Топливо»). Нет — только `here`.
   */
  cardOrgs?: readonly string[];
  /** Машина → адрес карточки автопарка или null, если человек её не откроет (`vehicleHref`). */
  vehicleLinks: Map<string, string | null>;
  /** Пачки «Указать машину» по находкам — строка «Машина указана … · Отменить». */
  batches: Map<string, BatchView[]>;
  /** Имена тех, кто выносил решения (только члены команды компании). */
  names: Map<string, string>;
  /**
   * Находка → чей это блок (`findingOwners`): по нему шаг «Находки» собирает замечания
   * одного человека вместе. Не задано — список плоский, как на шаге «Привязка».
   */
  owners?: ReadonlyMap<string, BlockOwner>;
  /** Может ли человек поменять норму курьеров без тура: только ему карточка пишет, где её менять. */
  canEditFlexNorm?: boolean;
  /** Машина → куда ведёт «норму меняют…»: «Туры» локации машины (`flexNormLink`). */
  flexNormLinks?: ReadonlyMap<string, FlexNormLink>;
};

export function FindingList({
  rows,
  locale,
  tz,
  canEdit,
  canRebind = true,
  readOnly = false,
  labels,
  drivers,
  places,
  here,
  cardOrgs,
  vehicleLinks,
  batches,
  names,
  canEditFlexNorm = false,
  flexNormLinks,
  empty,
  blockPerson = null,
}: FindingListShared & {
  rows: FindingRow[];
  /** Текст пустого списка; null — пустой список не рисуется вовсе. */
  empty: string | null;
  /**
   * Имя человека, в чьём блоке стоит список. Водителя машины с тем же именем у госномера
   * не повторяем: он уже в заголовке блока. Имя остаётся, когда машина за ДРУГИМ
   * человеком — это как раз случай смены машин, ради которого подпись и нужна.
   */
  blockPerson?: string | null;
}) {
  if (rows.length === 0) {
    return empty === null ? null : <p className="rounded-xl bg-muted/60 p-3 text-sm text-muted-foreground">{empty}</p>;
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
        const verdict = normalizeStatus(f.status);
        const statusKey = verdict === "open" ? null : VERDICT_KEY[verdict];
        const lapsed = verdict === "open" ? lapsedLine(f, locale, fmt.num) : null;
        // Подпись — только у решения человека: у находки, которую вернул пересчёт, `status_by` пуст.
        const signer = f.status_by ? (names.get(f.status_by) ?? t(locale, "fuelFormerEmployee")) : null;
        const vehicleLink = f.vehicle_id ? (vehicleLinks.get(f.vehicle_id) ?? null) : null;
        const text = findingText(f, fmt);
        const vehicle = f.vehicle_id ? labels.vehicles.get(f.vehicle_id) : undefined;
        const card = f.card_id ? labels.cards.get(f.card_id) : undefined;
        const vehiclePlace = f.vehicle_id ? places.vehicles.get(f.vehicle_id) : undefined;
        // Норма — у локации машины: ссылка ведёт в её «Туры», чужую локацию называем словами.
        const flexLink = f.vehicle_id ? flexNormLinks?.get(f.vehicle_id) : undefined;
        // Месячный пробег (K) — по шагам и полоской дней (решение №627); строку-пояснение
        // тогда заменяют три строки ниже, а норма FLEX остаётся во второй строке.
        const kmView = kmSpanView(f, fmt);
        const second = secondLine(kmView ? { ...text, extra: undefined } : text, {
          canEditFlexNorm,
          flexWhere: flexLink && {
            href: flexLink.href,
            place: flexLink.elsewhere && vehiclePlace?.place ? depotLabel(vehiclePlace.place, t(locale, "depotHead")) : null,
          },
        });
        const driverName = f.vehicle_id ? drivers.get(f.vehicle_id) : undefined;
        const vehicleText = vehicle ? vehicleCaption(vehicle.plate_number, blockPerson && driverName === blockPerson ? null : driverName) : "";
        const cardPlace = f.card_id ? places.cards.get(f.card_id) : undefined;

        return (
          <li key={f.id} className={`rounded-xl border border-border p-3 ${f.resolved_gone ? "opacity-60" : ""}`}>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${severity.cls}`}>
                {t(locale, severity.key)}
              </span>
              {statusKey && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    verdict === "violation" ? "bg-danger/10 text-danger" : "bg-success/15 text-success"
                  }`}
                >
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
            {second.length > 0 && (
              <p className="mt-0.5 text-xs leading-snug tabular-nums text-muted-foreground">
                {second.map((part, i) => {
                  const label = tFormat(locale, part.key, part.values);
                  return (
                    <span key={part.key}>
                      {i > 0 && " · "}
                      {/* DashLink: вход в другую локацию (`/locations/open`) он рисует обычной <a> —
                          GET с побочным эффектом нельзя предзагружать; свою локацию — <Link>. */}
                      {part.link ? (
                        <DashLink href={part.link.href} className="underline underline-offset-2 hover:text-foreground">{label}</DashLink>
                      ) : (
                        label
                      )}
                    </span>
                  );
                })}
              </p>
            )}

            {kmView && <KmSpan view={kmView} locale={locale} date={fmt.date} />}

            {lapsed && (
              <p className="mt-1.5 rounded-xl bg-warning/10 px-2.5 py-1.5 text-xs leading-snug tabular-nums text-warning">{lapsed}</p>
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
              // В закрытом месяце привязку не меняют — «Указать машину» в «Подробнее» нет.
              readOnly={readOnly || !canRebind}
            >
              {/* Номер машины — ссылка, только если человек её откроет: право «Автопарк» или
                  «Мастерская» и машина его локации (§ 4.1). Иначе номер — просто текст. */}
              {vehicle && f.vehicle_id &&
                (vehicleLink ? (
                  <Link prefetch={false} href={vehicleLink} className={LINK_BUTTON}>
                    <AppIcon name="truck" className="size-4" />
                    {vehicleText}
                  </Link>
                ) : (
                  <span className="inline-flex min-h-11 items-center gap-2 px-1 text-xs font-medium">
                    <AppIcon name="truck" className="size-4 text-muted-foreground" />
                    {vehicleText}
                    {elsewhere(vehiclePlace) && <span className="font-normal text-muted-foreground"> · {elsewhere(vehiclePlace)}</span>}
                  </span>
                ))}
              {/* Водитель в находке взят из журнала передач карты (fuel_card_handovers) — если
                  журнал отстаёт (карту передали в пятницу, запись сделали в понедельник), назван
                  не тот человек. Правка — только там, поэтому переход сразу в карточку карты с
                  журналом. Гейт тот же, что у самой карточки (`fuel: view`). */}
              {card && cardHandoverHref(f) &&
                (cardPlace?.orgId === here || (cardPlace && cardOrgs?.includes(cardPlace.orgId)) ? (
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
              <AssignmentUndo key={`${b.by}|${b.at}|${b.vehicleId}`} findingId={f.id} batch={b} canEdit={canEdit && canRebind} />
            ))}

            {f.note && <p className="mt-2 rounded-xl bg-muted p-2 text-xs leading-snug break-words">{f.note}</p>}
            {f.status_at && verdict !== "open" && (
              <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                {signer
                  ? tFormat(locale, "fuelVerdictSigned", { who: signer, date: fmt.dateTime(f.status_at) })
                  : fmt.dateTime(f.status_at)}
              </p>
            )}

            {/* Право «просмотр» видит находку и решение, но не кнопки: кнопка, которая
                откажет, — обещание, которого экран не держит. У находки, которая больше не
                срабатывает, решать нечего. */}
            {canEdit && !f.resolved_gone && (
              <FindingActions
                id={f.id}
                status={verdict}
                note={f.note}
                noteRequired={noteRequirement(f)}
                transactionId={f.subject_kind === "transaction" ? f.transaction_id : null}
                canRebind={canRebind}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

type KmDay = KmSpanView["strip"][number];

// Цвет — что было в этот день (10.12, после «по цветам ничего не понятно»): синий — снимали
// одометр, зелёный — рабочий день с планом, жёлтый — рабочий день без плана, серый —
// выходной, штриховка — машина в ремонте, пунктир — день вне отрезка, в расчёт не входит.
const REPAIR_BG = "bg-[repeating-linear-gradient(135deg,var(--color-muted)_0_4px,transparent_4px_8px)]";
const DAY_CLS = (d: KmDay) =>
  d.reading ? "bg-accent font-semibold text-accent-foreground"
  : d.gap ? "bg-warning/60 font-semibold text-foreground"
  : d.repair ? `${REPAIR_BG} border border-border text-foreground`
  : d.off ? "bg-muted text-muted-foreground"
  : d.inSpan ? "bg-success/40 text-foreground"
  : "border border-dashed border-border text-muted-foreground";


/**
 * Пробег за месяц по шагам: показания → план → факт, и под ними календарь по неделям
 * (решение №627; 09.12 полоска без чисел оказалась непонятной — теперь в клетке число,
 * у первого дня месяца — его название; цвета — у `DAY_CLS`).
 */
export function KmSpan({ view, locale, date }: { view: KmSpanView; locale: Locale; date: (iso: string) => string }) {
  const month = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" });
  const lead = view.strip[0]?.weekday ?? 0;
  const cell = "flex h-8 w-9 flex-col items-center justify-center rounded leading-none";
  return (
    <div className="mt-1.5 space-y-0.5 text-xs leading-snug tabular-nums text-muted-foreground">
      {view.lines.map((line) => (
        <p key={line.key}>{tFormat(locale, line.key, line.values)}</p>
      ))}
      <div className="grid w-max grid-cols-7 gap-0.5 pt-1.5 text-[11px]">
        {Array.from({ length: 7 }, (_, i) => (
          <span key={`h${i}`} className="text-center text-[10px] text-muted-foreground">
            {weekdayShortName((i + 1) % 7, locale)}
          </span>
        ))}
        {Array.from({ length: lead }, (_, i) => <span key={`e${i}`} />)}
        {view.strip.map((d, i) => {
          const at = new Date(`${d.day}T12:00:00Z`);
          const showMonth = i === 0 || d.day.endsWith("-01");
          return (
            <span
              key={d.day}
              title={date(d.day)}
              className={`${cell} ${DAY_CLS(d)}`}
            >
              <span>{at.getUTCDate()}</span>
              {showMonth && <span className="text-[9px]">{month.format(at)}</span>}
            </span>
          );
        })}
      </div>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1">
        <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded bg-accent" />{t(locale, "auditKmLegendReading")}</span>
        <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded bg-success/40" />{t(locale, "auditKmLegendSpan")}</span>
        <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded bg-warning/60" />{t(locale, "auditKmLegendGap")}</span>
        <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded bg-muted" />{t(locale, "auditKmLegendOff")}</span>
        {view.strip.some((d) => d.repair) && (
          <span className="inline-flex items-center gap-1"><span className={`h-3 w-3 rounded border border-border ${REPAIR_BG}`} />{t(locale, "auditKmLegendRepair")}</span>
        )}
        <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded border border-dashed border-border" />{t(locale, "auditKmLegendOut")}</span>
      </p>
    </div>
  );
}
