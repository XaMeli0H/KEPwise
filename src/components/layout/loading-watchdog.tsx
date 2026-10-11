"use client";

// Сторож зависшей загрузки (10.10): делает за человека тот «тап в соседний
// раздел» или перезагрузку, которыми клиенты вытаскивали бесконечный логотип.
// Решения и их причины — в src/lib/activity/stuck-watch.ts; здесь только руки:
// раз в секунду смотрим, есть ли на экране пометка ожидания (data-kw-loading),
// и выполняем то, что сказала логика.
//
// Каждое срабатывание пишется в журнал активности (usage_events, kind=action):
// navStuck — что сделали, navRecovered — что помогло. Так через неделю видно,
// где и как часто виснет, и какая из причин настоящая. Ни одного ожидания в
// оболочке: компонент клиентский, данные — из уже собранной сессии.
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { deviceOf, pathPattern } from "@/lib/activity/names";
import type { ClientAction } from "@/lib/activity/event-labels";
import {
  IDLE,
  LOADING_ATTR,
  RELOAD_COOLDOWN_MS,
  loadingKindOf,
  reloadAllowed,
  stuckTick,
  type StuckState,
  type StuckStep,
} from "@/lib/activity/stuck-watch";

const TICK_MS = 1000;
const RELOAD_KEY = "kw-stuck:reload";

type ReloadMark = { path: string; at: number; checked?: boolean };

function readReload(): ReloadMark | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(RELOAD_KEY) ?? "null") as ReloadMark | null;
    return v && typeof v.path === "string" && typeof v.at === "number" ? v : null;
  } catch {
    return null;
  }
}

function writeReload(mark: ReloadMark) {
  try {
    sessionStorage.setItem(RELOAD_KEY, JSON.stringify(mark));
  } catch {
    /* приватное окно: без памяти защита от петли — только у текущей страницы */
  }
}

function loadingNow() {
  const nodes = document.querySelectorAll(`[${LOADING_ATTR}]`);
  return loadingKindOf(Array.from(nodes, (n) => n.getAttribute(LOADING_ATTR)));
}

export function LoadingWatchdog({ track }: { track: boolean }) {
  const router = useRouter();

  useEffect(() => {
    let state: StuckState = IDLE;
    let last: StuckStep | null = null;
    let lastAt = performance.now();
    let resumed = false;

    // Своя отправка, а не очередь трекера: перед перезагрузкой событие должно
    // уйти сразу (sendBeacon переживает уход со страницы). Срабатывания редки.
    const report = (name: ClientAction, meta: Record<string, unknown>) => {
      if (!track) return;
      const body = JSON.stringify({
        events: [
          {
            kind: "action",
            name,
            path: pathPattern(location.pathname),
            device: deviceOf(navigator.userAgent, window.innerWidth),
            meta,
          },
        ],
      });
      try {
        if (navigator.sendBeacon?.("/api/track", new Blob([body], { type: "application/json" }))) return;
      } catch {
        /* ниже — обычный запрос */
      }
      void fetch("/api/track", {
        method: "POST",
        body,
        keepalive: true,
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
      }).catch(() => {});
    };

    // Страница открылась после нашей перезагрузки: как только экран готов —
    // запишем, что перезагрузка помогла (один раз).
    const mark = readReload();
    let checkReload = Boolean(
      mark && !mark.checked && mark.path === location.pathname && Date.now() - mark.at < RELOAD_COOLDOWN_MS,
    );

    const tick = () => {
      const now = performance.now();
      // Таймеры в фоне замирают: после возврата прошедшее время не считаем ожиданием.
      const dt = Math.min(now - lastAt, 2 * TICK_MS);
      lastAt = now;
      const loading = loadingNow();
      if (checkReload && !loading && mark) {
        checkReload = false;
        writeReload({ ...mark, checked: true });
        report("navRecovered", { by: "reload" });
      }
      const r = stuckTick(
        state,
        {
          loading,
          visible: document.visibilityState === "visible",
          dt,
          reloadAllowed: reloadAllowed(readReload(), location.pathname, Date.now()),
          resumed,
        },
        last,
      );
      resumed = false;
      const before = state;
      state = r.state;
      const out = r.out;
      if (out.do === "refresh") {
        report("navStuck", { step: "refresh", kind: loading, resume: out.resume, hidden: state.wasHidden, ms: Math.round(state.total) });
        last = "refresh";
        router.refresh();
      } else if (out.do === "reload") {
        report("navStuck", { step: "reload", kind: loading, resume: false, hidden: state.wasHidden, ms: Math.round(state.total) });
        writeReload({ path: location.pathname, at: Date.now() });
        last = "reload";
        window.location.reload();
      } else if (out.do === "recovered") {
        report("navRecovered", { by: out.by, ms: Math.round(before.total) });
        last = null;
      }
    };

    const onResume = () => {
      if (document.visibilityState !== "visible") return;
      resumed = true;
      tick();
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) onResume();
    };
    const timer = setInterval(tick, TICK_MS);
    document.addEventListener("visibilitychange", onResume);
    window.addEventListener("online", onResume);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onResume);
      window.removeEventListener("online", onResume);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [router, track]);

  return null;
}
