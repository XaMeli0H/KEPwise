// Склад запчастей — один на фирму (246): плитки «стоимость / ниже минимума»,
// фильтр по модели парка (универсальные позиции показываются вместе с подходящими)
// и категориям, карточки позиций.
import Link from "next/link";
import { redirect } from "next/navigation";
import { canWrite, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatNumber, todayIn } from "@/lib/i18n/datetime";
import { getStockOverview } from "@/lib/workshop/query";
import { workshopCompanyId, workshopPageRights } from "@/lib/workshop/require-server";
import { ATTENTION_TONE_CLASS, attentionTileTone, isStockMismatch, itemMatchesModelKey, modelKey, needsRestock } from "@/lib/workshop/logic";
import { stockValueFromLots } from "@/lib/workshop/lots";
import { StockSections } from "@/components/workshop/stock-sections";
import { WS_UNIT_KEY } from "@/lib/workshop/labels";
import { formatQty } from "@/lib/workshop/repair-ui";
import { StockItemForm } from "@/components/workshop/stock-item-form";
import { nextPartNumbers } from "@/lib/workshop/part-number";
import { LeaveButton } from "@/components/layout/leave-button";
import { ModelFilter } from "@/components/workshop/model-filter";
import { ScrollIntoView } from "@/components/workshop/scroll-into-view";

/** Якорь списка «ниже минимума»: к нему прокручивает `?low=1`. */
const LOW_ID = "ws-stock-low";

export default async function WorkshopStockPage({
  searchParams,
}: {
  searchParams: Promise<{ model?: string; archived?: string; add?: string; low?: string; unpriced?: string }>;
}) {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) redirect("/login");
  // Право «Мастерская» в любой организации фирмы открывает всю мастерскую (не только активную локацию).
  // Право, адрес и склад — одной волной: фирма считается из сессии так же, как внутри
  // workshopPageRights; без права RLS отдаст пустой склад, а решение ниже уведёт со страницы.
  const [rights, sp, overview] = await Promise.all([
    workshopPageRights(session),
    searchParams,
    getStockOverview(workshopCompanyId(session)),
  ]);
  if (!rights.view) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = rights.edit;
  // Право есть, а подписка в «только чтение»: кнопок нет — говорим почему (как в ремонтах).
  const readOnly = !canWrite(session);

  const showArchived = sp.archived === "1";
  // `?low=1` — вход с плитки «Закупить» обзора мастерской: список «ниже минимума» раскрыт,
  // страница прокручена к нему. Больше параметр ничего не меняет.
  const openLow = sp.low === "1";

  const { items, archivedItems, models, suppliers } = overview;
  // Список для фильтра — модели самих позиций склада (а не видимого парка): позицию под модель
  // чужой локации иначе нельзя найти. Ключ — make_key|model_key.
  const filterModels = [
    ...new Map(
      [...items, ...archivedItems].flatMap((i) => i.compatible_models).map((m) => [modelKey(m), m] as const),
    ).values(),
  ].sort((a, b) => `${a.make} ${a.model}`.localeCompare(`${b.make} ${b.model}`));
  const model = filterModels.find((m) => modelKey(m) === (sp.model ?? "")) ?? null;
  // `?unpriced=1` — с подписи «Без цены» под стоимостью: только позиции, у которых лежат
  // партии без цены (их остаток в стоимость не входит; цену дописывают через «Редактировать»).
  const onlyUnpriced = sp.unpriced === "1" && !showArchived;
  const base = showArchived ? archivedItems : items;
  const visible = base
    .filter((i) => itemMatchesModelKey(i, model ? modelKey(model) : ""))
    .filter((i) => !onlyUnpriced || i.unpricedQty > 0);
  // В «ниже минимума» и в закупку идут и позиции с остатком в минусе (расход есть, прихода нет).
  const low = items.filter((i) => needsRestock(i.balance, i.min_quantity));
  const lowCount = low.length;
  // Стоимость склада — по партиям (279): Σ остаток партии × её цена, а не остаток × последняя цена.
  const value = stockValueFromLots(items.flatMap((i) => i.lots));
  // Позиции, у которых лежат партии без цены, входят в стоимость нулём — говорим сколько их,
  // иначе «0 €» при полном складе читается как пустой склад; подпись ведёт к ним.
  const unpriced = items.filter((i) => i.unpricedQty > 0).length;

  return (
    <div className="space-y-3">
      {/* «Добавить позицию» — сверху: под списком в 30+ позиций её приходилось искать прокруткой. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="page-title">{t(locale, "workshopStock")}</h1>
        {canEdit && !showArchived && (
          <Link
            href="/workshop/stock?add=1"
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-foreground"
          >
            ＋ {t(locale, "wsAddItem")}
          </Link>
        )}
      </div>
      {readOnly && (
        <p className="rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      )}

      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-2xl bg-card p-3 shadow-sm">
          <p className="text-xs text-muted-foreground">{t(locale, "wsStockValue")}</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">
            {formatNumber(value, locale, 0)} <span className="text-base font-normal">€</span>
          </p>
          {unpriced > 0 && (
            <Link href="/workshop/stock?unpriced=1" prefetch={false} className="mt-0.5 block text-xs text-warning underline-offset-2 hover:underline">
              {tFormat(locale, "wsStockValueUnpriced", { n: unpriced })}
            </Link>
          )}
        </div>
        <div className="rounded-2xl bg-card p-3 shadow-sm">
          <p className="text-xs text-muted-foreground">{t(locale, "wsLowStock")}</p>
          <p className={`mt-1 text-2xl font-bold tabular-nums ${ATTENTION_TONE_CLASS[attentionTileTone(lowCount, items.length > 0)]}`}>
            {lowCount}
          </p>
        </div>
      </div>

      {lowCount > 0 && !showArchived && (
        <details id={LOW_ID} open={openLow} className="group scroll-mt-20 overflow-hidden rounded-2xl bg-danger/5 shadow-sm">
          {openLow && <ScrollIntoView targetId={LOW_ID} />}
          <summary className="flex cursor-pointer list-none items-center gap-2 p-4 text-sm font-semibold text-danger [&::-webkit-details-marker]:hidden">
            {t(locale, "wsBuyTitle")} · {lowCount}
            <span className="ml-auto text-xs transition group-open:rotate-90">›</span>
          </summary>
          <ul className="divide-y divide-border px-4 pb-2">
            {low.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <Link prefetch={false} href={`/workshop/stock/${i.id}`} className="min-w-0 flex-1 truncate">
                  {i.name}
                  {isStockMismatch(i.balance) && (
                    <span className="ml-2 rounded-full bg-danger/10 px-2 py-0.5 text-[11px] font-medium text-danger">
                      {t(locale, "wsStockMismatch")}
                    </span>
                  )}
                </Link>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {tFormat(locale, "wsMissing", {
                    count: `${formatQty(Math.max(0, i.min_quantity - i.balance), locale)} ${t(locale, WS_UNIT_KEY[i.unit])}`,
                  })}
                  {i.lastUnitPrice != null && ` · ~${formatNumber(i.lastUnitPrice, locale, 2)} €`}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* Пришли с плитки «Закупить» (`?low=1`), а списка нет: без строки человек видит обычный
          склад и не понимает, сработала ли ссылка. Минимум не задан ни у одной позиции —
          «ничего нет» соврало бы, что закупать нечего. */}
      {openLow && lowCount === 0 && !showArchived && (
        <p id={LOW_ID} className="scroll-mt-20 rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">
          {t(locale, items.some((i) => i.min_quantity > 0) ? "wsStockNothingLow" : "wsStockNoMinimums")}
        </p>
      )}

      {onlyUnpriced && (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-warning/10 p-3 text-sm">
          <span className="font-medium">{t(locale, "wsUnpricedTitle")} · {visible.length}</span>
          <Link href="/workshop/stock" prefetch={false} className="shrink-0 text-sm font-medium text-accent">
            {t(locale, "repairFilterReset")}
          </Link>
        </div>
      )}

      {/* Без единой модели выпадашка из одного «Все модели» — мёртвый фильтр (прогон 17.11.2026). */}
      {filterModels.length > 0 && (
        <ModelFilter models={filterModels} value={model ? modelKey(model) : ""} archived={showArchived} />
      )}

      {/* Под фильтром по модели пустой список — это не «склад пуст». */}
      <StockSections
        items={visible}
        canEdit={canEdit}
        orgToday={todayIn(session.organization.timezone)}
        suppliers={suppliers}
        models={models}
        emptyLabelKey={onlyUnpriced ? "wsUnpricedEmpty" : model ? "wsNoItemsForModel" : "wsNoItems"}
      />

      {/* Новая позиция — окном поверх списка (29.10, владелец: «и в добавлении позиции тоже»);
          сохранение и «Отмена» — шаг назад к списку. Артикул по умолчанию — следующий номер
          категории по всем позициям фирмы, архив тоже: номер архивной позиции не выдаётся
          второй раз. */}
      {canEdit && sp.add && (
        <StockItemForm
          sheet
          title={t(locale, "wsAddItem")}
          models={models}
          nextPartNumbers={nextPartNumbers([...items, ...archivedItems].map((i) => i.part_number))}
          returnTo="/workshop/stock"
        />
      )}

      {archivedItems.length > 0 && (
        <p className="text-center">
          {/* Архив открывается переходом, как фильтр по модели (владелец 16.10), а «Назад» из него —
              шаг назад: ссылка с replace уводила «назад» из склада сразу в меню мастерской (17.10). */}
          {showArchived ? (
            <LeaveButton fallback="/workshop/stock" className="text-xs text-muted-foreground underline">
              {t(locale, "back")}
            </LeaveButton>
          ) : (
            <Link href="/workshop/stock?archived=1" className="text-xs text-muted-foreground underline">
              {`${t(locale, "fleetArchive")} · ${archivedItems.length}`}
            </Link>
          )}
        </p>
      )}
    </div>
  );
}
