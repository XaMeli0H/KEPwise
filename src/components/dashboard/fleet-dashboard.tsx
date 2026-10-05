// Дашборд «Автопарк» на ПК (спек 2026-10-05, вариант B): справа от колонки
// списка, пока машина не выбрана. Только при колонке и только с xl — телефон не
// меняется. Каждый блок стримится в своём Suspense; загрузчики стартуют одной
// волной здесь (и раньше — на странице), а блоки только ждут свои обещания.
import { AppIcon } from "@/components/ui/app-icon";
import { fleetAttentionGroups, hiddenAttention } from "@/lib/dashboard/attention-server";
import type { AttentionGroup } from "@/lib/dashboard/attention";
import { deadlineMonths, type DeadlineItem, type DeadlineKind } from "@/lib/dashboard/deadlines";
import { loadDeadlines } from "@/lib/dashboard/deadlines-server";
import { loadMileageTrend, type MileageTrend } from "@/lib/dashboard/mileage-server";
import { ELECTRIC_TAG, fleetDashTiles, loadFleetRoster } from "@/lib/fleet/fleet-view";
import { STAGE_FILTER_LABEL_KEY, VEHICLE_STAGE_FILTERS, type VehicleStageFilter } from "@/lib/fleet/stage";
import { dataSinceNote, monthUpTo } from "@/lib/dashboard/month-label";
import { intlLocale, todayIn } from "@/lib/i18n/datetime";
import { t, tFormat, resolveLocale, type Locale } from "@/lib/i18n/messages";
import type { SessionContext } from "@/types/database";
import { DashSlot, riseStyle, upTo } from "./block-skeleton";
import { FailedBlock } from "./failed-block";
import { DeadlineStrip } from "./deadline-strip";
import { DashAttentionCard, DashListCard } from "./i18n-cards";
import { DashTiles, type DashTile } from "./tiles";
import { TrendChart } from "./trend-chart";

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
}: {
  session: SessionContext;
  stageFilter: VehicleStageFilter | null;
  electricOnly: boolean;
}) {
  const organization = session.organization;
  if (!organization) return null;
  const locale = resolveLocale(session.profile?.locale);
  // Одна волна: загрузчики стартуют до первого await (cache() делит их со
  // страницей — список парка уже загружен страницей).
  const mileage = loadMileageTrend(session);
  const deadlines = loadDeadlines(session);
  const roster = await loadFleetRoster(session);
  const attention = fleetAttentionGroups(session, roster.service);
  // Обещания ждут блоки ниже; отказ, не дождавшийся блока, не должен стать «необработанным».
  for (const p of [mileage, deadlines, attention]) p.catch(() => {});
  // Графики ждут «Требует внимания» над собой, но не дольше ROW_GRACE_MS (upTo):
  // обычно всё приходит почти вместе, и рост «Внимания» не сдвигает уже
  // показанные графики; долгое «Внимание» (лента движка) их не держит.
  const row1 = upTo(Promise.allSettled([attention]), ROW_GRACE_MS);

  const today = todayIn(organization.timezone);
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
    { stage: stageFilter, electricOnly },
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
    <div data-dash className="hidden space-y-4 xl:block">
      {/* Рамки и заголовки — сразу, без ожидания данных; каскад 0/60/120 мс сверху вниз
          только при первом показе (.dash-rise). Плитки — из уже загруженного парка. */}
      <div className="dash-rise flex items-baseline justify-between gap-3" style={riseStyle(0)}>
        <h2 className="text-xl font-semibold">{t(locale, "dashFleetTitle")}</h2>
        <p className="text-sm text-muted-foreground">
          {dateText} · {organization.name}
        </p>
      </div>

      {providerNote && (
        <p className="dash-rise rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground" style={riseStyle(0)}>
          {providerNote}
        </p>
      )}
      <div className="dash-rise" style={riseStyle(0)}>
        <DashTiles tiles={tiles} />
      </div>

      <div className="dash-rise grid grid-cols-5 gap-4" style={riseStyle(1)}>
        <div className="col-span-3">
          <DashSlot kind="list" title={t(locale, "attention")} icon="warn">
            <AttentionBlock groups={attention} hidden={hiddenAttention(session, "fleet")} locale={locale} />
          </DashSlot>
        </div>
        <div className="col-span-2 space-y-2">
          <DashListCard
            title={t(locale, "dashFreeTitle")}
            lines={roster.free.map((f) => ({ text: `${f.plate} · ${f.reason}`, href: `/fleet/${f.id}` }))}
            emptyText={t(locale, "dashFreeEmpty")}
          />
          {providerNote && <p className="px-1 text-xs text-muted-foreground">{providerNote}</p>}
        </div>
      </div>

      <p className="dash-rise pt-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase" style={riseStyle(2)}>
        {t(locale, "dashTrendsAhead")}
      </p>
      <div className="dash-rise grid grid-cols-2 gap-4" style={riseStyle(2)}>
        <DashSlot kind="chart" title={t(locale, "dashMileageTitle")}>
          <MileageBlock mileage={mileage} after={row1} today={today} locale={locale} />
        </DashSlot>
        <DashSlot kind="chart" title={t(locale, "dashDeadlinesTitle")}>
          <DeadlinesBlock deadlines={deadlines} after={row1} today={today} locale={locale} />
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

async function MileageBlock({
  mileage,
  after,
  today,
  locale,
}: {
  mileage: Promise<MileageTrend>;
  /** Ряд «Внимания» над графиком, ограниченный upTo (не отказывает). */
  after: Promise<unknown>;
  today: string;
  locale: Locale;
}) {
  await after;
  const r = await settle(mileage);
  if (!r.ok) return <Failed locale={locale} where="mileage" title={t(locale, "dashMileageTitle")} error={r.error} />;
  const { months, km, dataStart } = r.value;
  // Километры → тысячи; у малого парка (меньше 10 тыс. км в месяц) — с десятыми, иначе 400 км стали бы «0».
  const kkm = km.map((v) => (v === null ? null : v / 1000));
  const digits = Math.max(0, ...kkm.map((v) => v ?? 0)) < 10 ? 1 : 0;
  const notes = [t(locale, "dashCurrentStaff")];
  // Парк моложе окна (или показаний раньше не было): месяцы до первых данных пусты — говорим словами.
  const since = dataSinceNote(dataStart, months[0].month, locale);
  if (since) notes.push(since);
  const title = t(locale, "dashMileageTitle");
  return (
    <TrendChart
      title={title}
      months={months}
      series={[{ key: "km", label: title, values: kkm, className: "fill-accent" }]}
      nowLabel={t(locale, "dashNow")}
      unit={t(locale, "dashUnitKkm")}
      currentLabel={monthUpTo(today, locale)}
      digits={digits}
      // Ни одного посчитанного месяца (dataStart null: показаний нет или у каждой машины одно —
      // первый месяц не считается): пустые оси читались бы как «парк стоит».
      emptyText={t(locale, "dashMileageEmpty")}
      footnote={notes.join(" · ")}
      locale={locale}
    />
  );
}

async function DeadlinesBlock({
  deadlines,
  after,
  today,
  locale,
}: {
  deadlines: Promise<{ items: DeadlineItem[]; policiesHidden: boolean }>;
  after: Promise<unknown>;
  today: string;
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
      vehiclesLabel={t(locale, "dashDlVehicles")}
      emptyText={t(locale, "dashDeadlinesEmpty")}
      // Нет права «Страхование» — полисов на шкале нет, и это надо сказать.
      hiddenNote={r.value.policiesHidden ? t(locale, "dashPoliciesHidden") : undefined}
      overdueLabel={t(locale, "dashOverdue")}
    />
  );
}
