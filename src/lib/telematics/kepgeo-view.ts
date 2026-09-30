// Что показывает шторка карты KEPgeo — в адресе (просьба владельца 27.09):
// все разделы живут в одной шторке поверх карты, карта не перезагружается, а
// «назад» в браузере возвращает прежнюю вкладку. Адрес — единственный
// источник правды: вкладки меняют его `pushState`, фильтр событий —
// `replaceState`, экран читает его через `useSearchParams`.
//
//   /kepgeo                               — машины (список)
//   /kepgeo?history=veh_7                 — история машины в шторке
//   /kepgeo?tab=events&vehicle=veh_7&range=7d
//   /kepgeo?tab=zones | reports | journal
//
// Старые адреса (/kepgeo/events, /kepgeo/zones, /kepgeo/reports,
// /kepgeo/journal, /kepgeo/veh_7/history) не пропадают — ведут сюда же.
import { DEFAULT_EVENTS_RANGE, isEventsRange, type EventsRange } from "./kepgeo-events";

export type KepgeoTab = "map" | "events" | "zones" | "reports" | "journal" | "locks";

export const KEPGEO_TABS: readonly KepgeoTab[] = ["map", "events", "zones", "reports", "journal", "locks"];

/**
 * Вкладки в ленте шторки (владелец 30.09). «События» и «Журнал» из ленты
 * убраны — живут в каждой машине: меню ⋯ → «События» / «Действия», адреса
 * `?tab=events&vehicle=…` и `?tab=journal&vehicle=…` рабочие, возврат —
 * «← Машины». На месте журнала — «Блокировки»: графики всего парка разом.
 */
export const KEPGEO_SHOWN_TABS: readonly KepgeoTab[] = ["map", "zones", "reports", "locks"];

/** Подписи вкладок: первая — «Машины» (список), не «Карта» — карта видна всегда. */
export const KEPGEO_TAB_LABEL: Record<KepgeoTab, string> = {
  map: "kgTabVehicles",
  events: "kgEventsTitle",
  zones: "kgTabZones",
  reports: "kgTabReports",
  journal: "kgActionsTitle",
  locks: "kgTabLocks",
};

export interface KepgeoView {
  tab: KepgeoTab;
  /** veh_N — открыта история этой машины (только во вкладке «Машины»). */
  history: string | null;
  /** Машина событий или «Действий» (журнала). */
  vehicle: string | null;
  /** Период событий. */
  range: EventsRange;
}

const ID_MAX = 64;

interface ParamsLike {
  get(name: string): string | null;
}

function cleanId(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim();
  return v && v.length <= ID_MAX ? v : null;
}

export function isKepgeoTab(v: unknown): v is KepgeoTab {
  return typeof v === "string" && (KEPGEO_TABS as readonly string[]).includes(v);
}

/** Разбор адреса. Незнакомое и лишнее — молча к умолчаниям, а не к ошибке. */
export function parseKepgeoView(sp: ParamsLike | null | undefined): KepgeoView {
  const rawTab = sp?.get("tab") ?? null;
  const tab: KepgeoTab = isKepgeoTab(rawTab) ? rawTab : "map";
  const range = sp?.get("range") ?? null;
  return {
    tab,
    history: tab === "map" ? cleanId(sp?.get("history")) : null,
    vehicle: tab === "events" || tab === "journal" ? cleanId(sp?.get("vehicle")) : null,
    range: tab === "events" && isEventsRange(range) ? range : DEFAULT_EVENTS_RANGE,
  };
}

/** Адрес вида: только то, что отличается от умолчаний, чтобы ссылка была короткой. */
export function kepgeoHref(view: Partial<KepgeoView>): string {
  const tab = view.tab && isKepgeoTab(view.tab) ? view.tab : "map";
  const qs = new URLSearchParams();
  if (tab !== "map") qs.set("tab", tab);
  if (tab === "map") {
    const h = cleanId(view.history);
    if (h) qs.set("history", h);
  }
  if (tab === "events" || tab === "journal") {
    const v = cleanId(view.vehicle);
    if (v) qs.set("vehicle", v);
  }
  if (tab === "events") {
    if (view.range && view.range !== DEFAULT_EVENTS_RANGE && isEventsRange(view.range)) qs.set("range", view.range);
  }
  const q = qs.toString();
  return q ? `/kepgeo?${q}` : "/kepgeo";
}

/** Одинаков ли вид (для «не класть в историю браузера тот же адрес второй раз»). */
export function sameView(a: KepgeoView, b: KepgeoView): boolean {
  return a.tab === b.tab && a.history === b.history && a.vehicle === b.vehicle && a.range === b.range;
}

/** Фильтр ленты событий — машина и период. */
export type EventsFilter = Pick<KepgeoView, "vehicle" | "range">;

/**
 * Последний фильтр событий переживает уход на другую вкладку (аудит 27.09,
 * M2). Лента остаётся смонтированной скрытой, и раньше вне вкладки она
 * получала умолчания из адреса: лишний запрос к провайдеру и потерянный
 * фильтр при возврате. Пока открыта вкладка событий — правда в адресе; вне
 * её — последнее, что было. Тот же объект, если ничего не поменялось (для
 * паттерна «состояние из пропсов» без лишней перерисовки).
 */
export function rememberEventsFilter(view: KepgeoView, last: EventsFilter): EventsFilter {
  if (view.tab !== "events") return last;
  if (view.vehicle === last.vehicle && view.range === last.range) return last;
  return { vehicle: view.vehicle, range: view.range };
}
