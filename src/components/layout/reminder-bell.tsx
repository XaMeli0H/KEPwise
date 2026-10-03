"use client";

// src/components/layout/reminder-bell.tsx — колокольчик с числом напоминаний.
//
// История. До 12.09 оболочка ждала движок напоминаний до первого байта на
// каждой странице; потом его унесли в `<Suspense>`, и HTML стал уходить сразу.
// Но считаться он продолжал при каждом рендере оболочки — а оболочка
// перерисовывается не только при загрузке, но и после КАЖДОГО сохранения
// (server action + revalidatePath). Замер 25.09 на локальной прод-сборке:
// сохранить карточку сотрудника — 72 запроса к базе, больше половины ради
// этой цифры. Десять человек, которые что-то делают, упирали базу в неё.
//
// Теперь значок сам спрашивает `/api/reminders/badge` — и не чаще раза в
// минуту: при появлении, при переходе по разделам и при возврате во вкладку.
// Кто просто держит приложение открытым, не стоит базе ничего.
// Цифра живёт в sessionStorage вкладки, поэтому переход не рисует её заново с
// нуля; страница `/reminders` публикует сюда своё свежее число, и после неё
// значок и лента совпадают сразу, а не через минуту.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppIcon } from "@/components/ui/app-icon";

/** Моложе этого — не спрашиваем: значок может отстать от ленты максимум на минуту. */
const FRESH_MS = 60_000;
const EVENT = "kw:reminder-badge";

interface Stored {
  count: number;
  at: number;
}

const storageKey = (cacheKey: string) => `kw-bell:${cacheKey}`;

// Значок с 03.10 стоит в оболочке дважды — в шапке телефона и в меню слева на
// ПК (виден один, в разметке оба), поэтому «уже спрашиваем» — общий на модуль,
// а не на экземпляр: иначе первый заход слал бы два одинаковых запроса.
let inFlight = false;

function read(cacheKey: string): Stored | null {
  try {
    const raw = sessionStorage.getItem(storageKey(cacheKey));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Stored>;
    return typeof v.count === "number" && typeof v.at === "number" ? { count: v.count, at: v.at } : null;
  } catch {
    // Приватное окно или запрет на данные сайта: живём без памяти вкладки.
    return null;
  }
}

function write(cacheKey: string, count: number) {
  try {
    sessionStorage.setItem(storageKey(cacheKey), JSON.stringify({ count, at: Date.now() }));
  } catch {
    /* см. read */
  }
}

/** Свежее число от страницы `/reminders`: значок перестаёт ждать своей минуты. */
export function publishReminderBadge(cacheKey: string, count: number) {
  write(cacheKey, count);
  window.dispatchEvent(new Event(EVENT));
}

export function BellLink({ label, count = 0 }: { label: string; count?: number }) {
  return (
    <Link href="/reminders" aria-label={label} className="relative shrink-0 rounded-lg p-2 text-muted-foreground hover:bg-muted">
      <AppIcon name="bell" className="size-5" />
      {count > 0 && (
        <span className="absolute -top-0.5 right-0 min-w-[1.1rem] rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">
          {count > 9 ? "9+" : count}
        </span>
      )}
    </Link>
  );
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  return () => window.removeEventListener(EVENT, onChange);
}

/**
 * Бейдж: персональные напоминания зрителя + `extra` от оболочки (ожидающий
 * запрос доступа — его оболочка знает сама, дёшево). `cacheKey` — пользователь
 * и организация: сменил фирму — чужая цифра не показывается.
 *
 * Цифра — внешнее хранилище (память вкладки), поэтому `useSyncExternalStore`, а
 * не состояние: эффект только сходит за свежим числом и объявит о нём событием.
 */
export function ReminderBell({ label, cacheKey, extra = 0 }: { label: string; cacheKey: string; extra?: number }) {
  // Снимок — строка из sessionStorage: строки сравниваются по значению, и
  // React не перерисовывает значок, пока число действительно не сменилось.
  const raw = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return sessionStorage.getItem(storageKey(cacheKey));
      } catch {
        return null;
      }
    },
    () => null,
  );
  const count = raw ? (read(cacheKey)?.count ?? 0) : 0;
  const pathname = usePathname();

  const refresh = useCallback(async () => {
    const stored = read(cacheKey);
    if (stored && Date.now() - stored.at < FRESH_MS) return;
    if (inFlight || document.visibilityState !== "visible") return;
    inFlight = true;
    try {
      const res = await fetch("/api/reminders/badge", { cache: "no-store", credentials: "same-origin" });
      if (!res.ok) return;
      const body = (await res.json()) as { count?: number | null };
      if (typeof body.count === "number") publishReminderBadge(cacheKey, body.count);
    } catch {
      // Значок не критичен: сеть пропала — остаётся прежняя цифра.
    } finally {
      inFlight = false;
    }
  }, [cacheKey]);

  // Переход по разделам — знак, что человек работает: пора сверить цифру, если
  // она старше минуты. Сохранение без перехода догонит следующий переход.
  useEffect(() => {
    void refresh();
  }, [refresh, pathname]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  return <BellLink label={label} count={count + extra} />;
}

/** Страница `/reminders` отдаёт значку своё число, посчитанное тем же движком. */
export function ReminderBadgeSync({ cacheKey, count }: { cacheKey: string; count: number }) {
  useEffect(() => {
    publishReminderBadge(cacheKey, count);
  }, [cacheKey, count]);
  return null;
}
