// «Обзор» мастерской (спек 2026-10-12, § 9): плитки и блоки «Сломаны, ремонт не заведён»,
// «В ремонте сейчас», «Стоит закупить», «Ближайшие ТО», «Оборудование». Серверный, только
// читает. Чтения стартуют одной волной (`loadWorkshopOverview`), каждый блок ждёт свои
// обещания в своём Suspense; отказ блока — его заголовок и «не загрузился», а не пустое
// состояние («Всё в порядке» при сбое было бы ложью).
//
// Числа и строки считает `src/lib/workshop/overview.ts` теми же функциями, что разделы.
import { Suspense, type ReactNode } from "react";
import type { OrgSessionContext } from "@/lib/auth/session";
import { formatDate, formatNumber, intlLocale, todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { REPAIR_STAGE_KEY, WS_UNIT_KEY } from "@/lib/workshop/labels";
import {
  brokenWithoutRepair,
  capRows,
  dueParts,
  equipmentBlock,
  manyLocations,
  OVERVIEW_ROW_LIMIT,
  overviewCounts,
  repairRows,
  restockBlock,
  serviceBlock,
  vehicleSubLabel,
  type EquipmentAlertRow,
  type RestockRow,
  type ServiceRow,
} from "@/lib/workshop/overview";
import { loadWorkshopOverview, type WorkshopOverviewLoad } from "@/lib/workshop/overview-server";
import { formatQty } from "@/lib/workshop/repair-ui";
import { DashSlot, riseStyle } from "@/components/dashboard/block-skeleton";
import { DashLink } from "@/components/dashboard/dash-link";
import { FailedBlock } from "@/components/dashboard/failed-block";
import { DashTiles, type DashTile } from "@/components/dashboard/tiles";

/** Якорь блока «Сломаны, ремонт не заведён»: на него ведёт третья плитка. */
const BROKEN_ID = "ws-ov-broken";

const STOCK_LOW_HREF = "/workshop/stock?low=1";
const PLAN_HREF = "/workshop/repairs?tab=plan";

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

async function settle<T>(p: Promise<T>): Promise<Settled<T>> {
  try {
    return { ok: true, value: await p };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Отказ одного блока не роняет страницу: на его месте — его заголовок и короткая строка. */
function Failed({ locale, where, title, error }: { locale: Locale; where: string; title: string; error: unknown }) {
  console.error(`[workshop-overview] ${where}`, error);
  return <FailedBlock title={title} text={t(locale, "dashBlockFailed")} />;
}

/** «Пн, 12 октября · Фирма» — вторая половина заголовка «Мастерская · дата · фирма». */
export function WorkshopOverviewDateLine({ session, className }: { session: OrgSessionContext; className?: string }) {
  const locale = resolveLocale(session.profile?.locale);
  const today = todayIn(session.organization.timezone);
  const dateText = new Intl.DateTimeFormat(intlLocale(locale), {
    weekday: "short",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${today}T12:00:00Z`));
  return (
    <p className={`text-sm text-muted-foreground ${className ?? ""}`}>
      {dateText} · {session.company?.name ?? session.organization.name}
    </p>
  );
}

export function WorkshopOverview({
  session,
  canEdit,
  layout,
}: {
  session: OrgSessionContext;
  /** Право править мастерскую (и подписка не «только чтение»): призывы и ссылка «завести ремонт». */
  canEdit: boolean;
  /** `desktop` — сетка 3 : 2 и лимит строк; `column` — одной колонкой, все строки. */
  layout: "desktop" | "column";
}) {
  const locale = resolveLocale(session.profile?.locale);
  // Одна волна: все чтения стартуют здесь, до первого await любого блока.
  const load = loadWorkshopOverview(session);
  const limit = layout === "desktop" ? OVERVIEW_ROW_LIMIT : null;

  const repairs = (
    <DashSlot kind="list" title={t(locale, "wsOvRepairsTitle")}>
      <RepairsBlock load={load} locale={locale} limit={limit} />
    </DashSlot>
  );
  const restock = (
    <DashSlot kind="list" title={t(locale, "wsOvBuyTitle")}>
      <RestockBlock load={load} locale={locale} limit={limit} canEdit={canEdit} />
    </DashSlot>
  );
  const service = (
    <DashSlot kind="list" title={t(locale, "wsOvServiceTitle")}>
      <ServiceBlock load={load} locale={locale} limit={limit} canEdit={canEdit} />
    </DashSlot>
  );
  const equipment = (
    <DashSlot kind="list" title={t(locale, "wsEquipmentSection")}>
      <EquipmentBlock load={load} locale={locale} limit={limit} canEdit={canEdit} />
    </DashSlot>
  );

  return (
    <div className={layout === "desktop" ? "space-y-4" : "space-y-3"}>
      <div className="dash-rise" style={riseStyle(0)}>
        <Suspense fallback={<TilesSkeleton />}>
          <TilesBlock load={load} locale={locale} />
        </Suspense>
      </div>
      {/* Свой блок без лимита, только когда такие машины есть (§ 9.1) — заглушки у него нет. */}
      <Suspense fallback={null}>
        <BrokenBlock load={load} locale={locale} canEdit={canEdit} />
      </Suspense>
      {layout === "desktop" ? (
        <div className="dash-rise grid grid-cols-1 items-start gap-4 xl:grid-cols-5" style={riseStyle(1)}>
          <div className="space-y-4 xl:col-span-3">
            {repairs}
            {service}
          </div>
          <div className="space-y-4 xl:col-span-2">
            {restock}
            {equipment}
          </div>
        </div>
      ) : (
        <>
          {repairs}
          {restock}
          {service}
          {equipment}
        </>
      )}
    </div>
  );
}

function TilesSkeleton() {
  return (
    <div aria-busy="true" data-kw-loading="part" className="grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-3">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="rounded-2xl bg-card p-3 shadow-sm">
          <div aria-hidden="true" className="h-9 w-10 animate-pulse rounded-md bg-foreground/5" />
          <div aria-hidden="true" className="mt-1 h-4 w-20 animate-pulse rounded-md bg-foreground/5" />
        </div>
      ))}
    </div>
  );
}

/**
 * Плитки показываются и при нуле. Плитка, чей источник не загрузился, не рисуется вовсе:
 * ноль при сбое читался бы как «ремонтов нет» (сам сбой назовёт блок ниже).
 */
async function TilesBlock({ load, locale }: { load: WorkshopOverviewLoad; locale: Locale }) {
  const [repairs, vehicles, stock] = await Promise.all([settle(load.repairs), settle(load.vehicles), settle(load.stock)]);
  const tiles: DashTile[] = [];
  if (repairs.ok) {
    const counts = overviewCounts(repairs.value, vehicles.ok ? vehicles.value : []);
    tiles.push(
      { label: t(locale, "repairStageNew"), n: counts.fresh, href: "/workshop/repairs?stage=new", pressed: false, nav: true },
      {
        label: t(locale, "repairStageInProgress"),
        n: counts.inProgress,
        href: "/workshop/repairs?stage=in_progress",
        pressed: false,
        nav: true,
        tone: counts.inProgress > 0 ? "text-warning" : undefined,
      },
    );
    if (vehicles.ok) {
      tiles.push({
        label: t(locale, "wsOvTileBroken"),
        n: counts.broken,
        // При нуле блока «Сломаны, ремонт не заведён» на странице нет — вести некуда,
        // плитка остаётся числом, а не ссылкой на несуществующий якорь.
        href: counts.broken > 0 ? `#${BROKEN_ID}` : undefined,
        pressed: false,
        nav: true,
        tone: counts.broken > 0 ? "text-danger" : undefined,
      });
    }
  }
  if (stock.ok) {
    const n = restockBlock(stock.value).rows.length;
    tiles.push({
      label: t(locale, "wsOvTileBuy"),
      n,
      href: STOCK_LOW_HREF,
      pressed: false,
      nav: true,
      tone: n > 0 ? "text-danger" : undefined,
    });
  }
  if (tiles.length === 0) return null;
  return <DashTiles tiles={tiles} />;
}

/** Карточка блока: та же рамка и заголовок, что у заглушки (`BlockSkeleton`), — подмена без рывка. */
function Card({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    // min-w-0: карточка — элемент сетки `.dash-in grid`; без него длинная строка без переноса
    // (truncate) распирала карточку шире колонки — «Стоит закупить» уезжала за край страницы.
    <section id={id} className="min-w-0 scroll-mt-20 space-y-2 rounded-2xl bg-card p-4 shadow-sm">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

const ROW = "flex min-h-11 items-center justify-between gap-3 py-1.5 text-sm xl:min-h-0";

/** Строка блока: ссылкой, если есть куда вести. */
function Row({ href, children }: { href?: string; children: ReactNode }) {
  return (
    <li>
      {href ? (
        <DashLink href={href} className={`${ROW} -mx-2 rounded-lg px-2 hover:bg-muted/50`}>
          {children}
        </DashLink>
      ) : (
        <div className={ROW}>{children}</div>
      )}
    </li>
  );
}

function Rows({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-border/60">{children}</ul>;
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

/** «Ещё N» — ссылкой в раздел, где список полный. */
function More({ n, href, locale }: { n: number; href: string; locale: Locale }) {
  if (n <= 0) return null;
  return (
    <DashLink href={href} className="inline-block text-xs font-medium text-accent hover:underline">
      {tFormat(locale, "dashMore", { n })}
    </DashLink>
  );
}

/** Ссылка-призыв под фактом пустого блока — только у того, кто может завести (§ 9.7). */
function SectionLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <DashLink href={href} className="inline-flex min-h-11 items-center text-sm font-medium text-accent hover:underline xl:min-h-0">
      {children}
    </DashLink>
  );
}

/** Подпись машины: госномер крупно, рядом локация (`vehicleSubLabel`) — как в «Регламенте» после 255. */
function Vehicle({ plate, sub }: { plate: string; sub: string }) {
  return (
    <span className="font-semibold">
      {plate || "—"}
      {sub && <span className="font-normal text-muted-foreground"> · {sub}</span>}
    </span>
  );
}

async function BrokenBlock({ load, locale, canEdit }: { load: WorkshopOverviewLoad; locale: Locale; canEdit: boolean }) {
  const [repairs, vehicles] = await Promise.all([settle(load.repairs), settle(load.vehicles)]);
  // Сбой чтения здесь молчит: о нём уже говорит «В ремонте сейчас» (те же два чтения).
  if (!repairs.ok || !vehicles.ok) return null;
  const broken = brokenWithoutRepair(vehicles.value, repairs.value);
  if (broken.length === 0) return null;
  const many = manyLocations(vehicles.value);
  return (
    <div className="dash-in grid">
      <Card id={BROKEN_ID} title={t(locale, "wsOvBrokenTitle")}>
        <Rows>
          {broken.map((v) => (
            // В карточку машины обзор не ведёт: её гард смотрит право в активной локации.
            <Row key={v.vehicleId} href={canEdit ? `/workshop/repairs?new=1&vehicle=${v.vehicleId}` : undefined}>
              <span className="min-w-0 truncate">
                <Vehicle plate={v.plateNumber} sub={vehicleSubLabel(v, many)} />
              </span>
              {/* Ниже xl — двумя строками: одной строкой подпись съедала госномер до «B-DEF 00…». */}
              <span className="shrink-0 text-right text-xs text-muted-foreground">
                <span className="block text-danger xl:inline">
                  {v.status === "in_maintenance" ? t(locale, "inMaintenance") : t(locale, "outOfService")}
                </span>
                <span className="hidden xl:inline">{" · "}</span>
                <span className="block xl:inline">{t(locale, "wsOvNoRepair")}</span>
              </span>
            </Row>
          ))}
        </Rows>
        {!canEdit && <p className="text-xs text-muted-foreground">{t(locale, "wsOvStatusInFleet")}</p>}
      </Card>
    </div>
  );
}

async function RepairsBlock({ load, locale, limit }: { load: WorkshopOverviewLoad; locale: Locale; limit: number | null }) {
  const title = t(locale, "wsOvRepairsTitle");
  const [repairs, vehicles] = await Promise.all([settle(load.repairs), settle(load.vehicles)]);
  if (!repairs.ok) return <Failed locale={locale} where="repairs" title={title} error={repairs.error} />;
  if (!vehicles.ok) return <Failed locale={locale} where="vehicles" title={title} error={vehicles.error} />;
  const { shown, more } = capRows(repairRows(repairs.value, vehicles.value, load.today, load.timezone), limit);
  return (
    <Card title={title}>
      {shown.length === 0 ? (
        <Empty>{t(locale, "wsOvRepairsEmpty")}</Empty>
      ) : (
        <Rows>
          {shown.map((r) => (
            <Row key={r.id} href={`/workshop/repairs/${r.id}`}>
              <span className="min-w-0">
                <span className="block truncate">
                  <Vehicle plate={r.plate} sub={r.sub} />
                </span>
                <span className="block truncate text-xs text-muted-foreground">{r.description}</span>
              </span>
              <span className="shrink-0 text-right text-xs">
                <span className={`block ${r.stage === "in_progress" ? "text-warning" : "text-muted-foreground"}`}>
                  {t(locale, REPAIR_STAGE_KEY[r.stage])}
                </span>
                {/* Как в списке ремонтов: с 14 дней — жёлтым «Открыт N дн.», короче — приглушённо. */}
                <span className={`block ${r.stale ? "text-warning" : "text-muted-foreground"}`}>
                  {r.stale
                    ? tFormat(locale, "repairOpenDays", { n: r.days })
                    : r.days === 0
                      ? t(locale, "wsOvToday")
                      : r.days === 1
                        ? t(locale, "wsOvYesterday")
                        : tFormat(locale, "wsOvDays", { n: r.days })}
                </span>
              </span>
            </Row>
          ))}
        </Rows>
      )}
      <More n={more} href="/workshop/repairs" locale={locale} />
    </Card>
  );
}

/** Цена и поставщик — те же поля, что в строке позиции на складе (§ 9.4). */
function priceLine(r: RestockRow, locale: Locale): string {
  const price = r.lastUnitPrice != null ? `~${formatNumber(r.lastUnitPrice, locale, 2)} €` : t(locale, "wsPriceNotSet");
  return [r.lastSupplier, price].filter(Boolean).join(" · ");
}

async function RestockBlock({
  load,
  locale,
  limit,
  canEdit,
}: {
  load: WorkshopOverviewLoad;
  locale: Locale;
  limit: number | null;
  canEdit: boolean;
}) {
  const title = t(locale, "wsOvBuyTitle");
  const stock = await settle(load.stock);
  if (!stock.ok) return <Failed locale={locale} where="stock" title={title} error={stock.error} />;
  const block = restockBlock(stock.value);
  const { shown, more } = capRows(block.rows, limit);
  return (
    <Card title={title}>
      {block.empty === "all_in_stock" && <Empty>{t(locale, "wsNothingLow")}</Empty>}
      {/* Минимум не задан ни у одной позиции: «всё в наличии» соврало бы, что закупать нечего. */}
      {block.empty === "no_minimums" &&
        (canEdit ? (
          <SectionLink href="/workshop/stock">{t(locale, "wsOvBuyNoMinHint")}</SectionLink>
        ) : (
          <Empty>{t(locale, "wsOvBuyNoMin")}</Empty>
        ))}
      {shown.length > 0 && (
        <Rows>
          {shown.map((r) => {
            const unit = t(locale, WS_UNIT_KEY[r.unit]);
            return (
              <Row key={r.id} href={`/workshop/stock/${r.id}`}>
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {r.name}
                    {r.partNumber && <span className="font-normal text-muted-foreground"> · {r.partNumber}</span>}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">{priceLine(r, locale)}</span>
                </span>
                <span className="shrink-0 text-right text-xs text-danger">
                  {r.mismatch ? (
                    <>
                      <span className="block font-semibold tabular-nums">
                        {formatQty(r.balance, locale)} {unit}
                      </span>
                      <span className="block">{t(locale, "wsStockMismatch")}</span>
                    </>
                  ) : (
                    <span className="font-semibold tabular-nums">
                      {formatQty(r.balance, locale)}
                      <span className="font-normal text-muted-foreground">
                        {" / "}
                        {formatQty(r.min, locale)} {unit}
                      </span>
                    </span>
                  )}
                </span>
              </Row>
            );
          })}
        </Rows>
      )}
      <More n={more} href={STOCK_LOW_HREF} locale={locale} />
    </Card>
  );
}

/**
 * Срок ТО словами (§ 9.6). Что показывать, решает `dueParts`: просрочено хоть что-то —
 * только просроченное; иначе остатки, оба, если заданы оба («через 1 400 км · 12 дн.»).
 */
function dueText(r: Pick<ServiceRow, "kmLeft" | "daysLeft">, locale: Locale): string {
  return dueParts(r.kmLeft, r.daysLeft)
    .map((p) => {
      if ("km" in p) return tFormat(locale, p.key, { km: formatNumber(p.km, locale), days: formatNumber(p.days, locale) });
      if ("n" in p) return tFormat(locale, p.key, { n: formatNumber(p.n, locale) });
      return t(locale, p.key);
    })
    .join(" · ");
}

async function ServiceBlock({
  load,
  locale,
  limit,
  canEdit,
}: {
  load: WorkshopOverviewLoad;
  locale: Locale;
  limit: number | null;
  canEdit: boolean;
}) {
  const title = t(locale, "wsOvServiceTitle");
  const [plan, vehicles, repairs] = await Promise.all([settle(load.plan), settle(load.vehicles), settle(load.repairs)]);
  if (!plan.ok) return <Failed locale={locale} where="plan" title={title} error={plan.error} />;
  if (!vehicles.ok) return <Failed locale={locale} where="plan vehicles" title={title} error={vehicles.error} />;
  const block = serviceBlock({
    items: plan.value.items,
    vehicles: vehicles.value,
    points: plan.value.points,
    // Ремонты нужны только для пометки «в ремонте»: их сбой блок ТО не роняет.
    repairs: repairs.ok ? repairs.value : [],
    today: load.today,
  });
  const { shown, more } = capRows(block.rows, limit);
  return (
    <Card title={title}>
      {!block.hasPlan && (
        <>
          <Empty>{t(locale, "wsOvServiceNoPlan")}</Empty>
          {canEdit && <SectionLink href={PLAN_HREF}>{t(locale, "servicePlan")} ›</SectionLink>}
        </>
      )}
      {/* Регламент есть, а пар «машина + пункт» нет (пункты под другие модели): «ТО нет»
          соврало бы, что всё обслужено. Факт — всем, ссылка в «Регламент» — кто может править. */}
      {block.noPairs && (
        <>
          <Empty>{t(locale, "wsOvServiceNoMatch")}</Empty>
          {canEdit && <SectionLink href={PLAN_HREF}>{t(locale, "servicePlan")} ›</SectionLink>}
        </>
      )}
      {/* «ТО нет» — только если срок посчитан хотя бы у одной пары; не посчитан ни у одной —
          говорит одна сноска ниже. */}
      {block.hasPlan && shown.length === 0 && block.anyComputed && <Empty>{t(locale, "wsOvServiceEmpty")}</Empty>}
      {shown.length > 0 && (
        <Rows>
          {shown.map((r) => (
            <Row key={`${r.vehicleId}|${r.itemId}`} href={PLAN_HREF}>
              <span className="min-w-0">
                <span className="block truncate">
                  <Vehicle plate={r.plate} sub={r.sub} />
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {r.title}
                  {r.inRepair && ` · ${t(locale, "wsOvInRepair")}`}
                </span>
              </span>
              {/* Ниже xl два остатка стоят двумя строками (в словаре их делит « · »): одной строкой
                  «через 1 500 км · просрочено на 35 дн.» оставляла от госномера «B…». */}
              <span className={`shrink-0 text-right text-xs ${r.severity === "red" ? "text-danger" : "text-warning"}`}>
                {dueText(r, locale)
                  .split(" · ")
                  .map((part, i) => (
                    <span key={i} className="block xl:inline">
                      {i > 0 && <span className="hidden xl:inline">{" · "}</span>}
                      {part}
                    </span>
                  ))}
              </span>
            </Row>
          ))}
        </Rows>
      )}
      <More n={more} href={PLAN_HREF} locale={locale} />
      {block.hasPlan && block.uncomputableVehicles > 0 && (
        <DashLink href={PLAN_HREF} className="block text-xs text-muted-foreground underline">
          {block.uncomputableVehicles === 1
            ? t(locale, "wsOvServiceNoCalcOne")
            : tFormat(locale, "wsOvServiceNoCalc", { n: block.uncomputableVehicles })}
        </DashLink>
      )}
    </Card>
  );
}

function equipmentText(r: EquipmentAlertRow, locale: Locale): string {
  if (r.kind === "overdue") return tFormat(locale, "wsOverdueDays", { days: String(-(r.days ?? 0)) });
  if (r.kind === "defect_open") {
    return r.defectOn ? tFormat(locale, "wsOvEqDefect", { date: formatDate(r.defectOn, null, locale) }) : t(locale, "wsUvvDefectBadge");
  }
  if (r.kind === "first_due" || r.days == null) return t(locale, "wsCheckFirstDue");
  return r.days <= 0 ? t(locale, "wsOvEqToday") : tFormat(locale, "wsOvEqSoon", { n: r.days });
}

async function EquipmentBlock({
  load,
  locale,
  limit,
  canEdit,
}: {
  load: WorkshopOverviewLoad;
  locale: Locale;
  limit: number | null;
  canEdit: boolean;
}) {
  const title = t(locale, "wsEquipmentSection");
  const equipment = await settle(load.equipment);
  if (!equipment.ok) return <Failed locale={locale} where="equipment" title={title} error={equipment.error} />;
  const block = equipmentBlock(equipment.value, load.today);
  const { shown, more } = capRows(block.rows, limit);
  return (
    <Card title={title}>
      {!block.hasEquipment && (
        <>
          <Empty>{t(locale, "wsOvEqNone")}</Empty>
          {canEdit && <SectionLink href="/workshop/equipment">{t(locale, "workshopEquipment")} ›</SectionLink>}
        </>
      )}
      {/* Интервал проверки не задан ни у одной единицы: срок не считается, и «проверки в
          порядке» было бы неправдой. Факт — всем, ссылка в раздел — кто может править. */}
      {block.hasEquipment && block.tracked === 0 && (
        <>
          <Empty>{t(locale, "wsOvEqNoInterval")}</Empty>
          {canEdit && <SectionLink href="/workshop/equipment">{t(locale, "workshopEquipment")} ›</SectionLink>}
        </>
      )}
      {block.tracked > 0 && shown.length === 0 && <Empty>{t(locale, "wsOvEqEmpty")}</Empty>}
      {shown.length > 0 && (
        <Rows>
          {shown.map((r) => (
            <Row key={r.id} href="/workshop/equipment">
              <span className="min-w-0 truncate font-medium">{r.name}</span>
              <span className={`shrink-0 text-right text-xs ${r.kind === "overdue" ? "text-danger" : "text-warning"}`}>
                {equipmentText(r, locale)}
              </span>
            </Row>
          ))}
        </Rows>
      )}
      <More n={more} href="/workshop/equipment" locale={locale} />
      {/* «В порядке» и строки выше — только про единицы с интервалом; про остальные — сноска. */}
      {block.tracked > 0 && block.untracked > 0 && (
        <DashLink href="/workshop/equipment" className="block text-xs text-muted-foreground underline">
          {block.untracked === 1
            ? t(locale, "wsOvEqUntrackedOne")
            : tFormat(locale, "wsOvEqUntracked", { n: block.untracked })}
        </DashLink>
      )}
    </Card>
  );
}
