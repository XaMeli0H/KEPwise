"use client";

// Уход с формы, шторки или мастера так, чтобы стрелка «назад» после него вела
// туда, куда человек ждёт. Правило и причина — в `src/lib/layout/leave.ts`.
import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { canStepBack, closeMove, stepsBackTo, type HistoryProbe } from "@/lib/layout/leave";
import { readLedger } from "@/components/layout/history-ledger";

type NavEntry = { url?: string | null };
type NavigationLike = {
  canGoBack?: unknown;
  currentEntry?: { index?: unknown } | null;
  entries?: () => NavEntry[];
};

/**
 * Записи истории вкладки и индекс текущей. Navigation API знает их точно; без него
 * (WebKit до iOS 26.2) — книга истории, которую ведём сами (`HistoryLedger` в корневом
 * layout, src/lib/layout/history-ledger.ts). Нет ни того, ни другого — undefined:
 * решать по длине истории, как раньше.
 */
function readEntries(): { entries?: (string | null)[]; index?: number } {
  const nav = (window as unknown as { navigation?: NavigationLike }).navigation;
  const index = nav?.currentEntry?.index;
  if (typeof index === "number" && typeof nav?.entries === "function") {
    return { entries: nav.entries().map((e) => e?.url ?? null), index };
  }
  return readLedger() ?? {};
}

/** Снимок истории вкладки для `canStepBack`. */
export function readHistoryProbe(): HistoryProbe {
  const nav = (window as unknown as { navigation?: NavigationLike }).navigation;
  const probe: HistoryProbe = { length: window.history.length, origin: window.location.origin };
  if (typeof nav?.canGoBack === "boolean") probe.canGoBack = nav.canGoBack;
  const { entries, index } = readEntries();
  if (entries && typeof index === "number") {
    // Запись под текущей: другой сайт и чужие вкладки Navigation API не показывает (url — null),
    // книга истории записей старше себя не знает — под первой известной для неё пусто.
    probe.previousUrl = index > 0 ? (entries[index - 1] ?? null) : null;
  }
  return probe;
}

/** Есть ли куда вернуться шагом назад, не уходя из приложения. */
export function hasHistoryBehind(): boolean {
  return canStepBack(readHistoryProbe());
}

// Перечитать экран после шага назад — через переход оболочки с «подталкиванием»
// (`useSettledRefresh`): голый router.refresh() на большой карточке сотрудника в
// прод-сборке иногда повисал до первого клика (27.09). Хук формы к этому моменту уже
// размонтирован, поэтому подталкивает оболочка: AppShell регистрирует свой refresh.
let shellRefresh: (() => void) | null = null;

/** Оболочка (AppShell) отдаёт свой устойчивый refresh; возвращает снятие регистрации. */
export function registerShellRefresh(refresh: () => void): () => void {
  shellRefresh = refresh;
  return () => {
    if (shellRefresh === refresh) shellRefresh = null;
  };
}

/** Перечитать текущий экран: устойчиво через оболочку, без неё — обычным refresh. */
export function settledRefresh(router: { refresh(): void }) {
  if (shellRefresh) shellRefresh();
  else router.refresh();
}

/** Сделать `then` на экране, куда вернул шаг назад. Без popstate (ушли со страницы) — ничего. */
export function afterBack(then: () => void) {
  const onPop = () => {
    window.clearTimeout(timer);
    then();
  };
  // Слушатель Next стоит раньше нашего: к нашему вызову роутер уже знает новый адрес.
  window.addEventListener("popstate", onPop, { once: true });
  // Шаг назад увёл с приложения — не держим слушатель до чужого «назад» через час.
  const timer = window.setTimeout(() => window.removeEventListener("popstate", onPop), 3000);
}

export interface Leave {
  /** Закрыть экран: вернуться к тому, что было под ним; истории нет — на `fallback`.
   *  `refresh` — данные под формой изменились (сохранили), экран под ней перечитать. */
  back(fallback: string, opts?: { refresh?: boolean }): void;
  /** Вернуться к экрану под формой и заменить его адрес на `href` (тот же экран с
   *  отметкой: `?held=1`, `?notReleased=1`). Истории нет — замена текущего на `href`. */
  backTo(href: string): void;
  /** Сохранение открывает новый экран (созданная запись): форма уходит из истории. */
  to(href: string, opts?: { refresh?: boolean }): void;
  /** Вернуться к ближайшему экрану с адресом `href` на один-два шага ниже (через
   *  удалённую карточку — сразу к списку), с отметкой из `href`, если она есть; фильтры
   *  того экрана остаются. Такого экрана рядом нет — `href` вместо текущего (`to`).
   *  Браузер не показывает записи — `unknown`: "to" (по умолчанию) или "backTo". */
  returnTo(href: string, opts?: { unknown?: "to" | "backTo"; maxSteps?: 1 | 2 }): void;
}

export function useLeave(): Leave {
  const router = useRouter();
  return useMemo<Leave>(() => {
    const leave: Leave = {
      back(fallback, opts) {
        if (closeMove(hasHistoryBehind()) === "back") {
          if (opts?.refresh) afterBack(() => settledRefresh(router));
          router.back();
        } else {
          router.replace(fallback, { scroll: false });
          if (opts?.refresh) settledRefresh(router);
        }
      },
      backTo(href) {
        if (closeMove(hasHistoryBehind()) === "back") {
          afterBack(() => {
            router.replace(href, { scroll: false });
            settledRefresh(router);
          });
          router.back();
        } else {
          router.replace(href, { scroll: false });
          settledRefresh(router);
        }
      },
      to(href, opts) {
        router.replace(href);
        if (opts?.refresh) settledRefresh(router);
      },
      returnTo(href, opts) {
        const origin = window.location.origin;
        const target = new URL(href, origin);
        const { entries, index } = readEntries();
        const steps = stepsBackTo(entries, index, origin, target.pathname, opts?.maxSteps ?? 2);
        if (typeof steps === "number") {
          const below = new URL(entries![index! - steps]!, origin);
          afterBack(() => {
            // Отметка в адресе (?held=1) — заменить; без неё экран остаётся со своими фильтрами.
            if (target.search && target.search !== below.search) router.replace(href, { scroll: false });
            settledRefresh(router);
          });
          if (steps === 1) router.back();
          else window.history.go(-steps);
          return;
        }
        if (steps === undefined && opts?.unknown === "backTo") leave.backTo(href);
        else leave.to(href, { refresh: true });
      },
    };
    return leave;
  }, [router]);
}
