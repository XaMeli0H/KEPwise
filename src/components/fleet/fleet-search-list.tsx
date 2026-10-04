"use client";

// Живой поиск по парку: фильтрация после каждого символа по всем полям сразу
// (госномер, парковый №, марка, модель, год, водитель, тур, статус, топливо).
// Карточки приходят уже отрендеренными с сервера — i18n в клиент не утекает.
//
// На ПК (03.10) тот же компонент стоит колонкой слева от карточки
// (`fleet/@list/default.tsx`) и получает необязательные пропсы: `activeBase` —
// подсветка выбранной строки по адресу, `filters` — чипы пяти стадий и
// тумблер «Электро» с клиентским фильтром по тегам строк (две оси, сочетаются,
// как `?stage=&fuel=` на телефоне), `syncParam` — на корне раздела фильтр
// читается из адреса и ведёт его. Без этих пропсов разметка — прежняя, телефонная.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { SelectableCard, useBulkSelection } from "@/components/locations/bulk-select";
import { BULK_LIST_PATH } from "@/lib/locations/bulk";
import { BulkMoveBar } from "@/components/locations/bulk-move-bar";
import type { DepotInfo } from "@/lib/auth/active-org";

export type FleetCard = { key: string; haystack: string; node: ReactNode; tags?: string[] };

/** Чип фильтра: ключ — тег строки, подпись готовая с сервера. */
export type FleetFilterChip = { key: string; label: string };

/** Две оси фильтра: стадия и топливо; пустая строка — без фильтра по оси. */
type Filter = { stage: string; fuel: string };
const NONE: Filter = { stage: "", fuel: "" };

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

export function FleetSearchList({
  cards,
  placeholder,
  empty,
  noResults,
  emptyForFilter,
  bulk,
  activeBase,
  filters,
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
  /** Массовый перевод: только когда у компании есть куда переводить и есть право. */
  bulk?: { labels: Record<string, string>; locations: DepotInfo[]; currentId: string };
  /** Колонка ПК: строка, чей `key` стоит в адресе после этого префикса, подсвечена. */
  activeBase?: string;
  /** Колонка ПК: чипы стадий и тумблер топлива; счётчики — по тегам строк. */
  filters?: { stages: FleetFilterChip[]; fuel: FleetFilterChip[] };
  /** Колонка ПК: на корне раздела (`activeBase` без слэша) фильтр берётся из этих параметров адреса. */
  syncParam?: { stage: string; fuel: string };
  /** Колонка ПК: id фирмы/локации — сохранённый фильтр не переезжает в другую фирму. */
  filterScope?: string;
  /** Класс корня — страница прячет свой список на ПК, когда есть колонка. */
  className?: string;
  /** Класс диалога массового перевода (портал в body): страница — `xl:hidden`, колонка — `hidden xl:flex`. */
  dialogClassName?: string;
  /** Колонка ПК: строка заголовка раздела — липкая у верха вместе с поиском и чипами. */
  header?: ReactNode;
  /** Колонка ПК: кнопки раздела («Добавить», «Передача») — сразу под липкой шапкой, уезжают со списком (R22). */
  actions?: ReactNode;
  /** Колонка ПК: хвост под строками (архив) — внутри корня, чтобы липкая шапка держалась до конца колонки. */
  footer?: ReactNode;
}) {
  // Выбор — на фирму/локацию (`bulk.currentId`), как фильтр колонки: галочки
  // другой локации в этом списке невидимы и в панель не попадают (U-1, 04.10).
  const sel = useBulkSelection("vehicle", bulk?.currentId);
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
  const accept = (f: Partial<Filter> | null | undefined): Filter => ({
    stage: f?.stage && validStage.has(f.stage) ? f.stage : "",
    fuel: f?.fuel && validFuel.has(f.fuel) ? f.fuel : "",
  });
  const stored = accept(parseStored(storedRaw));

  // Корень раздела: адрес — источник фильтра (ссылки `?stage=&fuel=` и плитки
  // обзора работают как на телефоне); вне корня — сохранённое состояние.
  const root = activeBase ? activeBase.replace(/\/$/, "") : null;
  const onRoot = root !== null && pathname === root && Boolean(syncParam);
  const urlFilter =
    onRoot && syncParam
      ? accept({ stage: searchParams?.get(syncParam.stage) ?? "", fuel: searchParams?.get(syncParam.fuel) ?? "" })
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
      const s = qs.toString();
      router.replace(s ? `${root}?${s}` : root, { scroll: false });
    } else {
      writeFilter(key, serialize(next));
    }
  }

  const activeKey =
    activeBase && pathname.startsWith(activeBase) ? pathname.slice(activeBase.length).split("/")[0] : null;
  // Выбранная строка видна сразу после загрузки, даже если она ниже сгиба.
  // Ref стабильный: иначе каждый символ поиска заново прокручивал бы колонку.
  // Отступ прокрутки — высота липкой шапки, снятая здесь же: ref срабатывает
  // раньше эффектов, и переменная из ResizeObserver к первой прокрутке не поспела бы.
  const headRef = useRef<HTMLDivElement>(null);
  const revealActive = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const reveal = () => {
      const headH = headRef.current?.offsetHeight ?? 0;
      if (headH) el.style.scrollMarginTop = `${headH}px`;
      el.scrollIntoView?.({ block: "nearest" });
    };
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
  // Счётчики стадий — по «электро-срезу», когда тумблер включён (как плитки
  // страницы); «Электро» — по всему парку, он от стадии не зависит.
  const stageCount = (stage: string) =>
    cards.filter((c) => has(c, stage) && (!filter.fuel || has(c, filter.fuel))).length;
  const fuelCount = (fuel: string) => cards.filter((c) => has(c, fuel)).length;

  const query = q.trim().toLowerCase();
  const filtered = filter.stage || filter.fuel;
  // Открытая карточка видна в колонке и при чужом фильтре: человек открыл
  // ссылку на дизель, а тумблер «Электро» остался с прошлого раза, — строка
  // с подсветкой остаётся, иначе выбранного нет в списке.
  const byFilter = filtered
    ? cards.filter(
        (c) => c.key === activeKey || ((!filter.stage || has(c, filter.stage)) && (!filter.fuel || has(c, filter.fuel))),
      )
    : cards;
  const shown = query ? byFilter.filter((c) => c.haystack.includes(query)) : byFilter;

  // Поиск, чипы и панель выбора — один блок: на телефоне он просто в потоке,
  // в колонке ПК липнет к верху вместе с шапкой раздела.
  const head = (
    <>
      {/* Лупа внутри поля: без неё строка читается как «ещё одно поле ввода», а
          не как поиск — особенно на телефоне, где подпись не помещается. */}
      {/* В колонке (есть header) поле и чипы теснее: шапка липкая, и каждый
          пиксель её высоты отнимается у строк (R22). Без header — телефон, как было. */}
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
      {filters && (
        // Одна полоса чипов с горизонтальной прокруткой (решение R22, 04.10):
        // шапка колонки липкая, и сетка 3×2 съедала треть окна; пять стадий и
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
        />
      )}
    </>
  );

  return (
    <div className={className}>
      {/* Колонка ПК: строка заголовка, поиск и одна полоса чипов липнут к верху
          колонки (R22: кнопки раздела не липнут — они под шапкой и уезжают со
          списком, иначе шапка съедала треть окна) — при
          открытии карточки по ссылке колонка прокручена к выбранной строке, и
          поиск иначе уезжал за край (проверка 04.10, M2). Выезд на -mx-3/-mt-4
          с теми же px-3/pt-4 внутри — поля aside: липкий блок держится от
          content-box контейнера, и без этого над шапкой проезжала полоса строк
          в 1rem (как у оглавления карточки, lg:-top-6/xl:-top-4). Фон и
          заморозка — .split-head в globals.css. На телефоне шапки нет, и
          разметка прежняя. */}
      {header !== undefined ? (
        <div ref={headRef} className="split-head sticky -top-4 z-10 -mx-3 -mt-4 px-3 pt-3">
          {header}
          {head}
        </div>
      ) : (
        head
      )}
      {actions}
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
            {query ? noResults : filtered && emptyForFilter && cards.length > 0 ? emptyForFilter : empty}
          </p>
        )}
      </div>
      {footer}
    </div>
  );
}
