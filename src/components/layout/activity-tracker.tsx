"use client";

// Трекер активности в оболочке (спек 2026-09-13-admin-domain-analytics-design,
// «Сбор»): просмотры при смене пути, клики через один слушатель на document,
// пинг присутствия раз в минуту, пока вкладка видима. Пачка событий уходит раз
// в 10 с и при уходе со страницы (sendBeacon). Ничего не читаем из полей форм —
// имя события строит clickName по правилам приватности (src/lib/activity/names).
// Монтируется только для обычных аккаунтов с организацией: enabled=false — тишина.
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { clickName, clicksAllowed, deviceOf, pathPattern, type ActivityDevice } from "@/lib/activity/names";
import { createQueue, type ActivityEvent } from "@/lib/activity/queue";

const ENDPOINT = "/api/track";
const FLUSH_MS = 10_000;
const PRESENCE_MS = 60_000;

interface TrackBody {
  presence?: { path: string; device: ActivityDevice };
  events?: ActivityEvent[];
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
  // Текущий путь для слушателя кликов и пинга — без пересоздания слушателей.
  const pathRef = useRef("/");

  // Смена пути = просмотр раздела.
  useEffect(() => {
    if (!enabled || !pathname) return;
    pathRef.current = pathname;
    const p = pathPattern(pathname);
    queue.push({ kind: "view", name: p, path: p, device: currentDevice() });
  }, [enabled, pathname, queue]);

  useEffect(() => {
    if (!enabled) return;
    const presence = () => ({ path: pathPattern(pathRef.current), device: currentDevice() });
    const pending = () => {
      const events = queue.drain();
      return events.length ? events : undefined;
    };
    const flush = () => {
      const events = pending();
      if (events) send({ events }, false);
    };
    const ping = () => {
      if (document.visibilityState !== "visible") return;
      send({ presence: presence(), events: pending() }, false);
    };
    const leave = () => send({ presence: presence(), events: pending() }, true);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") leave();
    };
    const onClick = (e: MouseEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (!el || !clicksAllowed(pathRef.current)) return;
      const name = clickName(el);
      if (!name) return;
      queue.push({ kind: "click", name, path: pathPattern(pathRef.current), device: currentDevice() });
    };

    ping();
    const flushTimer = setInterval(flush, FLUSH_MS);
    const pingTimer = setInterval(ping, PRESENCE_MS);
    document.addEventListener("click", onClick, true);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", leave);
    return () => {
      clearInterval(flushTimer);
      clearInterval(pingTimer);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", leave);
    };
  }, [enabled, queue]);

  return null;
}
