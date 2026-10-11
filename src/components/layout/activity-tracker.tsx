"use client";

// Трекер активности в оболочке (спек 2026-09-13-admin-domain-analytics-design,
// «Сбор»): просмотры при смене пути, клики через один слушатель на document,
// пинг присутствия раз в десять минут, пока вкладка видима, — с ним же уходят
// события и замеры; при уходе со страницы — sendBeacon. Ничего не читаем из полей форм —
// имя события строит clickName по правилам приватности (src/lib/activity/names).
// Монтируется только для обычных аккаунтов с организацией: enabled=false — тишина.
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { clickName, clicksAllowed, deviceOf, pathPattern, type ActivityDevice } from "@/lib/activity/names";
import { createQueue, type ActivityEvent } from "@/lib/activity/queue";
import { navSampleIsUsable, startsNavigation } from "@/lib/activity/nav-timing";
import { USER_INPUT_EVENTS, presenceIsActive } from "@/lib/activity/idle";
import { LOADING_ATTR } from "@/lib/activity/stuck-watch";

const ENDPOINT = "/api/track";
// Цена сбора — вызовы функций Vercel и CPU (Hobby: 1 млн вызовов и 4 ч CPU в
// месяц). Поэтому один запрос раз в десять минут уносит и присутствие, и
// события, и замеры (решение владельца 13.09); отдельного таймера для событий
// нет, при уходе — sendBeacon. «Онлайн» = пинг моложе 15 минут (131).
const PRESENCE_MS = 600_000;
// Каждый запрос на /api/track собирает полную сессию (обращение к серверу входа
// и семь запросов к базе). Замер 25.09: одна полная загрузка давала ТРИ таких
// запроса — уход со старой страницы срабатывал дважды (visibilitychange и
// pagehide идут подряд), и новая страница тут же пинговала снова. Поэтому:
// повторный уход без новых данных не отправляем, а пинг при появлении
// пропускаем, если эта вкладка отчитывалась недавно и отрезок онлайна открыт.
// 3 минуты + 10 минут до следующего тика = 13 < 15, окна «онлайн» (131) хватает.
// С 04.10 (219) перезагрузка стоит два запроса, а не один: уход ставит отметку
// «ушёл», и новая страница открывает отрезок сразу — цена честного времени.
const MOUNT_PING_AFTER_MS = 180_000;
const LAST_SENT_KEY = "kw-track:last";
// Открыт ли отрезок онлайна (219): последняя отметка — обычная, не уход и не
// простой. Закрытый отрезок открывается первой же отметкой — при появлении
// страницы, возврате во вкладку или первом действии после простоя, — а не через
// десять минут на тике: иначе время до тика выпадало бы из онлайна.
const OPEN_KEY = "kw-track:open";

function lastSentAt(): number {
  try {
    return Number(sessionStorage.getItem(LAST_SENT_KEY)) || 0;
  } catch {
    return 0;
  }
}

function markSent() {
  try {
    sessionStorage.setItem(LAST_SENT_KEY, String(Date.now()));
  } catch {
    /* приватное окно: без памяти вкладки — как раньше, пинг при каждом появлении */
  }
}

function sessionOpen(): boolean {
  try {
    return sessionStorage.getItem(OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

function setSessionOpen(open: boolean) {
  try {
    sessionStorage.setItem(OPEN_KEY, open ? "1" : "0");
  } catch {
    /* без памяти вкладки отрезок просто откроется заново при появлении */
  }
}

interface PerfSample {
  path: string;
  device: ActivityDevice;
  ttfb_ms: number | null;
  lcp_ms: number | null;
  nav_ms: number;
}

interface TrackBody {
  presence?: { path: string; device: ActivityDevice; leaving?: boolean };
  events?: ActivityEvent[];
  perf?: PerfSample[];
}

/** Полная загрузка: TTFB и время до DOMContentLoaded из Navigation Timing. */
function fullLoadSample(path: string, lcpMs: number | null): PerfSample | null {
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (!nav) return null;
  const ttfb = Math.round(nav.responseStart);
  const done = Math.round(nav.domContentLoadedEventEnd || nav.responseEnd);
  if (!(done > 0)) return null;
  return { path, device: currentDevice(), ttfb_ms: ttfb > 0 ? ttfb : null, lcp_ms: lcpMs, nav_ms: done };
}

function currentDevice(): ActivityDevice {
  return deviceOf(navigator.userAgent, window.innerWidth);
}

function send(body: TrackBody, beacon: boolean) {
  const json = JSON.stringify(body);
  if (beacon && typeof navigator.sendBeacon === "function") {
    if (navigator.sendBeacon(ENDPOINT, new Blob([json], { type: "application/json" }))) return;
  }
  void fetch(ENDPOINT, {
    method: "POST",
    body: json,
    keepalive: true,
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
  }).catch(() => {});
}

export function ActivityTracker({ enabled }: { enabled: boolean }) {
  const pathname = usePathname();
  const [queue] = useState(() => createQueue<ActivityEvent>());
  const [perfQueue] = useState(() => createQueue<PerfSample>(10));
  // Текущий путь для слушателя кликов и пинга — без пересоздания слушателей.
  const pathRef = useRef("/");
  // Скорость (131): момент клика по ссылке → смена пути = переход внутри
  // приложения; первая смена пути после загрузки — сама загрузка (TTFB/LCP).
  //
  // Засечка живёт не дольше PENDING_NAV_MS и гибнет, как только вкладка ушла из
  // виду. Без этого замер мерил не приложение, а человека: клик по ссылке,
  // которая никуда не ведёт (тот же путь, новая вкладка, скачивание), оставлял
  // засечку висеть, и её закрывал следующий переход — через минуту или через
  // час. На телефоне то же делал переход в другое приложение: таймеры в фоне
  // тормозятся, и возврат через полминуты записывался как «страница грузилась
  // 30 секунд». Отсюда 15 538 мс на экране «Нагрузка» при живом приложении.
  const clickAtRef = useRef<number | null>(null);
  const lcpRef = useRef<number | null>(null);
  const firstPathRef = useRef(true);
  // Когда пинг ушёл в последний раз — чтобы догнать пропущенный в фоне тик.
  const lastPingRef = useRef(0);

  // Смена пути = просмотр раздела.
  useEffect(() => {
    if (!enabled || !pathname) return;
    pathRef.current = pathname;
    const p = pathPattern(pathname);
    queue.push({ kind: "view", name: p, path: p, device: currentDevice() });
    if (firstPathRef.current) {
      firstPathRef.current = false;
      // LCP приходит чуть позже DOMContentLoaded — даём ему секунду.
      const t = setTimeout(() => {
        const sample = fullLoadSample(p, lcpRef.current);
        if (sample) perfQueue.push(sample);
      }, 1000);
      return () => clearTimeout(t);
    }
    if (clickAtRef.current != null) {
      const clickAt = clickAtRef.current;
      clickAtRef.current = null;
      // Конец перехода — ГОТОВЫЙ экран, а не смена адреса (10.10). Адрес меняется,
      // как только показан экран загрузки, и до этого замер писал 34–48 мс там,
      // где человек смотрел на логотип секунды, а зависший переход выглядел
      // быстрым. Готов — когда на экране не осталось ни одной пометки ожидания
      // (data-kw-loading; сторож — src/lib/qa/loading-marker.test.ts). Опрос раз
      // в 100 мс: точность замера ±0,1 с. Новый переход отменяет недомеренный.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const check = () => {
        const navMs = Math.round(performance.now() - clickAt);
        // Вкладка должна быть видима всё время: переход, который человек не
        // видел, измеряет что угодно, только не скорость приложения. Дольше
        // окна — не пишем: такие ловит сторож зависаний (navStuck).
        if (!navSampleIsUsable(navMs, document.visibilityState === "visible")) return;
        if (document.querySelector(`[${LOADING_ATTR}]`)) {
          timer = setTimeout(check, 100);
          return;
        }
        perfQueue.push({ path: p, device: currentDevice(), ttfb_ms: null, lcp_ms: null, nav_ms: navMs });
      };
      check();
      return () => clearTimeout(timer);
    }
  }, [enabled, pathname, queue, perfQueue]);

  useEffect(() => {
    if (!enabled) return;
    // Чистый онлайн (27.09): присутствие — только если за последнее окно был ввод
    // (`idle.ts`). Появление страницы и возврат во вкладку — тоже действие человека.
    let lastInputAt = Date.now();
    let open = sessionOpen();
    const presence = () =>
      presenceIsActive(lastInputAt, Date.now())
        ? { path: pathPattern(pathRef.current), device: currentDevice() }
        : undefined;
    const pending = () => {
      const events = queue.drain();
      return events.length ? events : undefined;
    };
    const pendingPerf = () => {
      const perf = perfQueue.drain();
      return perf.length ? perf : undefined;
    };
    const ping = () => {
      if (document.visibilityState !== "visible") return;
      lastPingRef.current = Date.now();
      const p = presence();
      const events = pending();
      const perf = pendingPerf();
      // Простой (за окно ни одного действия) закрывает отрезок онлайна.
      open = !!p;
      setSessionOpen(open);
      // Без ввода и без накопленного — запрос не нужен вовсе.
      if (!p && !events && !perf) return;
      markSent();
      send({ presence: p, events, perf }, false);
    };
    const leave = () => {
      const events = pending();
      const perf = pendingPerf();
      // Отметка ухода закрывает отрезок онлайна (219). Второй «уход» подряд
      // (pagehide сразу за visibilitychange) уже нечего закрывать. Открытый
      // отрезок закрываем, даже если последние 10 минут не было ввода (/qa
      // 04.10): иначе время в свёрнутом виде до возврата засчитывалось.
      const p = open ? (presence() ?? { path: pathPattern(pathRef.current), device: currentDevice() }) : undefined;
      open = false;
      setSessionOpen(false);
      if (!events && !perf && !p) return;
      markSent();
      send({ presence: p ? { ...p, leaving: true } : undefined, events, perf }, true);
    };
    // Действие человека; отрезок закрыт (уход, простой) — открываем сразу.
    const markInput = () => {
      lastInputAt = Date.now();
      if (!open) ping();
    };
    // LCP: последнее значение наблюдателя — оно и есть «до отрисовки».
    let lcpObserver: PerformanceObserver | null = null;
    try {
      lcpObserver = new PerformanceObserver((list) => {
        const last = list.getEntries().at(-1);
        if (last) lcpRef.current = Math.round(last.startTime);
      });
      lcpObserver.observe({ type: "largest-contentful-paint", buffered: true });
    } catch {
      lcpObserver = null;
    }
    const onVisibility = () => {
      // Ушли из вкладки — начатый замер перехода больше не про нас.
      clickAtRef.current = null;
      if (document.visibilityState === "hidden") {
        leave();
        return;
      }
      // Вернулись: уход закрыл отрезок, и markInput открывает новый отметкой
      // сразу. Запасной путь — пропущенный тик: браузер на телефоне
      // замораживает таймеры в фоне, и сам тик не догоняется.
      markInput();
      if (Date.now() - lastPingRef.current >= PRESENCE_MS) ping();
    };
    const onClick = (e: MouseEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      // Переход по внутренней ссылке: засекаем, смена пути закроет замер.
      // Правило «этот клик действительно уводит на другой путь» — в
      // `nav-timing.ts`, там же причина каждой отсечки.
      const link = el?.closest("a[href]");
      const navigates = startsNavigation(
        link
          ? {
              href: link.getAttribute("href") ?? "",
              target: link.getAttribute("target"),
              download: link.hasAttribute("download"),
            }
          : null,
        { button: e.button, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey },
        pathRef.current,
      );
      clickAtRef.current = navigates ? performance.now() : null;
      if (!el || !clicksAllowed(pathRef.current)) return;
      const name = clickName(el);
      if (!name) return;
      queue.push({ kind: "click", name, path: pathPattern(pathRef.current), device: currentDevice() });
    };

    // Вкладка отчитывалась только что и отрезок открыт — присутствие свежее;
    // накопленное уйдёт со следующим тиком или при уходе. После ухода
    // (перезагрузка закрыла отрезок) — отметка сразу, иначе время до тика пропадёт.
    lastPingRef.current = lastSentAt();
    if (!open || Date.now() - lastPingRef.current >= MOUNT_PING_AFTER_MS) ping();
    const pingTimer = setInterval(ping, PRESENCE_MS);
    for (const ev of USER_INPUT_EVENTS) document.addEventListener(ev, markInput, { capture: true, passive: true });
    document.addEventListener("click", onClick, true);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", leave);
    return () => {
      clearInterval(pingTimer);
      for (const ev of USER_INPUT_EVENTS) document.removeEventListener(ev, markInput, { capture: true });
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", leave);
      lcpObserver?.disconnect();
    };
  }, [enabled, queue, perfQueue]);

  return null;
}
