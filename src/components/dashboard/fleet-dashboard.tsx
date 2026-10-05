// Дашборд «Автопарк» на ПК (спек 2026-10-05, вариант B): справа от колонки
// списка, пока машина не выбрана. Только при колонке и только с xl — телефон не
// меняется. Каждый блок стримится в своём Suspense; загрузчики стартуют одной
// волной здесь (и раньше — на странице), а блоки только ждут свои обещания.
import { Suspense } from "react";
import { AppIcon } from "@/components/ui/app-icon";
import { fleetAttentionGroups } from "@/lib/dashboard/attention-server";
import type { AttentionGroup } from "@/lib/dashboard/attention";
import { deadlineMonths, type DeadlineItem, type DeadlineKind } from "@/lib/dashboard/deadlines";
import { loadDeadlines } from "@/lib/dashboard/deadlines-server";
import { loadMileageTrend, type MileageTrend } from "@/lib/dashboard/mileage-server";
import { fleetFilterHref, fleetStageCounts, loadFleetRoster } from "@/lib/fleet/fleet-view";
import { STAGE_FILTER_LABEL_KEY, VEHICLE_STAGE_FILTERS, type VehicleStageFilter } from "@/lib/fleet/stage";
import { intlLocale, todayIn } from "@/lib/i18n/datetime";
import { t, tFormat, resolveLocale, type Locale } from "@/lib/i18n/messages";
import type { SessionContext } from "@/types/database";
import { BlockSkeleton } from "./block-skeleton";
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

  const today = todayIn(organization.timezone);
  const dateText = new Intl.DateTimeFormat(intlLocale(locale), {
    weekday: "short",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${today}T12:00:00Z`));

  // Плитки — те же ссылки-фильтры, что на телефоне: один построитель адреса на
  // две оси (стадия держит ⚡ и наоборот), числа стадий — по электро-срезу при ⚡.
  const current = { stage: stageFilter, electricOnly };
  const counts = fleetStageCounts(roster.cards, electricOnly);
  const tiles: DashTile[] = VEHICLE_STAGE_FILTERS.map((stage) => {
    const pressed = stageFilter === stage;
    return {
      label: t(locale, STAGE_FILTER_LABEL_KEY[stage]),
      n: counts[stage],
      href: fleetFilterHref(current, { stage: pressed ? null : stage }),
      pressed,
      tone: STAGE_TONE[stage],
    };
  });
  // ⚡ — меньшей плиткой и только при электромашинах в парке; нажатая остаётся,
  // чтобы фильтр из адреса было чем снять.
  if (roster.electricCount > 0 || electricOnly) {
    tiles.push({
      label: t(locale, "fuelElectric"),
      n: roster.electricCount,
      href: fleetFilterHref(current, { fuel: electricOnly ? null : "electric" }),
      pressed: electricOnly,
      small: true,
      icon: <AppIcon name="zap" className="size-3" />,
    });
  }

  // Платформенный аккаунт не видит больничных (038): «Свободна» по больничному у
  // него не наступает — говорим об этом у плиток и у «Свободны сегодня».
  const providerNote = session.isPlatformAdmin ? t(locale, "fleetSickHiddenProvider") : null;

  return (
    <div data-dash className="hidden space-y-4 xl:block">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-xl font-semibold">{t(locale, "dashFleetTitle")}</h2>
        <p className="text-sm text-muted-foreground">
          {dateText} · {organization.name}
        </p>
      </div>

      {providerNote && (
        <p className="rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">{providerNote}</p>
      )}
      <DashTiles tiles={tiles} />

      <div className="grid grid-cols-5 gap-4">
        <div className="col-span-3">
          <Suspense fallback={<BlockSkeleton h="h-40" />}>
            <AttentionBlock groups={attention} locale={locale} />
          </Suspense>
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

      <p className="pt-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">{t(locale, "dashTrendsAhead")}</p>
      <div className="grid grid-cols-2 gap-4">
        <Suspense fallback={<BlockSkeleton h="h-60" />}>
          <MileageBlock mileage={mileage} today={today} locale={locale} />
        </Suspense>
        <Suspense fallback={<BlockSkeleton h="h-60" />}>
          <DeadlinesBlock deadlines={deadlines} today={today} locale={locale} />
        </Suspense>
      </div>
    </div>
  );
}

/** Отказ одного блока не роняет страницу: на его месте — короткая строка. */
function Failed({ locale, where, error }: { locale: Locale; where: string; error: unknown }) {
  console.error(`[fleet-dashboard] ${where}`, error);
  return (
    <section className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{t(locale, "dashBlockFailed")}</section>
  );
}

async function settle<T>(p: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  try {
    return { ok: true, value: await p };
  } catch (error) {
    return { ok: false, error };
  }
}

async function AttentionBlock({ groups, locale }: { groups: Promise<AttentionGroup[]>; locale: Locale }) {
  const r = await settle(groups);
  if (!r.ok) return <Failed locale={locale} where="attention" error={r.error} />;
  return <DashAttentionCard title={t(locale, "attention")} groups={r.value} okText={t(locale, "dashAllOk")} />;
}

/** «03.2026» — месяц начала данных, без падежей. */
function monthNumeric(month: string, locale: Locale): string {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(intlLocale(locale), { month: "2-digit", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}

/** «октябрь, по 5-е» — текущий месяц неполный, и это надо сказать на оси. */
function monthUpTo(today: string, locale: Locale): string {
  const [y, m, d] = today.split("-").map(Number);
  const month = new Intl.DateTimeFormat(intlLocale(locale), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
  return tFormat(locale, "dashMonthUpTo", { month, day: String(d) });
}

async function MileageBlock({ mileage, today, locale }: { mileage: Promise<MileageTrend>; today: string; locale: Locale }) {
  const r = await settle(mileage);
  if (!r.ok) return <Failed locale={locale} where="mileage" error={r.error} />;
  const { months, km, dataStart } = r.value;
  // Километры → тысячи; у малого парка (меньше 10 тыс. км в месяц) — с десятыми, иначе 400 км стали бы «0».
  const kkm = km.map((v) => (v === null ? null : v / 1000));
  const digits = Math.max(0, ...kkm.map((v) => v ?? 0)) < 10 ? 1 : 0;
  const notes = [t(locale, "dashCurrentStaff")];
  // Парк моложе окна (или показаний раньше не было): месяцы до первых данных пусты — говорим словами.
  if (dataStart && dataStart > months[0].month) notes.push(tFormat(locale, "dashDataSince", { month: monthNumeric(dataStart, locale) }));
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
      footnote={notes.join(" · ")}
      locale={locale}
    />
  );
}

async function DeadlinesBlock({
  deadlines,
  today,
  locale,
}: {
  deadlines: Promise<{ items: DeadlineItem[]; policiesHidden: boolean }>;
  today: string;
  locale: Locale;
}) {
  const r = await settle(deadlines);
  if (!r.ok) return <Failed locale={locale} where="deadlines" error={r.error} />;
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
    />
  );
}
