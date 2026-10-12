// Дашборд «Автопарк» на ПК (спек 2026-10-05, вариант B): справа от колонки
// списка, пока машина не выбрана. Без `always` — только при колонке и только с xl,
// телефон не меняется. С `always` (кнопка дашборда, `?dash=1`, спек 2026-10-12) — тот
// же дашборд виден на любой ширине: ниже xl блоки идут одной колонкой. Каждый блок стримится в своём Suspense; загрузчики стартуют одной
// волной здесь (и раньше — на странице), а блоки только ждут свои обещания.
//
// «Все локации» (07.10): всё — по депо метки (список парка, сроки, отпуска уже
// читают scopeOrgIds). Машина и срок ведут в своё депо через `/locations/open`
// (обычной `<a>`, DashLink), праздник графика — по земле депо машины и с её именем.
import { AppIcon } from "@/components/ui/app-icon";
import { fleetAttentionGroups, hiddenAttention } from "@/lib/dashboard/attention-server";
import type { AttentionGroup } from "@/lib/dashboard/attention";
import { deadlineMonths, type DeadlineItem, type DeadlineKind } from "@/lib/dashboard/deadlines";
import { loadDeadlines } from "@/lib/dashboard/deadlines-server";
import { loadFreeVehiclesDaily } from "@/lib/dashboard/free-vehicles-server";
import type { FreeVehicleDay } from "@/lib/dashboard/free-vehicles";
import { ELECTRIC_TAG, fleetDashTiles, loadFleetRoster } from "@/lib/fleet/fleet-view";
import { depotLabel } from "@/lib/auth/active-org";
import { isAllScope, locationsOpenHref, companyViewLabel } from "@/lib/auth/scope";
import { STAGE_FILTER_LABEL_KEY, VEHICLE_STAGE_FILTERS, type VehicleStageFilter } from "@/lib/fleet/stage";
import { HOLIDAY_LABEL_KEY } from "@/lib/scheduling/holidays";
import { intlLocale } from "@/lib/i18n/datetime";
import { t, tFormat, resolveLocale, type Locale } from "@/lib/i18n/messages";
import type { SessionContext } from "@/types/database";
import { DashSlot, ONE_COL_2, ONE_COL_5, riseStyle, upTo } from "./block-skeleton";
import { FailedBlock } from "./failed-block";
import { DeadlineStrip } from "./deadline-strip";
import { DashAttentionCard, DashListCard } from "./i18n-cards";
import { DashTiles, type DashTile } from "./tiles";
import { chartDayColumn, DailyChart } from "./daily-chart";
import { LocChipHint } from "./loc-chip-hint";

/** Цвет числа плитки стадии — как в макете (в работе зелёным, свободны синим, сервис жёлтым). */
const STAGE_TONE: Record<VehicleStageFilter, string> = {
  free: "text-accent",
  working: "text-success",
  service: "text-warning",
  in_repair: "text-danger",
  broken: "text-danger",
};

/** Короткие подписи видов срока на шкале: «HU/TÜV KW BL 43 · 14.10». */
const KIND_KEY: Record<DeadlineKind, string> = {
  hu: "dashDlHu",
  registration: "dashDlRegistration",
  insuranceDoc: "vdocInsurance",
  leasing: "vdocLeasing",
  warranty: "warranty",
  maintenancePackage: "dashDlPackage",
  policyEnd: "accPolicyLabel",
  policyNotice: "dashDlPolicyNotice",
  extinguisher: "fireExtinguisher",
};

/** Сколько графики ждут ряд «Внимания» над собой (см. upTo). */
const ROW_GRACE_MS = 250;

export async function FleetDashboard({
  session,
  stageFilter,
  electricOnly,
  locFilter = null,
  always = false,
}: {
  session: SessionContext;
  stageFilter: VehicleStageFilter | null;
  electricOnly: boolean;
  /**
   * Открыт кнопкой дашборда (`?dash=1`): виден на любой ширине, ниже xl — одной колонкой,
   * плитки ведут в список переходом с историей («назад» возвращает на дашборд).
   */
  always?: boolean;
  /** «Все локации»: выбранное депо (`?loc=`) — срез плиток и третья ось их адресов. */
  locFilter?: string | null;
}) {
  const organization = session.organization;
  if (!organization) return null;
  const locale = resolveLocale(session.profile?.locale);
  const all = isAllScope(session);
  const headLabel = t(locale, "depotHead");
  const depotNames = new Map(session.depots.map((d) => [d.id, depotLabel(d, headLabel)]));
  const depotName = (orgId: string) => depotNames.get(orgId) ?? "";
  // Одна волна: загрузчики стартуют до первого await (cache() делит их со
  // страницей — список парка уже загружен страницей).
  const freeDaily = loadFreeVehiclesDaily(session);
  const deadlines = loadDeadlines(session);
  const roster = await loadFleetRoster(session);
  const attention = fleetAttentionGroups(session, roster.service);
  // Обещания ждут блоки ниже; отказ, не дождавшийся блока, не должен стать «необработанным».
  for (const p of [freeDaily, deadlines, attention]) p.catch(() => {});
  // Графики ждут «Требует внимания» над собой, но не дольше ROW_GRACE_MS (upTo):
  // обычно всё приходит почти вместе, и рост «Внимания» не сдвигает уже
  // показанные графики; долгое «Внимание» (лента движка) их не держит.
  const row1 = upTo(Promise.allSettled([attention]), ROW_GRACE_MS);

  const today = roster.today;
  const dateText = new Intl.DateTimeFormat(intlLocale(locale), {
    weekday: "short",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${today}T12:00:00Z`));

  // Плитки — те же фильтры, что на телефоне (fleetDashTiles): пять стадий и ⚡
  // всегда, и при нуле (паритет с телефоном); один построитель адреса на две оси.
  const tiles: DashTile[] = fleetDashTiles(
    roster.cards,
    roster.electricCount,
    { stage: stageFilter, electricOnly, loc: locFilter },
    {
      stage: Object.fromEntries(VEHICLE_STAGE_FILTERS.map((s) => [s, t(locale, STAGE_FILTER_LABEL_KEY[s])])) as Record<VehicleStageFilter, string>,
      electric: t(locale, "fuelElectric"),
    },
  ).map((tile) =>
    tile.key === ELECTRIC_TAG
      ? { ...tile, small: true, icon: <AppIcon name="zap" className="size-3" /> }
      : { ...tile, tone: STAGE_TONE[tile.key] },
  );

  // Платформенный аккаунт не видит больничных (038): «Свободна» по больничному у
  // него не наступает — говорим об этом у плиток и у «Свободны сегодня».
  const providerNote = session.isPlatformAdmin ? t(locale, "fleetSickHiddenProvider") : null;

  return (
    <div data-dash={always ? "always" : true} className={always ? "space-y-4" : "hidden space-y-4 xl:block"}>
      {/* Рамки и заголовки — сразу, без ожидания данных; каскад 0/60/120 мс сверху вниз
          только при первом показе (.dash-rise). Плитки — из уже загруженного парка. */}
      <div className={`dash-rise flex items-baseline justify-between ${always ? "flex-wrap gap-x-3 gap-y-1" : "gap-3"}`} style={riseStyle(0)}>
        <h2 className="text-xl font-semibold">{t(locale, "dashFleetTitle")}</h2>
        <p className="text-sm text-muted-foreground">
          {dateText} · {all ? companyViewLabel(session, t(locale, "depotHead"), t(locale, "allLocTitle")) : organization.name}
        </p>
      </div>

      {providerNote && (
        <p className="dash-rise rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground" style={riseStyle(0)}>
          {providerNote}
        </p>
      )}
      <div className="dash-rise" style={riseStyle(0)}>
        <DashTiles tiles={tiles} push={always} />
      </div>
      <LocChipHint all={all} loc={locFilter} section="fleet" locale={locale} style={riseStyle(0)} />

      <div className={`dash-rise grid gap-4 ${always ? ONE_COL_5 : "grid-cols-5"}`} style={riseStyle(1)}>
        <div className={always ? "xl:col-span-3" : "col-span-3"}>
          <DashSlot kind="list" title={t(locale, "attention")} icon="warn">
            <AttentionBlock groups={attention} hidden={hiddenAttention(session, "fleet")} locale={locale} />
          </DashSlot>
        </div>
        <div className={`${always ? "xl:col-span-2" : "col-span-2"} space-y-2`}>
          <DashListCard
            title={t(locale, "dashFreeTitle")}
            lines={roster.free.map((f) =>
              all
                ? { text: [f.plate, f.reason, depotName(f.orgId)].filter(Boolean).join(" · "), href: locationsOpenHref(f.orgId, `/fleet/${f.id}`) }
                : { text: `${f.plate} · ${f.reason}`, href: `/fleet/${f.id}` },
            )}
            emptyText={t(locale, "dashFreeEmpty")}
          />
          {providerNote && <p className="px-1 text-xs text-muted-foreground">{providerNote}</p>}
        </div>
      </div>

      <p className="dash-rise pt-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase" style={riseStyle(2)}>
        {t(locale, "dashCharts")}
      </p>
      <div className={`dash-rise grid gap-4 ${always ? ONE_COL_2 : "grid-cols-2"}`} style={riseStyle(2)}>
        <DashSlot kind="chart" title={t(locale, "dashFreeDailyTitle")}>
          <FreeDailyBlock days={freeDaily} after={row1} providerNote={providerNote} depotName={depotName} locale={locale} />
        </DashSlot>
        <DashSlot kind="chart" title={t(locale, "dashDeadlinesTitle")}>
          <DeadlinesBlock deadlines={deadlines} after={row1} today={today} allScope={all} locale={locale} />
        </DashSlot>
      </div>
    </div>
  );
}

/** Отказ одного блока не роняет страницу: на его месте — его заголовок и короткая строка. */
function Failed({ locale, where, title, error }: { locale: Locale; where: string; title: string; error: unknown }) {
  console.error(`[fleet-dashboard] ${where}`, error);
  return <FailedBlock title={title} text={t(locale, "dashBlockFailed")} />;
}

async function settle<T>(p: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  try {
    return { ok: true, value: await p };
  } catch (error) {
    return { ok: false, error };
  }
}

async function AttentionBlock({
  groups,
  hidden,
  locale,
}: {
  groups: Promise<AttentionGroup[]>;
  /** Подписи групп, скрытых правами зрителя (hiddenAttention). */
  hidden: string[];
  locale: Locale;
}) {
  const r = await settle(groups);
  if (!r.ok) return <Failed locale={locale} where="attention" title={t(locale, "attention")} error={r.error} />;
  return (
    <DashAttentionCard
      title={t(locale, "attention")}
      groups={r.value}
      okText={t(locale, "dashAllOk")}
      hiddenText={hidden.length ? tFormat(locale, "dashHiddenByRights", { list: hidden.join(", ") }) : undefined}
    />
  );
}

/** Пара к «Отсутствуют по дням» у сотрудников: машины на ходу без водителя на линии. */
async function FreeDailyBlock({
  days,
  after,
  providerNote,
  depotName,
  locale,
}: {
  days: Promise<FreeVehicleDay[]>;
  /** Ряд «Внимания» над графиком, ограниченный upTo (не отказывает). */
  after: Promise<unknown>;
  /** Провайдеру больничные закрыты (038): слой «отсутствует» неполный — говорим под графиком. */
  providerNote: string | null;
  /** Имя депо для праздника не во всех депо («Все локации», holidayOrgs). */
  depotName: (orgId: string) => string;
  locale: Locale;
}) {
  await after;
  const r = await settle(days);
  const title = t(locale, "dashFreeDailyTitle");
  if (!r.ok) return <Failed locale={locale} where="free-daily" title={title} error={r.error} />;
  const pick = (k: "vacation" | "absent" | "none") => r.value.map((d) => d[k]);
  // «Отсутствует», не «больничный»: причину не называем (ст. 9 DSGVO, как у подписи машины).
  const series = [
    { key: "vacation", label: t(locale, "dashFreeDriverVacation"), values: pick("vacation"), className: "fill-warning-vivid" },
    { key: "absent", label: t(locale, "dashFreeDriverAbsent"), values: pick("absent"), className: "fill-danger-vivid" },
    { key: "none", label: t(locale, "dashNoDriver"), values: pick("none"), className: "fill-muted-foreground" },
  ];
  // Выходной и праздник подписаны в подсказке: провал столбика объясним. Праздник
  // не во всех депо («Все локации») — с их именами: «Allerheiligen · Süd».
  const holidayText = (d: FreeVehicleDay) =>
    [t(locale, HOLIDAY_LABEL_KEY[d.holiday!]), ...(d.holidayOrgs ?? []).map(depotName)].filter(Boolean).join(" · ");
  // Полоса — только у дня, нерабочего везде; праздник части локаций — в подсказке (08.10).
  const columns = r.value.map((d) => chartDayColumn(d, d.holiday ? holidayText(d) : null, t(locale, "dashDayOff")));
  // Пометка провайдера — в сноске самого графика, а не отдельной обёрткой: плавное
  // появление (.dash-in > section > :not(:first-child)) берёт только прямых детей секции.
  const footnote = [t(locale, "dashFreeDailyNote"), providerNote].filter(Boolean).join(" · ");
  return (
    <DailyChart
      title={title}
      days={columns}
      series={series}
      nowLabel={t(locale, "dashNow")}
      totalTemplate={t(locale, "dashFreeDailyTotal")}
      footnote={footnote}
      locale={locale}
    />
  );
}

async function DeadlinesBlock({
  deadlines,
  after,
  today,
  allScope,
  locale,
}: {
  deadlines: Promise<{ items: DeadlineItem[]; policiesHidden: boolean }>;
  after: Promise<unknown>;
  today: string;
  /** «Все локации»: сроки ведут в депо машины. */
  allScope: boolean;
  locale: Locale;
}) {
  await after;
  const r = await settle(deadlines);
  if (!r.ok) return <Failed locale={locale} where="deadlines" title={t(locale, "dashDeadlinesTitle")} error={r.error} />;
  const kindLabels = Object.fromEntries(
    (Object.keys(KIND_KEY) as DeadlineKind[]).map((k) => [k, t(locale, KIND_KEY[k])]),
  ) as Record<DeadlineKind, string>;
  return (
    <DeadlineStrip
      title={t(locale, "dashDeadlinesTitle")}
      months={deadlineMonths(r.value.items, today)}
      locale={locale}
      kindLabels={kindLabels}
      emptyText={t(locale, "dashDeadlinesEmpty")}
      // Нет права «Страхование» — полисов на шкале нет, и это надо сказать.
      hiddenNote={r.value.policiesHidden ? t(locale, "dashPoliciesHidden") : undefined}
      overdueLabel={t(locale, "dashOverdue")}
      allScope={allScope}
    />
  );
}
