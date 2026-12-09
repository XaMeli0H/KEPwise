"use client";

// Экран KEPgeo: карта во весь экран, поверх — пометка свежести и круглые
// кнопки («Обновить», «Весь автопарк», «Где я»), снизу — шторка. В шторке все разделы (просьба владельца 27.09 —
// «не выкидывать на другие страницы»): вкладки Машины · События · Зоны ·
// Отчёты · Журнал и история машины. Карта одна и не пересоздаётся: зоны и
// трек истории рисуются её слоями, строки вкладок ведут к машине на ней.
//
// Шторка — со свободной высотой (use-sheet-drag.ts): тянут за ручку, шапку
// или список у верха, отпускают — она остаётся там; стрелки на ручке меняют
// высоту шагами, нажатие сворачивает/раскрывает. Высота помнится на сессию.
//
// Что открыто — в адресе (kepgeo-view.ts): вкладки адрес ЗАМЕНЯЮТ (решение
// владельца 01.10: «назад» — на прежний экран, а не на прежнюю вкладку);
// переходы из строки машины (события, действия, история) кладут адрес в
// историю, и «назад» возвращает к списку. Старые адреса разделов ведут сюда.
//
// Данные карты приходят с сервера готовыми (`MapData`), экран их только
// фильтрует и показывает. Обновление (28.09): раз в 30 с лёгкий опрос
// `GET /api/kepgeo/live`, пока вкладка видима, — он же отмечает зрителя, и
// крон держит фирму на шаге 30 с (`positions-cadence.ts`). С 16.10 (спек speed
// § 5.5) опрос сам привозит позиции и статус: метки переезжают без
// `router.refresh()`, а полный рендер — только при смене состава или когда
// ссылкам фото жить меньше 10 минут (`needsFullRefresh`).
//
// Карта живёт между вкладками (§ 5.4, `held-map.ts`): вернулся — старые метки
// сразу, в пилюле «обновляется», и один запрос живого маршрута. Ответ другой
// фирмы/области или 401/403 освобождает карту.
// Кнопка — server action с кулдауном 20 с на фирму.
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { refreshPositionsNow } from "@/lib/actions/kepgeo";
import { listZones } from "@/lib/actions/kepgeo-zones";
import { lastUserInputAt, markUserInput, onUserResume } from "@/lib/activity/user-input";
import { errorCode } from "@/lib/i18n/action-errors";
import { useMyLocation, useMyPosition, usesNativeGeo } from "@/lib/maps/my-location";
import { isHeldFor, releaseMap } from "@/lib/maps/held-map";
import { useMapBase } from "@/lib/maps/map-base";
import { useDesktopLayout } from "@/lib/layout/use-desktop";
import { useI18n } from "@/lib/i18n/context";
import type { Locale } from "@/lib/i18n/locales";
import { agoParts } from "@/lib/telematics/ago";
import type { TrackPoint } from "@/lib/telematics/kepgeo-history";
import type { EventsRange } from "@/lib/telematics/kepgeo-events";
import { KEPGEO_SHOWN_TABS, kepgeoHref, parseKepgeoView, rememberEventsFilter, type EventsFilter, type KepgeoTab, type KepgeoView } from "@/lib/telematics/kepgeo-view";
import { zoneCounts, zoneOfPoint, zoomForRadius, type KepgeoZone } from "@/lib/telematics/kepgeo-zones";
import { whenLabel } from "@/lib/telematics/when";
import { pointChip, pointLook, type MapPoint, type PointChip } from "@/lib/telematics/map";
import { needsFullRefresh, withRenderedPhotos, type KepgeoLiveResponse, type KepgeoLiveScope } from "@/lib/telematics/kepgeo-live";
import type { KepgeoMap, KepgeoStatus } from "@/lib/telematics/positions-query";
import { SCREEN_POLL_MS, STALE_AFTER_MS, freshnessStamp, screenPollPlan } from "@/lib/telematics/positions-cadence";
import { deviceOf } from "@/lib/activity/names";
import { useSheetDrag } from "@/lib/ui/use-sheet-drag";
import { AppIcon } from "@/components/ui/app-icon";
import { KepgeoTabs } from "./kepgeo-tabs";
import type { MapFocus, StopPin, TrackOverlay, ZonesDraftOverlay, ZonesOverlay } from "./live-map";
import { pointStateParts } from "./point-state";
import { ZonePlace } from "./zone-kind";

// Панели шторки (спек speed § 5.5) — отдельными кусками: грузятся, когда их
// открыли, а карта и список машин приходят первыми. SSR остаётся: по прямой
// ссылке на вкладку панель рисуется сразу.
//
// У каждой — своя граница ожидания (`loading`): без неё `next/dynamic` с SSR
// не ставит Suspense, и первое открытие панели с холодным кэшем подвешивало
// всю страницу до границы маршрута — вместо карты стоял логотип загрузки
// (ревью 16.10). Теперь ждёт только место панели в шторке. Лист машины —
// без подписи: карточка просто раскроется; его кусок ещё и греется заранее.
const loadVehicleSheet = () => import("./vehicle-sheet");
const EventsPanel = dynamic(() => import("./events-panel").then((m) => m.EventsPanel), { loading: PanelLoading });
const HistoryPanel = dynamic(() => import("./history-panel").then((m) => m.HistoryPanel), { loading: PanelLoading });
const JournalPanel = dynamic(() => import("./journal-panel").then((m) => m.JournalPanel), { loading: PanelLoading });
const LocksPanel = dynamic(() => import("./locks-panel").then((m) => m.LocksPanel), { loading: PanelLoading });
const ReportsPanel = dynamic(() => import("./reports-panel").then((m) => m.ReportsPanel), { loading: PanelLoading });
const VehicleSheet = dynamic(() => loadVehicleSheet().then((m) => m.VehicleSheet), { loading: () => null });
const ZonesPanel = dynamic(() => import("./zones-panel").then((m) => m.ZonesPanel), { loading: PanelLoading });

/** Место панели, пока её кусок грузится: строка в шторке, не логотип на всю страницу. */
function PanelLoading() {
  const { t } = useI18n();
  return <p className="py-6 text-center text-xs text-muted-foreground">{t("kgHistLoading")}</p>;
}

/** Машина в поле зрения (компания — все её организации, депо — свои): фильтр ленты событий. */
interface ZoneVehicle {
  externalId: string;
  plate: string;
}

// MapKit трогает window: только на клиенте, и не в первом байте страницы.
// Вкладка видима — своя позиция обновляется только тогда (§ 5.3: в фоне не следим).
function subscribeVisibility(cb: () => void) {
  document.addEventListener("visibilitychange", cb);
  return () => document.removeEventListener("visibilitychange", cb);
}
const pageVisible = () => document.visibilityState === "visible";
const noSubscribe = () => () => {};
const onServerFalse = () => false;

const LiveMap = dynamic(() => import("./live-map").then((m) => m.LiveMap), {
  ssr: false,
  loading: () => null,
});

/** Синк старше этого — жёлтая строка «данные не обновлялись с …». */
const SYNC_STALE_MS = STALE_AFTER_MS;
/** Ширина колонки списка на ПК (px): та же в классе `lg:w-[400px]` панели и в отступе карты. */
const DESKTOP_PANEL_PX = 400;
const SHEET_STORAGE_KEY = "kepgeo.sheet.v1";
const BODY_ID = "kg-sheet-body";

type Filter = "all" | PointChip | "none";

// «Давно без данных» — серая точка, не жёлтая: это не тревога (решение 28.09).
const CHIP_DOT: Record<Exclude<Filter, "all">, string> = {
  moving: "bg-success",
  parked: "bg-blue-500",
  long: "bg-muted-foreground/60",
  none: "bg-border",
};

export function KepgeoScreen({
  locale,
  timezone,
  today,
  status: renderedStatus,
  map: renderedMap,
  scopeVehicles,
  isEditor,
  readOnly,
  canRefresh,
  canCommand,
  canUnblock,
  canOpenVehicle,
  canEditVehicle = false,
  hasZoneEditRight,
  canEditZones,
  isDepot,
  userId,
  orgId,
  scope,
  depotNames,
}: {
  locale: Locale;
  timezone: string | null;
  /** Сегодня по поясу фирмы (пресеты отчётов, имя файла истории) — с сервера. */
  today: string;
  status: KepgeoStatus;
  map: KepgeoMap;
  /**
   * Машины в поле зрения для фильтра событий и привязки к зонам: компания —
   * все её организации, депо — только свои (одно правило, стыки 26.09).
   */
  scopeVehicles: ZoneVehicle[];
  /**
   * «Телематика: изменять» + подписка пишет (R2): только он может что-то
   * сделать в настройках подключения — ему подсказка «Подключи в Настройки →
   * Телематика» и сырой текст провайдера; остальным — «спроси администратора».
   */
  isEditor: boolean;
  readOnly: boolean;
  /** Не наблюдатель без сессии поддержки: обновление и запросы к провайдеру (R1). */
  canRefresh: boolean;
  /** «KEPgeo: изменять» + подписка пишет: команды в листе машины (183). */
  canCommand: boolean;
  /** «KEPgeo: изменять» без биллинга: только «Разблокировать» (решение 9). */
  canUnblock: boolean;
  /** Есть право открыть карточку машины (автопарк или мастерская) — иначе ссылку не рисуем. */
  canOpenVehicle: boolean;
  /** Может править машины автопарка — для ссылки «Указать объём бака» в листе. */
  canEditVehicle?: boolean;
  /** «KEPgeo: изменять» без биллинга — какая подпись под зонами. */
  hasZoneEditRight: boolean;
  /** Право + подписка пишет + компания (не депо) + не наблюдатель: запись зон. */
  canEditZones: boolean;
  /** Активная организация — депо: пустая карта объясняется локацией, зоны — только смотреть. */
  isDepot: boolean;
  /** Чья карта — ключ последнего региона камеры на устройстве. */
  userId: string;
  orgId: string;
  /**
   * Имена депо точек — только на карте «Hauptstandort» (29.10), собранной из нескольких
   * депо: лист машины говорит, из какой она локации. В обычной локации — пусто.
   */
  depotNames?: Record<string, string>;
  /** Область рендера: ответ опроса из другой области (или фирмы) не показываем. */
  scope: KepgeoLiveScope;
}) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  // Позиции и статус из опроса — поверх последнего рендера и только для него:
  // пришёл новый рендер (router.refresh, кнопка «Обновить») — он главнее.
  const [live, setLive] = useState<{ base: KepgeoMap; points: MapPoint[]; status: KepgeoStatus } | null>(null);
  const liveFresh = live !== null && live.base === renderedMap;
  const status = liveFresh ? live.status : renderedStatus;
  const map = useMemo(() => (liveFresh ? { ...renderedMap, points: live.points } : renderedMap), [liveFresh, live, renderedMap]);
  const searchParams = useSearchParams();
  const view = parseKepgeoView(searchParams);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [fitAllAt, setFitAllAt] = useState<number | null>(null);
  // Подложка «карта / спутник» — привычка человека на этом устройстве, не настройка фирмы.
  const [mapBase, setMapBase] = useMapBase(userId);
  const satellite = mapBase === "satellite";
  // Своя позиция (§ 5.3): спрашиваем при входе в карту, дальше — следим, пока
  // экран видим. Только в памяти: на сервер не уходит и не хранится.
  // Камера встаёт на точку входа, только если карту ещё не трогали; «Где я» — всегда.
  // Карта вернулась живой из гаража — она там, где человек её оставил: точка
  // входа камеру не двигает, а пилюля говорит «обновляется» до первого ответа
  // опроса (метки до него — с прошлого визита).
  const [returning] = useState(() => isHeldFor({ userId, orgId, scope }));
  const [updating, setUpdating] = useState(returning);
  const { fix, cameraAt: locateAt, locate } = useMyPosition(status.connected, { cameraOnEntry: !returning });
  const nativeGeo = useSyncExternalStore(noSubscribe, usesNativeGeo, onServerFalse);
  const visible = useSyncExternalStore(subscribeVisibility, pageVisible, onServerFalse);
  const watched = useMyLocation(nativeGeo && fix !== null && visible);
  const me = watched ?? fix;
  const mapOwner = useMemo(() => ({ userId, orgId, scope }), [userId, orgId, scope]);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [refreshing, startRefresh] = useTransition();

  const areaRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const peekRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // ПК и планшет (владелец 27.10, «как в Локаторе»): карта во всю область, список —
  // панелью слева на всю высоту, без шторки и свайпов. Разметка одна на оба случая:
  // панель — та же <section>, высоту ей на ПК ставит CSS (`.kg-panel`), а жесты
  // и высота шторки здесь просто не подключаются (`enabled: false` — хук не пишет
  // высоту в style и не ловит касания по списку: на iPad они мешали бы прокрутке).
  const desktop = useDesktopLayout();
  const sheet = useSheetDrag({ areaRef, sheetRef, scrollRef: bodyRef, peekRef, storageKey: SHEET_STORAGE_KEY, enabled: !desktop });
  // На ПК высоту панели не двигаем: все «подними/опусти шторку» — пустые.
  const sheetAnimate = sheet.animateToFraction;
  const animateToFraction = useCallback(
    (fraction: number) => {
      if (!desktop) sheetAnimate(fraction);
    },
    [desktop, sheetAnimate],
  );
  // Высота шторки для решений в обработчиках — без перерисовки обработчиков.
  const sheetState = useRef({ height: sheet.height, area: sheet.areaHeight, collapsed: sheet.collapsed });
  useEffect(() => {
    sheetState.current = { height: sheet.height, area: sheet.areaHeight, collapsed: sheet.collapsed };
  });

  // ── Адрес: вкладки и история ───────────────────────────────────────────
  // Вкладки и фильтр событий адрес заменяют (01.10): «назад» не листает
  // вкладки, а уводит с экрана. Переход из строки машины на другую вкладку
  // (onPick, openEvents/openActions, openHistory) кладёт адрес в историю.
  const cameFromList = useRef(false);
  const navigate = useCallback((next: Partial<KepgeoView>, mode: "push" | "replace" = "push") => {
    const href = kepgeoHref(next);
    if (href === window.location.pathname + window.location.search) return;
    if (mode === "push") window.history.pushState(null, "", href);
    else window.history.replaceState(null, "", href);
  }, []);

  // Последний фильтр событий (M2, аудит 27.09): вне вкладки лента держит его,
  // а не умолчания адреса, и возврат на вкладку его восстанавливает.
  const [lastEvents, setLastEvents] = useState<EventsFilter>(() => ({ vehicle: view.vehicle, range: view.range }));
  const nextEvents = rememberEventsFilter(view, lastEvents);
  if (nextEvents !== lastEvents) setLastEvents(nextEvents);

  const tabs: readonly KepgeoTab[] = KEPGEO_SHOWN_TABS;
  const currentTab: KepgeoTab = view.tab;
  const onSelectTab = (tab: KepgeoTab) => {
    // Нажали «Машины» из истории — к списку; ту же вкладку — ничего.
    if (tab === currentTab && !view.history) return;
    cameFromList.current = false;
    navigate(tab === "events" ? { tab, ...nextEvents } : { tab }, "replace");
    // Свёрнутую шторку при смене вкладки приоткрываем: иначе вкладку не видно.
    if (sheetState.current.collapsed) animateToFraction(0.5);
  };

  // Открытые вкладки остаются смонтированными (скрытыми): вернулся — ни
  // повторного запроса к провайдеру, ни потерянной формы зоны или периода.
  const [visited, setVisited] = useState<ReadonlySet<KepgeoTab>>(() => new Set([view.tab]));
  if (!visited.has(view.tab)) setVisited(new Set([...visited, view.tab]));

  // Прокрутка — своя у каждой вкладки: вернулся к списку — там же, где был.
  const viewKey = view.history ? `history:${view.history}` : view.tab;
  const scrollByView = useRef(new Map<string, number>());
  const onBodyScroll = (e: React.UIEvent<HTMLDivElement>) => {
    scrollByView.current.set(viewKey, e.currentTarget.scrollTop);
  };
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (body) body.scrollTop = scrollByView.current.get(viewKey) ?? 0;
  }, [viewKey]);

  // Опрос свежести раз в 30 с, только пока вкладка видима: кто держит
  // приложение открытым в фоне, не стоит серверу ничего и зрителем не
  // считается (крон уводит фирму на шаг 5 минут). Карта перерисовывается,
  // только если крон записал новое — отпечаток свежести изменился.
  //
  // Зритель — только тот, кто что-то делает (решение владельца 28.09): 10 минут
  // без касания, клика, клавиши или колеса — опрос идёт без отметки
  // (`active=0`) и раз в минуту, фирма уходит на шаг 5 минут, а человек не
  // висит «сейчас онлайн». Прокрутку не считаем (её двигает и инерция), карту
  // двигают указатель и колесо — это ввод. Первый ввод после паузы опрашивает
  // сразу: шаг 30 с возвращается, не дожидаясь таймера. Открытие экрана —
  // тоже действие, поэтому отсчёт идёт от монтирования.
  //
  // Ответ опроса: позиции и статус — на экран сразу; другой состав или
  // истекающие ссылки фото — один `router.refresh()`. Ответ из другой фирмы
  // или области (сменили в соседней вкладке) не показываем никогда — только
  // рендер страницы; 401/403 (вышел, сняли право) — тоже рендер: страница
  // уведёт с экрана, а не оставит на нём последние метки.
  const stampRef = useRef(freshnessStamp(renderedStatus));
  useEffect(() => {
    stampRef.current = freshnessStamp(renderedStatus);
  }, [renderedStatus]);
  const renderRef = useRef({ map: renderedMap, status: renderedStatus, orgId, scope });
  useEffect(() => {
    renderRef.current = { map: renderedMap, status: renderedStatus, orgId, scope };
  }, [renderedMap, renderedStatus, orgId, scope]);
  useEffect(() => {
    let stopped = false;
    // Ввод — из общего учёта вкладки (`activity/user-input.ts`), как у чата и
    // трекера: одно правило «активен», и возврат во вкладку — тоже действие.
    // Открытие экрана — действие человека.
    markUserInput();
    let lastPollAt = 0;
    // Опросы могут перекрыться (таймер и возврат человека): ответ запроса,
    // ушедшего раньше уже разобранного, старше экрана — его не применяем.
    let sentSeq = 0;
    let handledSeq = 0;
    const poll = async (force = false) => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      const plan = screenPollPlan(lastUserInputAt(), lastPollAt, now);
      if (!plan.poll && !force) return;
      lastPollAt = now;
      const seq = ++sentSeq;
      try {
        const device = deviceOf(navigator.userAgent, window.innerWidth);
        // Для какого рендера ушёл запрос: пока он летел, мог прийти новый рендер
        // (router.refresh, «Обновить») — тогда ответ старше экрана и не нужен.
        const startedFor = renderRef.current.map;
        const r = await fetch(`/api/kepgeo/live?device=${device}&active=${plan.active ? 1 : 0}`, { cache: "no-store" });
        if (stopped || seq < handledSeq) return;
        if (r.status === 401 || r.status === 403) {
          // Сняли право или вышли — карту в гараже до следующего входа не держим.
          releaseMap("denied");
          router.refresh();
          return;
        }
        if (!r.ok) return;
        const body = (await r.json()) as Partial<KepgeoLiveResponse>;
        // Тело читается отдельно от заголовков: пока оно шло, более поздний
        // опрос мог уже примениться — тогда этот ответ старше экрана.
        if (stopped || seq < handledSeq) return;
        handledSeq = seq;
        if (stopped || typeof body.stamp !== "string" || typeof body.compositionSig !== "string" || !body.status || !Array.isArray(body.points)) return;
        const rendered = renderRef.current;
        // Ответ, ушедший до текущего рендера, старше экрана — отбрасываем.
        if (rendered.map !== startedFor) return;
        // Фирму/область сменили (в т.ч. в соседней вкладке): карта чужая. Это
        // проверяется ДО сверки синка: у новой фирмы синк бывает старше
        // нашего, и отброс «устаревшего» оставил бы экран на чужой карте.
        if (body.orgId !== rendered.orgId || body.scope !== rendered.scope) {
          releaseMap("owner");
          router.refresh();
          return;
        }
        // Устаревшее как свежее не показываем (анти-цель спека): синк старше
        // рендера отбрасываем — следующий опрос привезёт свежее.
        if (isOlderSync(body.status.syncedAt, rendered.status.syncedAt)) return;
        const serverNow = Date.parse(body.status.serverNow);
        const prev = { compositionSig: rendered.map.compositionSig, photosExpireAt: rendered.map.photosExpireAt };
        if (needsFullRefresh(prev, { compositionSig: body.compositionSig }, Number.isNaN(serverNow) ? Date.now() : serverNow)) {
          router.refresh();
          return;
        }
        // Крон ничего не записал — метки на месте, экран не трогаем.
        if (body.stamp === stampRef.current) return;
        stampRef.current = body.stamp;
        setLive({ base: rendered.map, points: withRenderedPhotos(body.points, rendered.map.points), status: body.status });
      } catch {
        // Сеть моргнула — следующий опрос через 30 с.
      }
    };
    // Первый опрос — он же «один запрос» на возврате: пометка «обновляется»
    // снимается его ответом (или сбоем — тогда честнее прежняя свежесть).
    void poll().finally(() => {
      if (!stopped) setUpdating(false);
    });
    const id = setInterval(() => void poll(), SCREEN_POLL_MS);
    // Человек вернулся (ввод после простоя или возврат во вкладку) — сразу быстрый опрос.
    const offResume = onUserResume(() => void poll(true));
    return () => {
      stopped = true;
      clearInterval(id);
      offResume();
    };
  }, [router]);

  // Лист машины открывают первым нажатием на метку: его кусок — заранее, в простое.
  useEffect(() => {
    const warm = () => void loadVehicleSheet().catch(() => {});
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(warm, { timeout: 5_000 });
      return () => window.cancelIdleCallback?.(id);
    }
    const id = window.setTimeout(warm, 2_000);
    return () => window.clearTimeout(id);
  }, []);

  const onRefresh = () => {
    startRefresh(async () => {
      try {
        const r = await refreshPositionsNow();
        setNote(!r.ok ? (r.message ?? t("kgSyncFirstFailed")) : null);
      } catch (e) {
        // Код отказа (право, подписка, сессия) переводится; голое «Ошибка» —
        // единственный такой catch в проекте был здесь (прогон 25.09).
        setNote(tError(errorCode(e)));
      }
      router.refresh();
    });
  };

  // «Где я» — тот же путь, но по нажатию: спрашиваем всегда; запрет — объясняем.
  const onLocate = () => {
    void locate().then((r) => {
      if (r === "ok") setNote(null);
      else if (r === "denied") setNote(t("kgLocateDenied"));
      else if (r === "none") setNote(t("kgLocateNone"));
    });
  };

  /**
   * Карта должна быть видна: шторка почти во весь экран — опустить до
   * половины, свёрнутая — приоткрыть (выбранная строка должна быть видна).
   */
  const revealMap = useCallback(
    (opts: { openIfCollapsed?: boolean } = {}) => {
      const { height, area, collapsed } = sheetState.current;
      if (!area || height === null) return;
      if (height > area * 0.62) animateToFraction(0.5);
      else if (collapsed && opts.openIfCollapsed) animateToFraction(0.45);
    },
    [animateToFraction],
  );

  const pointById = useMemo(() => new Map(map.points.map((p) => [p.externalId, p])), [map.points]);
  const canShow = useCallback((id: string) => pointById.has(id), [pointById]);

  // Маркер или строка списка: выбрать машину, показать её строку в списке.
  const onPick = useCallback(
    (externalId: string) => {
      const inList = parseKepgeoView(new URLSearchParams(window.location.search));
      if (inList.tab !== "map" || inList.history) {
        // Маркер нажали из другой вкладки — к списку, машина раскрыта.
        cameFromList.current = false;
        navigate({ tab: "map" });
        setPicked(externalId);
      } else {
        setPicked((cur) => (cur === externalId ? null : externalId));
      }
      revealMap({ openIfCollapsed: true });
      // Список прокручивается к строке — нажали маркер, строка должна быть видна.
      requestAnimationFrame(() => {
        bodyRef.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(externalId)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      });
    },
    [navigate, revealMap],
  );

  // Нажали машину НА КАРТЕ — шторка выезжает на половину, с раскрытой
  // карточкой машины (владелец 14.10): низко опущенная шторка прятала её.
  // Выше половины не опускаем лишний раз — это делает `revealMap`.
  const onMarkerPick = useCallback(
    (externalId: string) => {
      onPick(externalId);
      const { height, area } = sheetState.current;
      if (area && height !== null && height < area * 0.45) animateToFraction(0.5);
    },
    [onPick, animateToFraction],
  );

  // Строка события, отчёта, журнала: машину — на карте, вкладка остаётся.
  const onShowVehicle = useCallback(
    (externalId: string) => {
      const p = pointById.get(externalId);
      if (!p) return;
      setPicked(externalId);
      setFocus({ lat: p.lat, lon: p.lon, at: Date.now() });
      revealMap();
    },
    [pointById, revealMap],
  );

  // Лента и действия машины открываются из её строки в списке поверх него
  // (pushState) — их «← Машины» вернётся браузерным «назад» (backToList).
  const openEvents = useCallback(
    (externalId: string) => {
      cameFromList.current = true;
      navigate({ tab: "events", vehicle: externalId });
    },
    [navigate],
  );
  // «Действия» машины — журнал её команд (30.09: вкладки «Журнал» в ленте больше нет).
  const openActions = useCallback(
    (externalId: string) => {
      cameFromList.current = true;
      navigate({ tab: "journal", vehicle: externalId });
    },
    [navigate],
  );
  const openHistory = useCallback(
    (externalId: string) => {
      cameFromList.current = true;
      navigate({ tab: "map", history: externalId });
    },
    [navigate],
  );
  const closeHistory = () => {
    // Пришли из списка — «назад» браузера (история не копится); по прямой
    // ссылке — заменить адрес списком.
    if (cameFromList.current) {
      cameFromList.current = false;
      window.history.back();
    } else navigate({ tab: "map" }, "replace");
  };
  // «← Машины» из ленты событий и действий машины (01.10): пришли из списка —
  // «назад» браузера, иначе в истории остались бы два списка подряд и первое
  // «назад» никуда не вело; по прямой ссылке — вкладка списка заменой адреса.
  const backToList = (vehicle: string | null) => {
    if (cameFromList.current) {
      cameFromList.current = false;
      window.history.back();
      // Машину раскрываем всё равно: её строка — то, откуда пришли.
      if (vehicle) setPicked(vehicle);
      return;
    }
    onSelectTab("map");
    if (vehicle) setPicked(vehicle);
  };

  // ── События: фильтр — в адресе ─────────────────────────────────────────
  const eventVehicles = useMemo(() => scopeVehicles.map((v) => ({ id: v.externalId, plate: v.plate })), [scopeVehicles]);
  // Машина из адреса — только из поля зрения (иначе действие отказало бы «не найдено»).
  const eventVehicle = nextEvents.vehicle && eventVehicles.some((v) => v.id === nextEvents.vehicle) ? nextEvents.vehicle : null;
  const onEventsChange = useCallback(
    (next: { vehicle: string | null; range: EventsRange }) => navigate({ tab: "events", ...next }, "replace"),
    [navigate],
  );

  // ── Зоны: слой на общей карте и место машины ───────────────────────────
  // Зоны читает экран (спек 2026-10-27, § 5.4): один раз после монтирования, на
  // клиенте — не в серверном рендере (вызов провайдера удлинил бы первый байт),
  // и только когда подключено и можно спрашивать провайдера (наблюдатель без
  // поддержки — нет). Отказ — зон нет, карта и список как раньше; на «Машинах»
  // строки об этом нет (там уже пилюля свежести). Таймера нет: зоны меняются редко.
  // Сменили связанную фирму или локацию — переход на /kepgeo без перемонтирования:
  // зоны прежней не показываем ни кадра и читаем заново (ключ — фирма и область;
  // состояние из пропсов, без эффекта). Ответ, пришедший после смены, не применяется.
  const zonesKey = `${orgId}:${scope}`;
  const [zones, setZones] = useState<KepgeoZone[] | null>(null);
  // Код отказа чтения — строка с «Повторить» во вкладке «Зоны» (на «Машинах» её нет).
  const [zonesError, setZonesError] = useState<string | null>(null);
  const [zonesFor, setZonesFor] = useState(zonesKey);
  // Черновик и выбор центра — тоже прежней фирмы: сбрасываем вместе со списком,
  // а панель (с формой) перемонтируется по тому же ключу.
  const [zonesDraft, setZonesDraft] = useState<ZonesDraftOverlay | null>(null);
  const [zonePickAt, setZonePickAt] = useState<{ lat: number; lon: number; at: number } | null>(null);
  if (zonesFor !== zonesKey) {
    setZonesFor(zonesKey);
    setZones(null);
    setZonesError(null);
    setZonesDraft(null);
    setZonePickAt(null);
  }
  const zonesKeyNow = useRef(zonesKey);
  useEffect(() => {
    zonesKeyNow.current = zonesKey;
  }, [zonesKey]);
  const reloadZones = useCallback(async () => {
    const key = zonesKeyNow.current;
    try {
      const list = await listZones();
      if (zonesKeyNow.current !== key) return;
      setZones(list);
      setZonesError(null);
    } catch (e) {
      if (zonesKeyNow.current !== key) return;
      // Прежний список (после записи) оставляем; первого не было — пусто.
      setZones((z) => z ?? []);
      setZonesError(errorCode(e) ?? "kgErrProvider");
    }
  }, []);
  const zonesAsked = useRef<string | null>(null);
  // «Подключено» без ключа — провайдеру звонить некуда: каждый вызов кидает
  // «kein Schlüssel», и браузер получает 500 (follow-up 42). Панели, что читают
  // провайдера при открытии, и предзагрузка зон ждут ключа.
  const linked = status.connected && status.hasKey;
  const zonesAllowed = linked && canRefresh;
  useEffect(() => {
    if (zonesAsked.current === zonesKey || !zonesAllowed) return;
    zonesAsked.current = zonesKey;
    void reloadZones();
  }, [zonesAllowed, zonesKey, reloadZones]);
  // Место и счётчики — по всему видимому парку (`map.points`), не по списку
  // после чипов и поиска: чип «Едут» не меняет чисел в подписях зон (§ 4).
  const zoneByPoint = useMemo(() => {
    const out = new Map<string, KepgeoZone | null>();
    if (!zones || zones.length === 0) return out;
    for (const p of map.points) out.set(p.externalId, zoneOfPoint(p, zones));
    return out;
  }, [map.points, zones]);
  const zoneCountById = useMemo(() => (zones && zones.length > 0 ? zoneCounts(map.points, zones) : new Map<string, number>()), [map.points, zones]);
  const onZoneMapClick = useCallback((lat: number, lon: number) => setZonePickAt({ lat, lon, at: Date.now() }), []);
  const onFocusZone = useCallback(
    (z: KepgeoZone) => {
      setFocus({ lat: z.lat, lon: z.lon, zoom: zoomForRadius(z.radiusM, z.lat), at: Date.now() });
      revealMap();
    },
    [revealMap],
  );
  // «Укажи на карте» — шторку вниз, чтобы было куда нажать.
  const onZonePickMode = useCallback(
    (on: boolean) => {
      const { height, area } = sheetState.current;
      if (on && area && height !== null && height > area * 0.45) animateToFraction(0.4);
    },
    [animateToFraction],
  );
  // Слой отдаётся всегда; черновик и выбор центра — только с вкладки «Зоны».
  const onZonesTab = currentTab === "zones";
  const zonesOnMap: ZonesOverlay = useMemo(
    () => ({
      zones: zones ?? [],
      counts: zoneCountById,
      draft: onZonesTab ? (zonesDraft?.draft ?? null) : null,
      pick: onZonesTab ? Boolean(zonesDraft?.pick) : false,
      onZonesTab,
    }),
    [zones, zoneCountById, zonesDraft, onZonesTab],
  );

  // ── История: трек на общей карте ───────────────────────────────────────
  const [track, setTrack] = useState<{ id: string | null; points: TrackPoint[] | null }>({ id: view.history, points: null });
  if (track.id !== view.history) setTrack({ id: view.history, points: null });
  const historyId = view.history;
  const onTrack = useCallback((points: TrackPoint[] | null) => setTrack({ id: historyId, points }), [historyId]);
  // Метка выбранной стоянки живёт, пока открыта история той же машины.
  const [stopPin, setStopPin] = useState<{ id: string | null; pin: StopPin | null }>({ id: view.history, pin: null });
  if (stopPin.id !== view.history) setStopPin({ id: view.history, pin: null });
  const onPin = useCallback((pin: StopPin | null) => setStopPin({ id: historyId, pin }), [historyId]);
  const onHistoryFocus = useCallback(
    (lat: number, lon: number) => {
      setFocus({ lat, lon, at: Date.now() });
      revealMap();
    },
    [revealMap],
  );
  const historyPoint = view.history ? (pointById.get(view.history) ?? null) : null;
  const trackLabels = useMemo(() => ({ start: t("kgHistColStart"), end: t("kgHistColEnd"), now: t("kgRowFix") }), [t]);
  const trackOnMap: TrackOverlay | null = useMemo(
    () =>
      historyId
        ? { points: track.points, center: historyPoint ? { lat: historyPoint.lat, lon: historyPoint.lon } : null, labels: trackLabels }
        : null,
    [historyId, track.points, historyPoint, trackLabels],
  );

  // ── Список машин ───────────────────────────────────────────────────────
  const q = query.trim().toLowerCase();
  // Ищет и по имени зоны (§ 3.4): набрал «Werkstatt» — машины в мастерской.
  const matches = (plate: string, driver: string | null, zoneName?: string | null) =>
    !q || plate.toLowerCase().includes(q) || (driver ?? "").toLowerCase().includes(q) || (zoneName ?? "").toLowerCase().includes(q);

  const points = useMemo(
    () =>
      map.points.filter(
        (p) => filter !== "none" && (filter === "all" || filter === pointChip(p)) && matches(p.plate, p.driverName, zoneByPoint.get(p.externalId)?.name),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [map.points, filter, q, zoneByPoint],
  );
  // До первого удачного обмена «без трекера» — не диагноз, а отсутствие
  // данных: список и счётчик появляются только после первого синка.
  const firstSyncPending = status.connected && !status.syncedAt;
  // Одна карточка «не подключено» на «Машины» и вкладки событий, зон и отчётов (F-E2).
  const notConnectedCard = (
    <EmptyCard title={t("kgNotConnectedTitle")} text={isEditor ? t("kgNotConnectedAdmin") : t("kgNotConnectedAsk")}>
      {isEditor && (
        <Link href="/settings/telematics" prefetch={false} className="mt-2 inline-block text-sm text-accent underline">
          {t("kgSettingsLink")}
        </Link>
      )}
    </EmptyCard>
  );
  const without = useMemo(
    () =>
      !firstSyncPending && (filter === "all" || filter === "none")
        ? map.withoutPosition.filter((w) => matches(w.vehicle.plate_number, w.vehicle.driver_name))
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [map.withoutPosition, filter, q, firstSyncPending],
  );
  const counts = {
    all: map.points.length,
    matched: map.points.filter((p) => !p.unmatched).length,
    moving: map.points.filter((p) => pointChip(p) === "moving" && !p.unmatched).length,
    parked: map.points.filter((p) => pointChip(p) === "parked" && !p.unmatched).length,
    long: map.points.filter((p) => pointChip(p) === "long" && !p.unmatched).length,
    none: firstSyncPending ? 0 : map.withoutPosition.length,
  };
  const filtered = Boolean(q) || filter !== "all";

  // «с 14:20» только сегодня; вчера — «чт 14:20», дальше — дата (прогон 25.09).
  // «Сейчас» — часы сервера в момент данных: подписи строк меняются вместе с
  // данными, а не с тиком часов (тикает только пилюля свежести — `SyncPill`).
  const dataNow = Date.parse(status.serverNow);
  const time = useCallback(
    (iso: string | null) => whenLabel(iso, Number.isNaN(dataNow) ? new Date() : new Date(dataNow), timezone, locale),
    [dataNow, timezone, locale],
  );

  const chips: { key: Filter; label: string; n: number }[] = [
    { key: "all", label: t("all"), n: counts.all },
    { key: "moving", label: t("kgChipMoving"), n: counts.moving },
    { key: "parked", label: t("kgChipParked"), n: counts.parked },
    // «Давно без данных» — только когда такие есть (или чип уже выбран):
    // пустой чип про молчащие трекеры сам по себе звучал бы тревожно.
    ...(counts.long > 0 || filter === "long" ? [{ key: "long" as const, label: t("kgChipLongSilence"), n: counts.long }] : []),
    { key: "none", label: t("kgChipNone"), n: counts.none },
  ];

  const onList = currentTab === "map" && !view.history;

  // Кнопки карты (обновить · весь парк · где я): на телефоне — над шторкой, на ПК — в правом
  // нижнем углу карты (владелец 27.10). Одна разметка, два места. Спутник — отдельно, в правом
  // верхнем углу (владелец 09.12): внизу он стоял вплотную к компасу карты.
  const mapButtons = (
    <>
      {canRefresh && status.connected && !readOnly && (
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          aria-label={t("kgRefresh")}
          className="bg-card grid size-11 place-items-center rounded-full text-foreground active:scale-95 disabled:opacity-60"
        >
          <AppIcon name="refresh" className={`size-5 ${refreshing ? "animate-spin" : ""}`} />
        </button>
      )}
      {/* «Весь парк» — только на телефоне (владелец 27.10: на ПК не нужна). */}
      {status.connected && !desktop && (
        <button
          type="button"
          onClick={() => setFitAllAt(Date.now())}
          aria-label={t("kepgeoFitAll")}
          className="bg-card grid size-11 place-items-center rounded-full text-foreground active:scale-95"
        >
          <AppIcon name="truck" className="size-5" />
        </button>
      )}
      <button type="button" onClick={onLocate} aria-label={t("kgLocate")} className="bg-card grid size-11 place-items-center rounded-full text-foreground active:scale-95">
        <AppIcon name="target" className="size-5" />
      </button>
    </>
  );

  return (
    // Оболочка на /kepgeo отдаёт main без полей и колонкой на всю высоту
    // (app-shell.tsx, fullBleed): плашки «Что нового» и праздников остаются
    // сверху в потоке, карта занимает всё, что под ними. Высота шторки — от
    // этой области: с плашкой места меньше, доля та же.
    <div ref={areaRef} className="relative min-h-0 flex-1 overflow-clip">
      <div className="absolute inset-0 bg-background">
        {status.connected && (
          <LiveMap
            points={points}
            picked={picked}
            onPick={onMarkerPick}
            locateAt={locateAt}
            // На ПК шторки снизу нет — панель слева, карта под ней не прячется.
            bottomInset={desktop ? 0 : (sheet.height ?? 0)}
            leftInset={desktop ? DESKTOP_PANEL_PX : 0}
            zones={zonesOnMap}
            track={trackOnMap}
            focus={focus}
            pin={view.history ? stopPin.pin : null}
            onMapClick={onZoneMapClick}
            sheetRef={sheetRef}
            owner={mapOwner}
            fitAllAt={fitAllAt}
            fleet={map.points}
            nativeGeo={nativeGeo}
            me={me}
            meLabel={t("kgMeHere")}
            base={mapBase}
          />
        )}
      </div>

      {/* Свежесть — одна пилюля сверху по центру. */}
      {/* top-11: прежде под атрибуцией OSM; у Apple логотип внизу — отступ оставлен. */}
      <div className="pointer-events-none absolute inset-x-0 top-11 z-[5] flex flex-col items-center gap-2 px-4 lg:left-[400px] lg:top-4">
        <SyncPill status={status} timezone={timezone} locale={locale} updating={updating} />
        {/* Режим «укажи центр зоны» — подсказка на самой карте. */}
        {zonesOnMap?.pick && (
          <span className="bg-card inline-flex max-w-full items-center gap-2 rounded-full px-3 py-1 text-[11.5px] text-foreground">
            <AppIcon name="target" className="size-3.5 shrink-0 text-success" />
            <span className="truncate">{t("kgZonePickHint")}</span>
          </span>
        )}
      </div>
      {/* Спутник (владелец 17.11; в правый верхний угол — 09.12). Включён — значок цветом акцента. */}
      {status.connected && (
        <div className="app-sheet-float absolute right-3 top-3 z-[5] lg:right-4 lg:top-4">
          <button
            type="button"
            onClick={() => setMapBase(satellite ? "map" : "satellite")}
            aria-label={t("kgSatellite")}
            aria-pressed={satellite}
            className={`bg-card grid size-11 place-items-center rounded-full active:scale-95 ${satellite ? "text-accent ring-2 ring-accent/60" : "text-foreground"}`}
          >
            <AppIcon name="globe" className="size-5" />
          </button>
        </div>
      )}
      {desktop && <div className="app-sheet-float absolute bottom-4 right-4 z-[5] flex flex-col gap-2">{mapButtons}</div>}

      {/* Шторка. Высоту ставит use-sheet-drag (px); до замера — половина области. */}
      {/* ПК (lg / планшет): та же секция стоит колонкой слева вплотную к меню, на всю
          высоту, 24rem (владелец 27.10: «склей с левой панелью, чтобы заодно было»);
          высоту и transform шторки гасит `.kg-panel` в globals.css. */}
      <section
        ref={sheetRef}
        className="app-sheet kg-panel absolute inset-x-0 bottom-0 z-[6] flex flex-col rounded-t-3xl lg:inset-x-auto lg:left-0 lg:top-0 lg:bottom-0 lg:w-[400px] lg:rounded-none lg:border-r lg:border-border"
        style={desktop ? undefined : { height: sheet.height ?? "50%" }}
        aria-label={t("kepgeoNav")}
        onClickCapture={desktop ? undefined : sheet.onClickCapture}
      >
        {/* Круглые кнопки — над шторкой и едут вместе с ней (телефон). На ПК ту же
            группу рисует область карты справа внизу; здесь её нет, чтобы кнопки не
            задваивались для читалки экрана. */}
        {/* Низкий экран (телефон боком, открытая клавиатура): четыре кнопки столбиком выше
            шторки не помещаются — верхние уходили за край. Там они встают в ряд. */}
        {!desktop && (
          <div className="app-sheet-float absolute bottom-full right-3 mb-3 flex flex-col gap-2 [@media(max-height:500px)]:flex-row">{mapButtons}</div>
        )}

        {/* Шапка: тянется вверх-вниз (указатель), листается вбок (лента вкладок и чипов). */}
        <div className="shrink-0 select-none [touch-action:pan-x]" {...(desktop ? {} : sheet.headerHandlers)}>
          <div ref={peekRef} className="pb-2 lg:pt-3">
            <div
              role="slider"
              hidden={desktop}
              tabIndex={0}
              aria-label={t("kgSheetHandle")}
              aria-orientation="vertical"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={sheet.percent}
              aria-valuetext={`${sheet.percent} %`}
              {...sheet.handleProps}
              className="cursor-grab py-2.5 outline-none [touch-action:none] active:cursor-grabbing focus-visible:[&>span]:bg-accent"
            >
              <span className="mx-auto block h-1 w-11 rounded-full bg-foreground/25 transition-colors" />
            </div>
            <KepgeoTabs tabs={tabs} current={currentTab} onSelect={onSelectTab} panelId={BODY_ID} />
          </div>

          {onList && (readOnly || note || (isEditor && status.message && status.status === "error")) && (
            <p className="mx-4 mb-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground">
              {readOnly ? t("kgReadOnly") : (note ?? status.message)}
            </p>
          )}

          {onList && status.connected && (
            <>
              <div className="flex gap-2 no-scrollbar overflow-x-auto px-4 pb-2.5">
                {chips.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    aria-pressed={filter === c.key}
                    onClick={() => setFilter(c.key)}
                    className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3 py-1.5 text-[13px] ${
                      filter === c.key ? "border-accent/60 bg-accent/20 text-foreground" : "border-transparent bg-foreground/[0.07] text-muted-foreground"
                    }`}
                  >
                    {c.key !== "all" && <i className={`size-2 rounded-full ${CHIP_DOT[c.key]}`} />}
                    {c.label} <b className="tabular-nums font-semibold">{c.n}</b>
                  </button>
                ))}
              </div>

              <label className="mx-4 mb-2.5 flex items-center gap-2 rounded-2xl border border-foreground/15 bg-background/55 px-3 py-2 text-sm text-muted-foreground">
                <AppIcon name="search" className="size-4 shrink-0" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("kgSearchPlaceholder")}
                  autoComplete="off"
                  className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
                />
              </label>

              {!firstSyncPending && (
                <p className="px-4 pb-1.5 font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground">
                  {tf("kgCount", { n: counts.matched, m: counts.none })}
                </p>
              )}
            </>
          )}
        </div>

        {/* Тело: своя прокрутка без цепочки к странице; жест вниз у верха — шторка. */}
        <div
          ref={bodyRef}
          id={BODY_ID}
          role="tabpanel"
          aria-labelledby={`kg-tab-${currentTab}`}
          onScroll={onBodyScroll}
          className="min-h-0 flex-1 no-scrollbar overflow-y-auto overscroll-contain px-3 pb-5"
        >
          {view.history && (
            <HistoryPanel
              key={view.history}
              locale={locale}
              timezone={timezone}
              externalId={view.history}
              vehicle={
                historyPoint
                  ? {
                      plate: historyPoint.plate,
                      driverName: historyPoint.driverName,
                      vehicleId: historyPoint.unmatched ? null : historyPoint.vehicleId,
                      lat: historyPoint.lat,
                      lon: historyPoint.lon,
                      at: historyPoint.at,
                      lastUpdateAt: historyPoint.telemetry.lastUpdateAt,
                      online: historyPoint.telemetry.online,
                    }
                  : null
              }
              connected={linked}
              today={today}
              canOpenVehicle={canOpenVehicle}
              canRead={canRefresh}
              onBack={closeHistory}
              onTrack={onTrack}
              onFocus={onHistoryFocus}
              onPin={onPin}
            />
          )}

          <div hidden={!onList} className="space-y-2">
            {/* Пустые состояния — словами и без противоречий (прогон 25.09):
                «не подключено» достижимо (гейт страницы — флаг, не подключение),
                упавший первый синк не выглядит как ожидание, депо не обвиняет
                провайдера, а поиск и чипы с нулём говорят, что нашли ноль. */}
            {!status.connected ? (
              notConnectedCard
            ) : status.status === "error" && !status.syncedAt ? (
              <EmptyCard title={t("kgSyncFirstFailed")} text={isEditor ? (status.message ?? undefined) : t("kgNotConnectedAsk")}>
                {isEditor && (
                  <Link href="/settings/telematics" prefetch={false} className="mt-2 inline-block text-sm text-accent underline">
                    {t("kgSettingsLink")}
                  </Link>
                )}
              </EmptyCard>
            ) : map.points.length === 0 && map.withoutPosition.length === 0 ? (
              <EmptyCard title={t("noVehicles")} />
            ) : firstSyncPending ? (
              <EmptyCard title={t("kgWaitingFirst")} />
            ) : map.points.length === 0 && status.status === "ok" ? (
              <EmptyCard title={t(isDepot ? "kgNoPointsHereSwitch" : "kgNoPoints")} text={isEditor ? (status.message ?? undefined) : undefined} />
            ) : filtered && points.length === 0 && without.length === 0 ? (
              <EmptyCard title={t(q ? "nothingFound" : "kgChipEmpty")} />
            ) : null}

            {status.connected && points.map((p) => (
              <PointRow
                key={p.externalId}
                p={p}
                zone={zoneByPoint.get(p.externalId) ?? null}
                picked={picked === p.externalId}
                onPick={onPick}
                time={time}
                t={t}
                tf={tf}
                canOpenVehicle={canOpenVehicle}
                canEditVehicle={canEditVehicle}
                activeOrgId={orgId}
                depotName={(p.orgId && depotNames?.[p.orgId]) || null}
                canCommand={canCommand}
                canUnblock={canUnblock}
                readOnly={readOnly}
                canQuery={canRefresh}
                onOpenEvents={openEvents}
                onOpenActions={openActions}
                onOpenHistory={openHistory}
              />
            ))}

            {status.connected && without.length > 0 && (filter === "all" || filter === "none") && (
              <p className="px-1 pt-2 font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground">{t("kgChipNone")}</p>
            )}
            {status.connected && without.map((w) => (
              <div key={w.vehicle.id} className="bg-card rounded-2xl p-3 opacity-70">
                <div className="flex items-baseline gap-2">
                  <span className="text-[15.5px] font-semibold">{w.vehicle.plate_number}</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {w.reason === "fleet_dup" ? t("kgFleetDup") : t("kgNoTracker")}
                  {w.vehicle.driver_name ? ` · ${w.vehicle.driver_name}` : ""}
                </p>
              </div>
            ))}
          </div>

          {/* Не подключено (F-E2, 27.09): вкладки событий, зон и отчётов говорят то же, что
              «Машины», — с дорогой в настройки или «спроси администратора». Без этого
              зоны предлагали «Повторить» и «Новую зону», а события — голую ошибку. */}
          {!linked && (currentTab === "events" || currentTab === "zones" || currentTab === "reports") && (
            notConnectedCard
          )}
          {linked && visited.has("events") && (
            <div hidden={currentTab !== "events"}>
              {/* Вкладки «События» в ленте нет (30.09) — лента открыта из меню машины, назад к списку. */}
              <button
                type="button"
                onClick={() => backToList(eventVehicle)}
                className="mb-2 inline-flex items-center gap-1 px-1 text-sm font-medium text-accent"
              >
                ← {t("kgTabVehicles")}
              </button>
              <EventsPanel
                locale={locale}
                timezone={timezone}
                vehicles={eventVehicles}
                vehicle={eventVehicle}
                range={nextEvents.range}
                today={today}
                onChange={onEventsChange}
                canRead={canRefresh}
                onShowVehicle={onShowVehicle}
                canShow={canShow}
              />
            </div>
          )}
          {linked && visited.has("zones") && (
            <div hidden={currentTab !== "zones"}>
              <ZonesPanel
                key={zonesKey}
                locale={locale}
                hasEditRight={hasZoneEditRight}
                canEdit={canEditZones}
                readOnly={readOnly}
                canRead={canRefresh}
                depot={isDepot}
                zones={zones}
                loadError={zonesError}
                onReload={reloadZones}
                pickedAt={zonePickAt}
                onOverlay={setZonesDraft}
                onFocusZone={onFocusZone}
                onPickMode={onZonePickMode}
              />
            </div>
          )}
          {linked && visited.has("reports") && (
            <div hidden={currentTab !== "reports"}>
              <ReportsPanel locale={locale} timezone={timezone} today={today} canRead={canRefresh} onShowVehicle={onShowVehicle} canShow={canShow} />
            </div>
          )}
          {visited.has("journal") && (
            <div hidden={currentTab !== "journal"}>
              {/* «Действия» машины из её меню ⋯ — назад к списку, к той же машине. */}
              <button
                type="button"
                onClick={() => backToList(view.tab === "journal" ? view.vehicle : null)}
                className="mb-2 inline-flex items-center gap-1 px-1 text-sm font-medium text-accent"
              >
                ← {t("kgTabVehicles")}
              </button>
              <JournalPanel key={view.tab === "journal" ? (view.vehicle ?? "") : "idle"} vehicle={view.tab === "journal" ? view.vehicle : null} locale={locale} timezone={timezone} onShowVehicle={onShowVehicle} canShow={canShow} />
            </div>
          )}
          {!linked && currentTab === "locks" && notConnectedCard}
          {linked && visited.has("locks") && (
            <div hidden={currentTab !== "locks"}>
              <LocksPanel
                points={map.points}
                timezone={timezone}
                canRead={canRefresh}
                canEdit={canCommand}
                canClear={canUnblock}
                readOnly={readOnly}
                onShowVehicle={onShowVehicle}
              />
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

/** Синк ответа раньше синка рендера (оба известны) — ответ устарел. */
function isOlderSync(next: string | null, rendered: string | null): boolean {
  if (!next || !rendered) return false;
  const a = Date.parse(next);
  const b = Date.parse(rendered);
  return !Number.isNaN(a) && !Number.isNaN(b) && a < b;
}

/**
 * Пилюля свежести с собственными часами (спек speed § 5.5): «обновлено N с
 * назад» тикает раз в 5 с и перерисовывает только себя, а не весь экран с
 * картой и списком.
 *
 * Свежесть считаем часами сервера: телефон с часами «+4 мин» иначе всегда
 * видел жёлтую «не обновлялись», а с «−4 мин» — «только что» при мёртвом
 * кроне. Смещение переякоривается каждым новым статусом (рендер или опрос).
 * Запоминаем, при каком тике часов пришло серверное «сейчас» (паттерн React
 * «состояние из пропсов» — без эффекта и без Date.now() в рендере); дальше
 * идём от него: now = serverNow + (сколько тиков прошло с получения).
 */
function SyncPill({
  status,
  timezone,
  locale,
  updating = false,
}: {
  status: KepgeoStatus;
  timezone: string | null;
  locale: Locale;
  /** Возврат к живой карте: метки с прошлого визита, свежие уже запрошены. */
  updating?: boolean;
}) {
  const { t, tf } = useI18n();
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setTick(Date.now()), 5_000);
    return () => clearInterval(id);
  }, []);
  const [seen, setSeen] = useState({ serverNow: status.serverNow, tick });
  if (seen.serverNow !== status.serverNow) setSeen({ serverNow: status.serverNow, tick });
  const serverNow = Date.parse(seen.serverNow);
  const now = Number.isNaN(serverNow) ? tick : serverNow + (tick - seen.tick);
  const ago = agoParts(status.syncedAt, new Date(now));
  const syncStale = status.syncedAt !== null && now - Date.parse(status.syncedAt) > SYNC_STALE_MS;
  const time = (iso: string | null) => whenLabel(iso, new Date(now), timezone, locale);

  return (
    <span className="bg-card inline-flex max-w-full items-center gap-2 rounded-full px-3 py-1 text-[11.5px] text-muted-foreground">
      {!status.connected ? (
        <span className="truncate">{t("kgNotConnectedTitle")}</span>
      ) : updating ? (
        <>
          <i className="size-[7px] shrink-0 animate-pulse rounded-full bg-muted-foreground" />
          <span className="truncate">{t("kgUpdating")}</span>
        </>
      ) : status.status === "error" ? (
        <>
          <i className="size-[7px] shrink-0 rounded-full bg-danger" />
          {/* Якорь «с …» — последний успех: время последней попытки при кроне
              раз в минуту всегда «минуту назад» и врало бы о давности точек. */}
          {/* Причина отказа провайдера — словами всем (§ 8): «отключён», «срок
              истёк», «ключ отозван» — не «не удалось обновить». */}
          <span className="truncate">
            {status.denied === "disabled"
              ? t("kgRoomDisabled")
              : status.denied === "expired"
                ? t("kgRoomExpired")
                : status.denied === "key"
                  ? t("kgKeyRevoked")
                  : status.syncedAt
                    ? tf("kgSyncFailedSince", { time: time(status.syncedAt) })
                    : t("kgSyncFirstFailed")}
          </span>
        </>
      ) : status.syncedAt ? (
        <>
          <i className={`size-[7px] shrink-0 rounded-full ${syncStale ? "bg-warning" : "bg-success"}`} />
          <span className="truncate">
            {syncStale ? tf("kgStaleSync", { time: time(status.syncedAt) }) : tf("kgUpdatedAgo", { ago: ago ? tf(ago.key, { n: ago.n }) : "" })}
          </span>
        </>
      ) : (
        <span className="truncate">{t("kgWaitingFirst")}</span>
      )}
    </span>
  );
}

function EmptyCard({ title, text, children }: { title: string; text?: string; children?: React.ReactNode }) {
  return (
    <div className="bg-card rounded-2xl p-4 text-center">
      <p className="text-sm font-medium">{title}</p>
      {text && <p className="mt-1 text-xs text-muted-foreground">{text}</p>}
      {children}
    </div>
  );
}

function PointRow({
  p,
  zone,
  picked,
  onPick,
  time,
  t,
  tf,
  canOpenVehicle,
  canEditVehicle = false,
  activeOrgId,
  depotName,
  canCommand,
  canUnblock,
  readOnly,
  canQuery,
  onOpenEvents,
  onOpenActions,
  onOpenHistory,
}: {
  p: MapPoint;
  /** Зона, в которой стоит машина; null — вне зон или зон нет. */
  zone: KepgeoZone | null;
  picked: boolean;
  onPick: (id: string) => void;
  time: (iso: string | null) => string;
  t: (k: string) => string;
  tf: (k: string, params: Record<string, string | number>) => string;
  canOpenVehicle: boolean;
  /** Может править машины автопарка — для ссылки «Указать объём бака» в листе. */
  canEditVehicle?: boolean;
  activeOrgId: string;
  depotName: string | null;
  canCommand: boolean;
  canUnblock: boolean;
  readOnly: boolean;
  /** Не наблюдатель без сессии поддержки: лист может спрашивать провайдера. */
  canQuery: boolean;
  onOpenEvents: (externalId: string) => void;
  onOpenActions: (externalId: string) => void;
  onOpenHistory: (externalId: string) => void;
}) {
  // Слов «нет связи» здесь нет и не будет (решение владельца 28.09): стоящая
  // машина — «стоит с …», молчащий трекер — серое «нет свежих данных с …».
  // В зоне (спек 2026-10-27, § 3.4) — «[значок] Depot Nord · с 17:30»: место
  // цветом типа, хвост прежним цветом состояния; едущая — без места.
  const look = pointLook(p);
  const { place, text } = pointStateParts(p, zone, { t, tf, time });
  const stateColor = look === "moving" ? "text-success" : look === "parked" ? "text-blue-600 dark:text-blue-400" : "text-muted-foreground";
  const reason =
    p.unmatched === "fleet_dup" ? t("kgFleetDup") : p.unmatched === "provider_dup" ? t("kgProviderDup") : p.unmatched === "unknown" ? t("kgUnknownHint") : null;
  const relayUp = p.telemetry.relay === true;

  // Карточка — div, шапка — кнопка: лист с командами внутри кнопки был бы
  // кнопкой в кнопке (невалидно и ломает нажатия на телефоне).
  return (
    <div data-id={p.externalId} data-on={picked ? "1" : "0"} className={`relative bg-card rounded-2xl p-3 ${picked ? "!border-accent/70 !bg-accent/15" : ""}`}>
      {/* Раскрытой карточке справа вверху нужны «обновить» и ⋯ из листа — шапка им уступает. */}
      <button type="button" onClick={() => onPick(p.externalId)} className={`block w-full text-left ${picked ? "pr-20" : ""}`}>
        <div className="flex items-baseline gap-2">
          <span className="text-[15.5px] font-semibold">{p.plate}</span>
          {/* Поднятое реле видно из списка: не надо раскрывать каждую, чтобы найти запертую. */}
          {relayUp && <AppIcon name="lock" className="size-3.5 shrink-0 self-center text-danger" />}
          {p.unmatched && (
            <span className="ml-auto rounded-md bg-foreground/10 px-1.5 text-[10.5px] text-muted-foreground">
              {t(p.unmatched === "archived" ? "kgArchived" : "kgNotInFleet")}
            </span>
          )}
        </div>
        <p className="mt-0.5 text-sm">
          {place && <ZonePlace zone={place} className="font-medium" />}
          {place && " · "}
          {/* Вне зон — строка как раньше (жирное состояние); в зоне жирное — место. */}
          <span className={place ? stateColor : `font-medium ${stateColor}`}>{text}</span>
          {!p.unmatched && <span className="text-muted-foreground"> · {p.driverName ?? t("noDriver")}</span>}
        </p>
        {reason && <p className="mt-0.5 text-xs text-muted-foreground">{reason}</p>}
      </button>
      {picked && (
        <VehicleSheet
          p={p}
          zone={zone}
          time={time}
          canCommand={canCommand}
          canUnblock={canUnblock}
          readOnly={readOnly}
          canQuery={canQuery}
          canOpenVehicle={canOpenVehicle}
          canEditVehicle={canEditVehicle}
          activeOrgId={activeOrgId}
          depotName={depotName}
          onOpenEvents={onOpenEvents}
          onOpenActions={onOpenActions}
          onOpenHistory={onOpenHistory}
        />
      )}
    </div>
  );
}
