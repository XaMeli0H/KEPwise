"use client";

// Живой поиск по парку: фильтрация после каждого символа по всем полям сразу
// (госномер, марка, модель, год, водитель, тур, статус, топливо; внутренний
// номер парка в поиске не участвует — людям его не показываем, 23.10).
// Карточки приходят уже отрендеренными с сервера — i18n в клиент не утекает.
//
// На ПК (03.10) тот же компонент стоит колонкой слева от карточки
// (`fleet/@list/default.tsx`) и получает необязательные пропсы: `activeBase` —
// подсветка выбранной строки по адресу, `filters` — чипы пяти стадий и
// тумблер «Электро» с клиентским фильтром по тегам строк (две оси, сочетаются,
// как `?stage=&fuel=` на телефоне), `syncParam` — на корне раздела фильтр
// читается из адреса и ведёт его. Без этих пропсов разметка — прежняя, телефонная.
// `chips="active"` (дашборды ПК, задача 9): чипов нет — фильтр ставит плитка
// дашборда, а под поиском остаётся по метке «Свободна ✕» на каждую активную ось.
// «Все локации» (07.10): третья ось — локация (`filters.locs`, тег строки
// `loc:<депо>`, параметр `?loc=`); её чипы «Все · <депо> …» стоят всегда, и
// депо с нулём не пропадает. Без `filters.locs` разметка прежняя.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ListLocContext } from "@/components/locations/list-loc-context";
import { AppIcon } from "@/components/ui/app-icon";
import { SelectableCard, useBulkSelection } from "@/components/locations/bulk-select";
import { BULK_LIST_PATH } from "@/lib/locations/bulk";
import { BulkMoveBar } from "@/components/locations/bulk-move-bar";
import { useBulkExtraActions } from "@/components/locations/bulk-extra-actions";
import type { DepotInfo } from "@/lib/auth/active-org";

export type FleetCard = { key: string; haystack: string; node: ReactNode; tags?: string[] };

/** Чип фильтра: ключ — тег строки, подпись готовая с сервера. */
export type FleetFilterChip = { key: string; label: string };

/** Оси фильтра: стадия, топливо и локация («Все локации»); пустая строка — без фильтра по оси. */
type Filter = { stage: string; fuel: string; loc: string };
const NONE: Filter = { stage: "", fuel: "", loc: "" };

// Фильтр колонки — её клиентское состояние (решение прогулки 03.10 № 6):
// переживает клики по строкам и перезагрузку, а не живёт в адресе карточки.
// Подписка через useSyncExternalStore — как выбор в bulk-select: на сервере
// фильтра нет, в браузере он читается из sessionStorage без каскада эффектов.
const FILTER_KEY = "kepwise-roster-filter-vehicle";
const FILTER_CHANGED = "kepwise-roster-filter-changed";

// Ключ хранилища — на фирму/локацию (`filterScope`): смена места пересоздаёт
// колонку (решение № 14), и чип прежней фирмы не должен остаться нажатым.
const filterKey = (scope?: string) => (scope ? `${FILTER_KEY}:${scope}` : FILTER_KEY);

/** В хранилище — JSON только непустых осей; без осей ключа нет. */
function serialize(f: Filter): string {
  const o: Partial<Filter> = {};
  if (f.stage) o.stage = f.stage;
  if (f.fuel) o.fuel = f.fuel;
  if (f.loc) o.loc = f.loc;
  return Object.keys(o).length ? JSON.stringify(o) : "";
}
function readFilter(key: string): string {
  try {
    return sessionStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
function writeFilter(key: string, value: string) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    // Без хранилища фильтр просто не переживёт перезагрузку.
  }
  window.dispatchEvent(new Event(FILTER_CHANGED));
}
function subscribeFilter(cb: () => void) {
  window.addEventListener(FILTER_CHANGED, cb);
  return () => window.removeEventListener(FILTER_CHANGED, cb);
}
function parseStored(raw: string): Partial<Filter> {
  if (!raw) return {};
  try {
    const o = JSON.parse(raw);
    return o && typeof o === "object" ? (o as Partial<Filter>) : {};
  } catch {
    return {};
  }
}

/**
 * `"all"` — чипы (телефон и прежняя колонка); `"active"` — без чипов, только метка
 * активного фильтра: тогда `clearFilterLabel` обязателен (доступное имя кнопки ✕ —
 * шаблон с `{label}`, готовая строка с сервера: i18n в клиент не уезжает).
 */
type ChipsProps =
  | { chips?: "all"; clearFilterLabel?: string }
  | { chips: "active"; clearFilterLabel: string };

export function FleetSearchList({
  cards,
  placeholder,
  empty,
  noResults,
  emptyForFilter,
  emptyForLoc,
  bulk,
  activeBase,
  filters,
  chips = "all",
  clearFilterLabel,
  syncParam,
  filterScope,
  className,
  dialogClassName,
  header,
  actions,
  footer,
}: {
  cards: FleetCard[];
  placeholder: string;
  /** Список действительно пуст (нет ни одной машины). */
  empty: string;
  /** Есть машины, но поиск ничего не нашёл. */
  noResults: string;
  /** Чип выбран, а машин в таком состоянии нет (колонка ПК). */
  emptyForFilter?: string;
  /** «Все локации»: выбран только чип локации, а в депо машин нет (E1, 08.10). */
  emptyForLoc?: string;
  /** Массовый перевод: только когда у компании есть куда переводить и есть право. */
  bulk?: { labels: Record<string, string>; locations: DepotInfo[]; currentId: string };
  /** Колонка ПК: строка, чей `key` стоит в адресе после этого префикса, подсвечена. */
  activeBase?: string;
  /**
   * Колонка ПК: чипы стадий и тумблер топлива; счётчики — по тегам строк.
   * `locs` — «Все локации»: чип «Все» и депо (ключ — id депо, тег строки `loc:<id>`).
   */
  filters?: { stages: FleetFilterChip[]; fuel: FleetFilterChip[]; locs?: { all: string; items: FleetFilterChip[] } };
  /** Колонка ПК: на корне раздела (`activeBase` без слэша) фильтр берётся из этих параметров адреса. */
  syncParam?: { stage: string; fuel: string; loc?: string };
  /** Колонка ПК: id фирмы/локации — сохранённый фильтр не переезжает в другую фирму. */
  filterScope?: string;
  /** Класс корня — страница прячет свой список на ПК, когда есть колонка. */
  className?: string;
  /** Класс диалога массового перевода (портал в body): страница — `xl:hidden`, колонка — `hidden xl:flex`. */
  dialogClassName?: string;
  /** Колонка ПК: строка заголовка раздела — неподвижна вместе с поиском и чипами, строки прокручиваются под ней. */
  header?: ReactNode;
  /** Колонка ПК: кнопки раздела («Добавить», «Передача») — сразу под шапкой, тоже неподвижны. */
  actions?: ReactNode;
  /** Колонка ПК: хвост под строками (архив) — в той же прокрутке, что и строки. */
  footer?: ReactNode;
} & ChipsProps) {
  // Выбор — на фирму/локацию (`bulk.currentId`), как фильтр колонки: галочки
  // другой локации в этом списке невидимы и в панель не попадают (U-1, 04.10).
  const sel = useBulkSelection("vehicle", bulk?.currentId);
  const rowsRef = useRef<HTMLDivElement>(null);
  const extraActions = useBulkExtraActions("vehicle");
  const [q, setQ] = useState("");
  const pathname = usePathname();
  // Переход на «Добавить» сбрасывает строку поиска (U-4, 04.10): на ПК колонка
  // живёт в layout и переживает переход, и новая запись после сохранения была
  // бы скрыта старым поиском. Сброс — при смене адреса прямо в рендере (образец
  // React «adjusting state on prop change»), без эффекта и лишней отрисовки.
  const [seenPath, setSeenPath] = useState(pathname);
  if (pathname !== seenPath) {
    setSeenPath(pathname);
    if (pathname === `${BULK_LIST_PATH.vehicle}/new`) setQ("");
  }
  const router = useRouter();
  const searchParams = useSearchParams();
  const key = filterKey(filterScope);
  const readStored = useCallback(() => readFilter(key), [key]);
  const storedRaw = useSyncExternalStore(subscribeFilter, readStored, () => "");

  // Только значения из `filters` — и из адреса, и из хранилища: `?stage=foo`
  // или чужое топливо значат «без фильтра по этой оси», и в хранилище такое не
  // пишется. Оси независимы: мусор в одной не гасит другую.
  const validStage = useMemo(() => new Set((filters?.stages ?? []).map((f) => f.key)), [filters]);
  const validFuel = useMemo(() => new Set((filters?.fuel ?? []).map((f) => f.key)), [filters]);
  const validLoc = useMemo(() => new Set((filters?.locs?.items ?? []).map((f) => f.key)), [filters]);
  const accept = (f: Partial<Filter> | null | undefined): Filter => ({
    stage: f?.stage && validStage.has(f.stage) ? f.stage : "",
    fuel: f?.fuel && validFuel.has(f.fuel) ? f.fuel : "",
    loc: f?.loc && validLoc.has(f.loc) ? f.loc : "",
  });
  const stored = accept(parseStored(storedRaw));

  // Корень раздела: адрес — источник фильтра (ссылки `?stage=&fuel=` и плитки
  // обзора работают как на телефоне); вне корня — сохранённое состояние.
  const root = activeBase ? activeBase.replace(/\/$/, "") : null;
  const onRoot = root !== null && pathname === root && Boolean(syncParam);
  const urlFilter =
    onRoot && syncParam
      ? accept({
          stage: searchParams?.get(syncParam.stage) ?? "",
          fuel: searchParams?.get(syncParam.fuel) ?? "",
          loc: syncParam.loc ? searchParams?.get(syncParam.loc) ?? "" : "",
        })
      : null;
  const filter: Filter = filters ? (urlFilter ?? stored) : NONE;
  // С корня фильтр уходит в состояние — клик по строке его не теряет.
  const urlSerialized = urlFilter ? serialize(urlFilter) : null;
  useEffect(() => {
    if (urlSerialized !== null && urlSerialized !== readFilter(key)) writeFilter(key, urlSerialized);
  }, [urlSerialized, key]);

  // Адрес корня с фильтрами — тот же вид, что строит страница (`buildHref`).
  function setFilter(next: Filter) {
    if (onRoot && root && syncParam) {
      const qs = new URLSearchParams();
      if (next.stage) qs.set(syncParam.stage, next.stage);
      if (next.fuel) qs.set(syncParam.fuel, next.fuel);
      if (next.loc && syncParam.loc) qs.set(syncParam.loc, next.loc);
      const s = qs.toString();
      router.replace(s ? `${root}?${s}` : root, { scroll: false });
    } else {
      writeFilter(key, serialize(next));
    }
  }

  const stageLabel = filter.stage ? filters?.stages.find((f) => f.key === filter.stage)?.label : undefined;
  const fuelLabel = filter.fuel ? filters?.fuel.find((f) => f.key === filter.fuel)?.label : undefined;

  const activeKey =
    activeBase && pathname.startsWith(activeBase) ? pathname.slice(activeBase.length).split("/")[0] : null;
  // Выбранная строка видна сразу после загрузки, даже если она ниже сгиба.
  // Ref стабильный: иначе каждый символ поиска заново прокручивал бы колонку.
  // В колонке ПК прокручивается только контейнер строк (шапка над ним не едет),
  // поэтому отступа под шапку не нужно: «nearest» двигает сам контейнер строк.
  const revealActive = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const reveal = () => el.scrollIntoView?.({ block: "nearest" });
    reveal();
    // В стекле карточки вне экрана стоят заглушками (content-visibility: auto,
    // globals.css) и раскрываются уже ПОСЛЕ первой прокрутки, сдвигая строку
    // на сотни пикселей (замер 04.10: верх строки 1083 px при высоте колонки
    // 850; через кадр ещё рано, через секунду — поздно). Доводим по факту:
    // ResizeObserver на контейнере строк срабатывает, когда заглушки выросли.
    // Окно короткое, чтобы не спорить с прокруткой человека.
    const rows = el.parentElement;
    if (rows && typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(reveal);
      ro.observe(rows);
      window.setTimeout(() => ro.disconnect(), 1200);
    }
  }, []);

  const has = (c: FleetCard, tag: string) => Boolean(c.tags?.includes(tag));
  const locTagOf = (id: string) => `loc:${id}`;
  // Выбранная локация сужает всё остальное: числа стадий и ⚡ — по её машинам.
  const inLoc = (c: FleetCard) => !filter.loc || has(c, locTagOf(filter.loc));
  // Счётчики стадий — по «электро-срезу», когда тумблер включён (как плитки
  // страницы); «Электро» — по всему парку, он от стадии не зависит.
  const stageCount = (stage: string) =>
    cards.filter((c) => inLoc(c) && has(c, stage) && (!filter.fuel || has(c, filter.fuel))).length;
  const fuelCount = (fuel: string) => cards.filter((c) => inLoc(c) && has(c, fuel)).length;
  // Чип локации — все машины депо, как «с числом машин» в спеке; депо с нулём остаётся.
  const locCount = (id: string) => cards.filter((c) => has(c, locTagOf(id))).length;

  const query = q.trim().toLowerCase();
  const filtered = filter.stage || filter.fuel || filter.loc;
  // Открытая карточка видна в колонке и при чужом фильтре: человек открыл
  // ссылку на дизель, а тумблер «Электро» остался с прошлого раза, — строка
  // с подсветкой остаётся, иначе выбранного нет в списке.
  const byFilter = filtered
    ? cards.filter(
        (c) =>
          c.key === activeKey ||
          ((!filter.stage || has(c, filter.stage)) && (!filter.fuel || has(c, filter.fuel)) && inLoc(c)),
      )
    : cards;
  const shown = query ? byFilter.filter((c) => c.haystack.includes(query)) : byFilter;

  // Поиск, чипы и панель выбора — один блок: на телефоне он просто в потоке,
  // в колонке ПК стоит неподвижно вместе с шапкой раздела над прокруткой строк.
  const head = (
    <>
      {/* Лупа внутри поля: без неё строка читается как «ещё одно поле ввода», а
          не как поиск — особенно на телефоне, где подпись не помещается. */}
      {/* В колонке (есть header) поле и чипы теснее: шапка не прокручивается,
          и каждый пиксель её высоты отнимается у строк (R22). Без header — телефон, как было. */}
      <div className={`relative ${header !== undefined ? "mb-2" : "mb-4"}`}>
        <AppIcon
          name="search"
          className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={placeholder}
          className="min-h-11 w-full rounded-xl border border-border bg-card pl-9 pr-3 text-sm outline-none ring-blue-500 focus:ring-2"
        />
      </div>
      {filters?.locs && (
        // «Все локации»: чипы депо стоят всегда (и при `chips="active"`): плиток
        // дашборда по локации нет, а депо с нулём должно быть видно.
        <div className="no-scrollbar mb-2 flex flex-nowrap gap-2 overflow-x-auto text-sm">
          {[{ key: "", label: filters.locs.all }, ...filters.locs.items].map((f) => {
            const pressed = filter.loc === f.key;
            return (
              <button
                key={f.key || "all"}
                type="button"
                aria-pressed={pressed}
                onClick={() => setFilter({ ...filter, loc: f.key })}
                className={`flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 font-medium transition-colors ${
                  pressed ? "bg-accent/10 text-accent ring-1 ring-accent" : "bg-card text-muted-foreground hover:bg-muted"
                }`}
              >
                <span className="tabular-nums">{f.key ? locCount(f.key) : cards.length}</span>
                {f.label}
              </button>
            );
          })}
        </div>
      )}
      {filters && chips === "active" && (stageLabel || fuelLabel) && (
        // Без aria-pressed: это не переключатель, а снятие фильтра (сторож qa:desktop
        // считает aria-pressed признаком чипа-фильтра). Каждая метка снимает свою
        // ось, вторая сохраняется.
        <div className="mb-2 flex flex-wrap gap-2 text-sm">
          {stageLabel && (
            <button
              type="button"
              aria-label={clearFilterLabel?.replace("{label}", stageLabel)}
              onClick={() => setFilter({ ...filter, stage: "" })}
              className="flex min-h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-accent/10 px-3 font-medium text-accent ring-1 ring-accent transition-colors hover:bg-accent/20"
            >
              {stageLabel} ✕
            </button>
          )}
          {fuelLabel && (
            <button
              type="button"
              aria-label={clearFilterLabel?.replace("{label}", fuelLabel)}
              onClick={() => setFilter({ ...filter, fuel: "" })}
              className="flex min-h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-success/10 px-3 font-medium text-success ring-1 ring-success transition-colors hover:bg-success/20"
            >
              {fuelLabel} ✕
            </button>
          )}
        </div>
      )}
      {filters && chips === "all" && (
        // Одна полоса чипов с горизонтальной прокруткой (решение R22, 04.10):
        // шапка колонки не прокручивается, и сетка 3×2 съедала треть окна; пять стадий и
        // «Электро» в ряд, как у оглавления карточки. Тап по нажатому чипу
        // сбрасывает только свою ось.
        <div className="no-scrollbar mb-2 flex flex-nowrap gap-2 overflow-x-auto text-sm">
          {filters.stages.map((f) => {
            const pressed = filter.stage === f.key;
            return (
              <button
                key={f.key}
                type="button"
                aria-pressed={pressed}
                onClick={() => setFilter({ ...filter, stage: pressed ? "" : f.key })}
                className={`flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 font-medium transition-colors ${
                  pressed ? "bg-accent/10 text-accent ring-1 ring-accent" : "bg-card text-muted-foreground hover:bg-muted"
                }`}
              >
                <span className="tabular-nums">{stageCount(f.key)}</span>
                {f.label}
              </button>
            );
          })}
          {filters.fuel.map((f) => {
            const pressed = filter.fuel === f.key;
            return (
              <button
                key={f.key}
                type="button"
                aria-pressed={pressed}
                onClick={() => setFilter({ ...filter, fuel: pressed ? "" : f.key })}
                className={`flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 font-medium transition-colors ${
                  pressed ? "bg-success/10 text-success ring-1 ring-success" : "bg-card text-muted-foreground hover:bg-muted"
                }`}
              >
                <span className="tabular-nums">{fuelCount(f.key)}</span>
                <AppIcon name="zap" className="size-3" />
                {f.label}
              </button>
            );
          })}
        </div>
      )}
      {/* Отступ снизу в режиме выбора: нижняя панель не должна накрывать
          последнюю карточку — до неё человек не долистает. */}
      {bulk && sel.active && (
        <BulkMoveBar
          kind="vehicle"
          // В панель — только id из этого списка: архивные и чужие (другая
          // локация в соседней вкладке) до диалога не доходят (U-1).
          ids={sel.ids.filter((id) => Object.hasOwn(bulk.labels, id))}
          labels={bulk.labels}
          locations={bulk.locations}
          currentId={bulk.currentId}
          onCancel={sel.exit}
          onDone={sel.exit}
          dialogClassName={dialogClassName}
          extraActions={extraActions}
        />
      )}
    </>
  );

  // Строки (с текстом «пусто»): на телефоне — в потоке страницы, в колонке ПК —
  // внутри собственной прокрутки под неподвижной шапкой.
  const rows = (
    <div className="stagger space-y-3">
      {shown.length ? (
        shown.map((c) =>
          bulk && sel.active ? (
            <SelectableCard
              key={c.key}
              selected={sel.ids.includes(c.key)}
              disabled={sel.atLimit && !sel.ids.includes(c.key)}
              onToggle={() => sel.toggle(c.key)}
            >
              {c.node}
            </SelectableCard>
          ) : c.key === activeKey ? (
            <div key={c.key} ref={revealActive} aria-current="page" className="rounded-2xl ring-2 ring-accent">
              {c.node}
            </div>
          ) : (
            <div key={c.key}>{c.node}</div>
          ),
        )
      ) : (
        <p className="rounded-2xl bg-card p-6 text-center text-sm text-muted-foreground">
          {/* Парк без машин при нажатом чипе — всё равно «пока нет», а не
              «в этом состоянии нет» (E-2, 04.10). */}
          {/* Только чип локации, а депо пусто — «в этой локации машин нет»:
              состояния никто не выбирал (E1, 08.10). */}
          {query
            ? noResults
            : filtered && emptyForFilter && cards.length > 0
              ? filter.loc && !filter.stage && !filter.fuel && emptyForLoc
                ? emptyForLoc
                : emptyForFilter
              : empty}
        </p>
      )}
    </div>
  );

  // Колонка ПК (есть header): шапка — заголовок, поиск, чипы — и кнопки раздела
  // стоят на месте, прокручиваются только строки с архивом (просьба владельца
  // 04.10). Раньше шапка липла внутри прокручиваемой колонки и требовала
  // непрозрачной заливки: размытие под липким элементом в прокрутке Chrome не
  // рисует, и строки читались сквозь неё. Теперь под шапкой ничего не едет, и
  // у колонки тот же фон страницы, что у меню слева. Корень — flex-колонка на
  // всю высоту aside (SplitView); `xl:pb-24` у прокрутки — запас под плавающие
  // кнопки чата, `scroll-pb-24` — чтобы выбранная строка не вставала под них,
  // `pt-1`/`scroll-pt-1` — рамка выбранной первой строки не срезана краем.
  // На телефоне шапки нет, и разметка прежняя.
  if (header === undefined) {
    return (
      <div className={className}>
        {head}
        {actions}
        {rows}
        {footer}
      </div>
    );
  }
  return (
    <div
      // Колёсико над шапкой (заголовок, поиск, чипы, кнопки) тоже листает строки:
      // шапка стоит вне прокрутки, и при низком окне она занимает две трети
      // колонки — без этого «скролл не работает» (владелец 04.10). Над самими
      // строками браузер листает сам, туда не вмешиваемся.
      onWheel={(e) => {
        const s = rowsRef.current;
        if (!s || s.contains(e.target as Node)) return;
        s.scrollTop += e.deltaY;
      }}
      className={`${className ? `${className} ` : ""}xl:flex xl:min-h-0 xl:flex-1 xl:flex-col`}>
      <div className="shrink-0 -mx-3 px-3">
        {/* Пункт «⋯ → Список (PDF)» в шапке следует выбранному чипу локации (U5). */}
        <ListLocContext.Provider value={filter.loc}>{header}</ListLocContext.Provider>
        {head}
      </div>
      {actions}
      <div ref={rowsRef} className="desk-scroll xl:min-h-0 xl:flex-1 xl:overflow-y-auto xl:-mx-3 xl:px-3 xl:pt-1 xl:pb-24 xl:scroll-pt-1 xl:scroll-pb-24">
        {rows}
        {footer}
      </div>
    </div>
  );
}
