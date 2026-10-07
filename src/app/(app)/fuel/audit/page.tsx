// Экран «Аудит» (спек § 7, экран 2): период → что разбирать → чем это объясняется.
//
// Первый вопрос экрана — «что разбирать» (§ 8), поэтому крупным числом стоят новые
// находки, а рядом — сколько из них жёстких. Код правила («A1», «P», «N») на экране не
// печатается нигде: ни в карточке, ни в чипе фильтра, ни в адресе (решения 24 и 35).
//
// ЭКРАН НИЧЕГО НЕ ПИШЕТ (решение 26). Находки считает сервер по событиям и кнопка
// «Пересчитать аудит»; открытие страницы — только чтение. Поэтому у права «просмотр» и у
// организации в режиме чтения этот экран работает целиком, без молчаливых отказов.
//
// Отдельная вкладка «Настройка» (решение 34) держит находки «бак не задан» и «нет цены»:
// это не отклонения, а незаполненные данные, и в общем списке они числом хоронят
// настоящее. Там же — блок «Почему расхода ещё нет» (решение 37): первый месяц без этих
// чисел читается как «отклонений нет», хотя считать ещё нечем.
import Link from "next/link";
import { ACTION_ROW, actionChipClasses } from "@/components/ui/action-chip";
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate, todayIn } from "@/lib/i18n/datetime";
import {
  nextPeriod,
  periodFromSearch,
  previousPeriod,
  resolvePeriod,
  type PeriodPreset,
} from "@/lib/fuel-audit/period";
import {
  auditHref,
  auditKpi,
  buildRating,
  getAuditSettings,
  getConsumptionGaps,
  getFindings,
  getRepeatKeys,
  getSubjectLabels,
  matchesTab,
  parseKind,
  parseTab,
  ruleNameKey,
  sortFindings,
  AUDIT_TABS,
  type AuditTab,
} from "@/lib/fuel-audit/findings-query";
import { getResolutionRows } from "@/lib/fuel-audit/query";
import { auditReadiness, isUnassignedFinding, ODOMETER_WALKAROUND_HREF } from "@/lib/fuel-audit/readiness";
import { vehicleDriverNames } from "@/lib/fuel-audit/vehicle-drivers-server";
import { VehicleRow } from "@/components/fuel-audit/vehicle-row";
import { FindingList } from "@/components/fuel-audit/finding-list";
import { fuelVehicleHref } from "@/lib/fuel/vehicle-link";
import { AuditReadinessGate } from "@/components/fuel-audit/readiness-gate";
import { AuditRecomputeButton } from "@/components/fuel-audit/audit-recompute";
import { ScrollKeeper } from "@/components/layout/scroll-keeper";
import { fuelOrgId } from "@/lib/fuel-audit/fuel-org";
import { companySubjectPlaces, loadAuditBatches } from "@/lib/fuel-audit/finding-details-server";

const PRESETS: { preset: PeriodPreset; key: string }[] = [
  { preset: "invoice_1_15", key: "fuelPeriodInvoice1" },
  { preset: "invoice_16_end", key: "fuelPeriodInvoice2" },
  { preset: "month", key: "fuelPeriodMonth" },
  { preset: "quarter", key: "fuelPeriodQuarter" },
  { preset: "year", key: "fuelPeriodYear" },
];

const TAB_KEY: Record<AuditTab, string> = {
  open: "auditTabOpen",
  checked: "auditTabChecked",
  explained: "auditTabExplained",
  setup: "auditTabSetup",
  gone: "auditTabGone",
};

export default async function FuelAuditPage({
  searchParams,
}: {
  searchParams: Promise<{ preset?: string; anchor?: string; from?: string; to?: string; tab?: string; kind?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const orgId = session.organization.id;
  // Локация, где человек сейчас: ссылки в автопарк и в карточку карты — только на её объекты
  // (B2). Не путать с владельцем данных топлива (`fuelOrgId`) — тот общий на фирму.
  const here = session.organization.id;
  // Гард карточки автопарка: «Автопарк» или «Мастерская» (vehicle-link.ts).
  const canOpenFleet = isAdmin(session) || hasModuleAccess(session, "fleet") || hasModuleAccess(session, "maintenance");
  const canEdit = canEditModule(session, "fuel");
  const sp = await searchParams;
  // «Сегодня» — в поясе организации: в UTC до двух ночи по Берлину это вчера, и период
  // по умолчанию оказался бы прошлой половиной месяца.
  const period = periodFromSearch(sp, todayIn(tz));
  const tab = parseTab(sp.tab);
  const kind = parseKind(sp.kind);

  // Одна волна: запросы друг от друга не зависят, а ступенями экран ждал бы вчетверо дольше.
  // Находки, настройки и заправки — общие на фирму (спек 2026-10-06): под головной
  // организацией, из какой бы локации ни открыли экран.
  const fuelOrg = fuelOrgId(session);
  const [allFindings, { settings }, gaps, repeats, resolutions] = await Promise.all([
    getFindings(fuelOrg, period),
    getAuditSettings(fuelOrg),
    getConsumptionGaps(orgId, tz, period),
    // Бонус повторяемости рейтинга: то же правило по тому же объекту в прошлом периоде.
    getRepeatKeys(fuelOrg, previousPeriod(period)),
    getResolutionRows(fuelOrg, period),
  ]);

  // Можно ли вообще разбирать этот период (§ «готовность», решение владельца 21.09).
  const readiness = auditReadiness({
    transactions: resolutions,
    vehicles: gaps.vehicles,
    noSecondPoint: gaps.noSecondPoint,
  });

  // ЕДИНСТВЕННОЕ место подавления, и только показа. Пока период не разобрать, находки
  // класса «заправки без привязки» (одна на карту) не перечисляем по одной: они все про
  // одно — справочники пусты, — и рамка выше говорит это один раз, с числами и ссылками.
  // Из базы при этом не пропадает ничего: движок их посчитал и записал, пересчёт их не
  // трогает, статус и история на месте. Закрылись пробелы — период перестаёт быть
  // blocked, и те же строки появляются в списке сами, со своим «впервые замечено».
  // Фильтр стоит ДО KPI, вкладок, чипов и рейтинга нарочно: иначе счётчик обещал бы
  // работу, которой в списке нет, и экран противоречил бы сам себе.
  const findings = readiness.state === "blocked" ? allFindings.filter((f) => !isUnassignedFinding(f)) : allFindings;

  const vehicleIds = findings.map((f) => f.vehicle_id).filter((id): id is string => Boolean(id));
  const cardIds = findings.map((f) => f.card_id).filter((id): id is string => Boolean(id));
  // Вторая волна — всё, что зависит только от списка находок: подписи, где числятся машины и
  // карты (B2: ссылка — только в свою локацию) и пачки «Указать машину» (строка отмены).
  // Подпись машины — госномер и водитель периода, без номера по программе (07.10).
  const [labels, places, batches, drivers] = await Promise.all([
    getSubjectLabels(orgId, vehicleIds, cardIds),
    companySubjectPlaces(session, vehicleIds, cardIds),
    loadAuditBatches(session, findings),
    vehicleDriverNames(session, vehicleIds, period, tz),
  ]);

  const kpi = auditKpi(findings);
  const inTab = findings.filter((f) => matchesTab(f, tab));
  const visible = sortFindings(kind ? inTab.filter((f) => ruleNameKey(f) === kind) : inTab);
  const rating = buildRating(findings, settings.ruleWeights, repeats);

  // Чипы видов отклонения: только те, за которыми на этой вкладке есть строки. Пустой чип
  // обещает то, чего нет, а название берётся из словаря — код правила в фильтр не попадает.
  const kinds = new Map<string, number>();
  for (const f of inTab) kinds.set(ruleNameKey(f), (kinds.get(ruleNameKey(f)) ?? 0) + 1);

  // Земля не задана — правило «заправка в праздник» МОЛЧИТ (решение 37). Об этом на экране
  // сказано прямо: иначе молчание читается как «в праздники никто не заправлялся».
  const federalState = session.organization.federal_state ?? session.company?.federal_state ?? null;
  // Блок «почему расхода ещё нет» нужен там, где молчание можно принять за порядок:
  // на вкладке «Настройка» и на пустом списке открытых.
  const showWhy = tab === "setup" || (tab === "open" && visible.length === 0);

  const day = (iso: string) => formatDate(`${iso}T12:00:00Z`, tz, locale);
  const chipClass = (active: boolean) =>
    `shrink-0 rounded-full border px-3 py-1 text-xs font-medium ${
      active ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-muted-foreground"
    }`;
  const arrow = "flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground";

  const emptyText =
    kind ? t(locale, "nothingFound")
      : tab === "setup" ? t(locale, "auditEmptySetup")
      : tab === "open" ? t(locale, "auditEmptyOpen")
      : t(locale, "auditEmptyTab");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold">{t(locale, "auditTitle")}</h1>
          <p className="mt-1 text-sm leading-snug text-muted-foreground">{t(locale, "auditHint")}</p>
        </div>
        {/* Пересчёт — только праву записи: кнопка, которая откажет, хуже её отсутствия. */}
        {canEdit && <AuditRecomputeButton />}
      </div>

      {/* Период — обычные ссылки: работает без JS, ссылкой делятся, «назад» возвращает туда же. */}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <Link replace href={auditHref(previousPeriod(period), tab, kind)} aria-label={t(locale, "fuelPeriodPrev")} className={arrow} scroll={false}>
            ‹
          </Link>
          <p className="min-w-0 flex-1 text-center text-sm font-medium tabular-nums">
            {day(period.from)} – {day(period.to)}
          </p>
          <Link replace href={auditHref(nextPeriod(period), tab, kind)} aria-label={t(locale, "fuelPeriodNext")} className={arrow} scroll={false}>
            ›
          </Link>
        </div>
        <nav className="flex flex-wrap gap-1.5" aria-label={t(locale, "fuelFilters")}>
          {PRESETS.map(({ preset, key }) => (
            <Link replace
              key={preset}
              href={auditHref(resolvePeriod(preset, period.from), tab, kind)}
              scroll={false}
              aria-current={period.preset === preset ? "page" : undefined}
              className={chipClass(period.preset === preset)}
            >
              {t(locale, key)}
            </Link>
          ))}
        </nav>
      </div>

      {/* Готовность — над всем разбором: «можно ли этот период разбирать» идёт раньше
          вопроса «что разбирать». Ссылки внутри — только тем, кто этим правом и закрывает
          пробел: реестр карт и передачи гардит «Топливо», закрепление машины — «Кадры»
          или «Автопарк», показание одометра снимают на обходе машины — «Обходы» или
          «Автопарк». */}
      <AuditReadinessGate
        readiness={readiness}
        locale={locale}
        from={day(period.from)}
        to={day(period.to)}
        canFixFuel={canEdit}
        canFixEmployee={canEditModule(session, "hr") || canEditModule(session, "fleet")}
        canFixWalkaround={canEditModule(session, "inspection") || canEditModule(session, "fleet")}
      />

      <section className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl bg-card p-3 text-center shadow-sm">
          <p className="text-2xl font-semibold tabular-nums">{kpi.fresh}</p>
          <p className="text-xs leading-snug text-muted-foreground">{t(locale, "auditKpiNew")}</p>
        </div>
        <div className="rounded-2xl bg-card p-3 text-center shadow-sm">
          <p className={`text-2xl font-semibold tabular-nums ${kpi.hard ? "text-danger" : ""}`}>{kpi.hard}</p>
          <p className="text-xs leading-snug text-muted-foreground">{t(locale, "auditKpiHard")}</p>
        </div>
        <div className="rounded-2xl bg-card p-3 text-center shadow-sm">
          <p className="text-2xl font-semibold tabular-nums">{kpi.reviewed}</p>
          <p className="text-xs leading-snug text-muted-foreground">{t(locale, "auditKpiReviewed")}</p>
        </div>
      </section>

      <nav className="flex flex-wrap gap-1.5" aria-label={t(locale, "status")}>
        {AUDIT_TABS.map((value) => {
          const count = findings.filter((f) => matchesTab(f, value)).length;
          return (
            <Link replace
              key={value}
              href={auditHref(period, value)}
              scroll={false}
              aria-current={tab === value ? "page" : undefined}
              className={chipClass(tab === value)}
            >
              {t(locale, TAB_KEY[value])}
              {count > 0 && <span className="ml-1 tabular-nums">{count}</span>}
            </Link>
          );
        })}
      </nav>

      {kinds.size > 1 && (
        <nav className="flex flex-wrap gap-1.5" aria-label={t(locale, "auditFilterKind")}>
          <Link replace href={auditHref(period, tab)} scroll={false} className={chipClass(kind === null)}>
            {t(locale, "all")}
          </Link>
          {[...kinds.entries()].map(([key, count]) => (
            <Link replace key={key} href={auditHref(period, tab, key)} scroll={false} className={chipClass(kind === key)}>
              {t(locale, key)}
              <span className="ml-1 tabular-nums">{count}</span>
            </Link>
          ))}
        </nav>
      )}

      <FindingList
        rows={visible}
        locale={locale}
        tz={tz}
        canEdit={canEdit}
        labels={labels}
        drivers={drivers}
        places={places}
        here={here}
        canOpenFleet={canOpenFleet}
        batches={batches}
        empty={emptyText}
      />
      {/* «Назад» с карточки заправки, карты или машины возвращает на то же место списка (B4):
          экран стримится, и браузер сам прокрутку не восстанавливает. */}
      <ScrollKeeper />

      {showWhy && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <h2 className="text-sm font-semibold">{t(locale, "auditWhyTitle")}</h2>
          {gaps.vehicles === 0 ? (
            <p className="mt-1 text-sm text-muted-foreground">{t(locale, "noVehicles")}</p>
          ) : (
            <ul className="mt-2 space-y-1 text-sm leading-snug tabular-nums">
              <li>{tFormat(locale, "auditWhyNoSecondPoint", { n: String(gaps.noSecondPoint), m: String(gaps.vehicles) })}</li>
              <li>{tFormat(locale, "auditWhyNoNorm", { n: String(gaps.noNorm), m: String(gaps.vehicles) })}</li>
              <li>{tFormat(locale, "auditWhyNoTank", { n: String(gaps.noTank), m: String(gaps.vehicles) })}</li>
            </ul>
          )}
          {/* Земля задаётся в локациях компании: без неё календарь праздников пуст, и
              правило молчит — об этом честнее сказать со ссылкой, чем оставить молчание. */}
          {!federalState && (
            <p className="mt-2 text-xs leading-snug text-warning">
              {t(locale, "auditWhyHolidays")}
              <span className={ACTION_ROW}>
                <Link href="/settings/depots" className={actionChipClasses()}>
                  {t(locale, "auditWhyOpenDepots")} ›
                </Link>
              </span>
            </p>
          )}
          <p className="mt-2 text-xs leading-snug text-muted-foreground">
            {t(locale, "auditWhyFixHint")}
            {/* Ссылка — только тому, у кого есть право на обходы: /inspection гардит
                «Обходы» или «Автопарк», и человеку с одним «Топливом» ссылка отдала бы
                редирект на его домашний раздел вместо экрана. */}
            {(canEditModule(session, "inspection") || canEditModule(session, "fleet")) && (
              <span className={ACTION_ROW}>
                <Link href={ODOMETER_WALKAROUND_HREF} className={actionChipClasses()}>
                  {t(locale, "auditWhyOpenOdometer")} ›
                </Link>
              </span>
            )}
          </p>
        </section>
      )}

      {(rating.vehicles.length > 0 || rating.cards.length > 0) && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <h2 className="text-sm font-semibold">{t(locale, "auditRatingTitle")}</h2>
          <p className="mt-1 text-xs leading-snug text-muted-foreground">{t(locale, "auditRatingHint")}</p>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            {rating.vehicles.length > 0 && (
              <div>
                <h3 className="text-xs font-medium text-muted-foreground">{t(locale, "auditRatingVehicles")}</h3>
                <ul className="mt-1 divide-y divide-border">
                  {rating.vehicles.map((e) => {
                    const v = labels.vehicles.get(e.id);
                    return (
                      <li key={e.id}>
                        {/* Своя локация и право «Автопарк» — в автопарк, иначе в топливную
                            карточку машины: она открывает машину любого депо (решение 2). */}
                        <VehicleRow
                          href={fuelVehicleHref({ vehicleId: e.id, vehicleOrgId: places.vehicles.get(e.id)?.orgId ?? null, hereOrgId: here, canOpenFleet })}
                          plate={v ? v.plate_number : t(locale, "vehicle")}
                          driver={drivers.get(e.id)}
                          right={
                            <span className="text-xs tabular-nums text-muted-foreground">
                              {tFormat(locale, "auditRatingScore", { score: String(e.score), hard: String(e.hard) })}
                            </span>
                          }
                        />
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {rating.cards.length > 0 && (
              <div>
                <h3 className="text-xs font-medium text-muted-foreground">{t(locale, "auditRatingCards")}</h3>
                <ul className="mt-1 divide-y divide-border">
                  {rating.cards.map((e) => {
                    const c = labels.cards.get(e.id);
                    return (
                      <li key={e.id} className="flex items-center justify-between gap-2 py-2">
                        {/* Шрифт и шаг строки — как у машин слева (VehicleRow), колонки в линию. */}
                        <span className="min-w-0 truncate text-sm font-semibold tracking-wide">
                          {/* Только номер: метка карты убрана из продукта 21.09. */}
                          {c ? c.card_number : t(locale, "remCatCard")}
                        </span>
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                          {tFormat(locale, "auditRatingScore", { score: String(e.score), hard: String(e.hard) })}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
