"use client";

// Живой поиск по сотрудникам. Устроен как поиск в автопарке (fleet-search-list):
// карточки приходят уже отрисованными с сервера, в клиент уезжает только строка
// для сравнения — i18n и личные данные в клиентский бандл не утекают.
//
// На ПК (03.10) тот же компонент стоит колонкой слева от карточки
// (`employees/@list/default.tsx`) и получает три необязательных пропса:
// `activeBase` — подсветка выбранной строки по адресу, `filters` — чипы
// статуса с клиентским фильтром по тегам строк, `syncParam` — на корне раздела
// фильтр читается из адреса (`?status=`), чтобы счётчики обзора и ссылки
// работали как на телефоне. Без этих пропсов разметка — прежняя, телефонная.
// `chips="active"` (дашборды ПК, задача 9): чипов нет — фильтр ставит плитка
// дашборда, а под поиском остаётся метка активного фильтра «Отпуск ✕».
// «Все локации» (07.10): вторая ось — локация (`locs`, тег строки `loc:<депо>`,
// параметр `locParam` на корне); её чипы «Все · <депо> …» стоят всегда, и депо
// с нулём не пропадает. Без `locs` разметка прежняя.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ListLocContext } from "@/components/locations/list-loc-context";
import { AppIcon } from "@/components/ui/app-icon";
import { SelectableCard, useBulkSelection } from "@/components/locations/bulk-select";
import { BULK_LIST_PATH } from "@/lib/locations/bulk";
import { BulkMoveBar } from "@/components/locations/bulk-move-bar";
import { useBulkExtraActions } from "@/components/locations/bulk-extra-actions";
import type { DepotInfo } from "@/lib/auth/active-org";

/** Статус строки на сегодня — тег для фильтра (страница по `?status=`, колонка ПК по чипам). */
export type EmployeeStatus = "available" | "vacation" | "sick";

/** `tags` — статус строки (`EmployeeStatus`), в «Все локации» ещё `loc:<депо>`. */
export type EmployeeCard = { key: string; haystack: string; node: ReactNode; tags?: string[] };

// Фильтр колонки — её клиентское состояние (решение прогулки 03.10 № 6):
// переживает клики по строкам и перезагрузку, а не живёт в адресе карточки.
// Подписка через useSyncExternalStore — как выбор в bulk-select: на сервере
// фильтра нет, в браузере он читается из sessionStorage без каскада эффектов.
const FILTER_KEY = "kepwise-roster-filter-employee";
// Локация («Все локации») — своя ось со своим ключом: статус в прежнем ключе не меняется.
const LOC_KEY = "kepwise-roster-filter-employee-loc";
const FILTER_CHANGED = "kepwise-roster-filter-changed";

// Ключ хранилища — на фирму/локацию (`filterScope`): смена места пересоздаёт
// колонку (решение № 14), и чип прежней фирмы не должен остаться нажатым.
const filterKey = (scope?: string) => (scope ? `${FILTER_KEY}:${scope}` : FILTER_KEY);
const locKey = (scope?: string) => (scope ? `${LOC_KEY}:${scope}` : LOC_KEY);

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

/**
 * `"all"` — чипы (телефон и прежняя колонка); `"active"` — без чипов, только метка
 * активного фильтра: тогда `clearFilterLabel` обязателен (доступное имя кнопки ✕ —
 * шаблон с `{label}`, готовая строка с сервера: i18n в клиент не уезжает).
 */
type ChipsProps =
  | { chips?: "all"; clearFilterLabel?: string }
  | { chips: "active"; clearFilterLabel: string };

export function EmployeeSearchList({
  cards,
  placeholder,
  empty,
  noResults,
  emptyForFilter,
  bulk,
  activeBase,
  filters,
  locs,
  locParam,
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
  cards: EmployeeCard[];
  placeholder: string;
  /** Список действительно пуст (нет ни одного человека или фильтр статуса). */
  empty: string;
  /** Люди есть, но поиск ничего не нашёл. */
  noResults: string;
  /** Чип статуса выбран, а людей с таким статусом нет (колонка ПК). */
  emptyForFilter?: string;
  /** Массовый перевод: только когда есть куда переводить и есть право. */
  bulk?: { labels: Record<string, string>; locations: DepotInfo[]; currentId: string };
  /** Колонка ПК: строка, чей `key` стоит в адресе после этого префикса, подсвечена. */
  activeBase?: string;
  /** Колонка ПК: чипы статуса, фильтруют по `tags` строк. */
  filters?: { status: string; label: string; n: number }[];
  /** «Все локации»: чип «Все» и депо (ключ — id депо, тег строки `loc:<id>`). */
  locs?: { all: string; items: { key: string; label: string }[] };
  /** Колонка ПК: на корне раздела (`activeBase` без слэша) фильтр берётся из этого параметра адреса. */
  syncParam?: string;
  /** «Все локации»: параметр адреса оси локации на корне раздела (`?loc=`). */
  locParam?: string;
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
  const sel = useBulkSelection("employee", bulk?.currentId);
  const rowsRef = useRef<HTMLDivElement>(null);
  const extraActions = useBulkExtraActions("employee");
  const [q, setQ] = useState("");
  const pathname = usePathname();
  // Переход на «Добавить» сбрасывает строку поиска (U-4, 04.10): на ПК колонка
  // живёт в layout и переживает переход, и новая запись после сохранения была
  // бы скрыта старым поиском. Сброс — при смене адреса прямо в рендере (образец
  // React «adjusting state on prop change»), без эффекта и лишней отрисовки.
  const [seenPath, setSeenPath] = useState(pathname);
  if (pathname !== seenPath) {
    setSeenPath(pathname);
    if (pathname === `${BULK_LIST_PATH.employee}/new`) setQ("");
  }
  const router = useRouter();
  const searchParams = useSearchParams();
  const key = filterKey(filterScope);
  const readStored = useCallback(() => readFilter(key), [key]);
  const storedRaw = useSyncExternalStore(subscribeFilter, readStored, () => "");
  const lKey = locKey(filterScope);
  const readStoredLoc = useCallback(() => readFilter(lKey), [lKey]);
  const storedLocRaw = useSyncExternalStore(subscribeFilter, readStoredLoc, () => "");

  // Только статус из `filters` — и из адреса, и из хранилища: `?status=foo`
  // или закладка `?status=sick` у провайдера (чипа «Больничный» у него нет)
  // значат «без фильтра», и в хранилище такое не пишется.
  const valid = useMemo(() => new Set((filters ?? []).map((f) => f.status)), [filters]);
  const accept = (v: string | null | undefined) => (v && valid.has(v) ? v : "");
  const stored = accept(storedRaw);

  // Корень раздела: адрес — источник фильтра (ссылки `?status=` и счётчики
  // обзора работают как на телефоне); вне корня — сохранённое состояние.
  const root = activeBase ? activeBase.replace(/\/$/, "") : null;
  const onRoot = root !== null && pathname === root && Boolean(syncParam);
  const urlFilter = onRoot && syncParam ? accept(searchParams?.get(syncParam)) : null;
  const filter = filters ? (urlFilter ?? stored) : "";
  // С корня фильтр уходит в состояние — клик по строке его не теряет.
  useEffect(() => {
    if (urlFilter !== null && urlFilter !== readFilter(key)) writeFilter(key, urlFilter);
  }, [urlFilter, key]);

  // Локация — по тем же правилам: только депо из `locs`, с корня — из адреса.
  const validLoc = useMemo(() => new Set((locs?.items ?? []).map((f) => f.key)), [locs]);
  const acceptLoc = (v: string | null | undefined) => (v && validLoc.has(v) ? v : "");
  const urlLoc = onRoot && locParam ? acceptLoc(searchParams?.get(locParam)) : null;
  const loc = locs ? (urlLoc ?? acceptLoc(storedLocRaw)) : "";
  useEffect(() => {
    if (urlLoc !== null && urlLoc !== readFilter(lKey)) writeFilter(lKey, urlLoc);
  }, [urlLoc, lKey]);

  const activeLabel = filter ? filters?.find((f) => f.status === filter)?.label : undefined;

  // На корне адрес несёт обе оси: смена одной держит другую.
  function replaceRoot(status: string, place: string) {
    if (!root || !syncParam) return;
    const qs = new URLSearchParams();
    if (status) qs.set(syncParam, status);
    if (place && locParam) qs.set(locParam, place);
    const q = qs.toString();
    router.replace(q ? `${root}?${q}` : root, { scroll: false });
  }

  function setFilter(next: string) {
    if (onRoot && root && syncParam) {
      replaceRoot(next, loc);
    } else {
      writeFilter(key, next);
    }
  }

  function setLoc(next: string) {
    if (onRoot && root && syncParam && locParam) {
      replaceRoot(filter, next);
    } else {
      writeFilter(lKey, next);
    }
  }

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

  const query = q.trim().toLowerCase();
  // Открытая карточка видна в колонке и при чужом фильтре: человек открыл
  // ссылку на больного, а чип «Отпуск» остался с прошлого раза, — строка с
  // подсветкой остаётся, иначе выбранного нет в списке.
  const has = (c: EmployeeCard, tag: string) => Boolean(c.tags?.includes(tag));
  // Выбранная локация сужает всё остальное: числа статусов — по её людям.
  const inLoc = (c: EmployeeCard) => !loc || has(c, `loc:${loc}`);
  const byStatus =
    filter || loc
      ? cards.filter((c) => c.key === activeKey || ((!filter || has(c, filter)) && inLoc(c)))
      : cards;
  // Число на чипе статуса: в «Все локации» — по тегам строк выбранной локации,
  // иначе — готовое с сервера, как прежде.
  const statusCount = (f: { status: string; n: number }) =>
    locs ? cards.filter((c) => inLoc(c) && has(c, f.status)).length : f.n;
  const shown = query ? byStatus.filter((c) => c.haystack.includes(query)) : byStatus;

  // Поиск, чипы и панель выбора — один блок: на телефоне он просто в потоке,
  // в колонке ПК стоит неподвижно вместе с шапкой раздела над прокруткой строк.
  // В колонке (есть header) поле поиска и чипы теснее: шапка не прокручивается,
  // и каждый пиксель её высоты отнимается у строк (R22). Без header — телефон, как было.
  const head = (
    <>
      <div className={`relative ${header !== undefined ? "mb-2" : "mb-3"}`}>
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
      {locs && (
        // «Все локации»: чипы депо стоят всегда (и при `chips="active"`): плиток
        // дашборда по локации нет, а депо с нулём должно быть видно.
        <div className="no-scrollbar mb-2 flex flex-nowrap gap-2 overflow-x-auto text-sm">
          {[{ key: "", label: locs.all }, ...locs.items].map((f) => {
            const pressed = loc === f.key;
            return (
              <button
                key={f.key || "all"}
                type="button"
                aria-pressed={pressed}
                onClick={() => setLoc(f.key)}
                className={`flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 font-medium transition-colors ${
                  pressed ? "bg-accent/10 text-accent ring-1 ring-accent" : "bg-card text-muted-foreground hover:bg-muted"
                }`}
              >
                <span className="tabular-nums">{f.key ? cards.filter((c) => has(c, `loc:${f.key}`)).length : cards.length}</span>
                {f.label}
              </button>
            );
          })}
        </div>
      )}
      {filters && chips === "active" && activeLabel && (
        // Без aria-pressed: это не переключатель, а снятие фильтра (сторож qa:desktop
        // считает aria-pressed признаком чипа-фильтра).
        <div className="mb-2 flex flex-wrap gap-2">
          <button
            type="button"
            aria-label={clearFilterLabel?.replace("{label}", activeLabel)}
            onClick={() => setFilter("")}
            className="flex min-h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-accent/10 px-3 text-sm font-medium text-accent ring-1 ring-accent transition-colors hover:bg-accent/20"
          >
            {activeLabel} ✕
          </button>
        </div>
      )}
      {filters && chips === "all" && (
        <div className="no-scrollbar mb-2 flex flex-nowrap gap-2 overflow-x-auto">
          {filters.map((f) => {
            const pressed = filter === f.status;
            return (
              <button
                key={f.status}
                type="button"
                aria-pressed={pressed}
                onClick={() => setFilter(pressed ? "" : f.status)}
                className={`flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm font-medium transition-colors ${
                  pressed ? "bg-accent/10 text-accent ring-1 ring-accent" : "bg-card text-muted-foreground hover:bg-muted"
                }`}
              >
                <span className="tabular-nums">{statusCount(f)}</span>
                {f.label}
              </button>
            );
          })}
        </div>
      )}
      {bulk && sel.active && (
        <BulkMoveBar
          kind="employee"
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
    <div className="stagger space-y-2">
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
          {/* Фирма без сотрудников при нажатом чипе — всё равно «пока нет»,
              а не «по этому фильтру никого» (E-2, 04.10). */}
          {query ? noResults : (filter || loc) && emptyForFilter && cards.length > 0 ? emptyForFilter : empty}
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
        <ListLocContext.Provider value={loc}>{header}</ListLocContext.Provider>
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
