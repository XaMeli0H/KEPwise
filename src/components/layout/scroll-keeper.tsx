"use client";

// Сторож прокрутки длинного списка (спек 2026-10-06, B4): «назад» с карточки возвращает
// туда же, где человек был, а не на верх страницы.
//
// Почему это не делает браузер. Прокручивается не окно, а `<main>` оболочки (app-shell:
// `overflow-y-auto`), а экран аудита стримится: когда история возвращает адрес, списка ещё
// нет, и восстанавливать прокрутку браузеру некуда. Поэтому место запоминаем сами — в
// sessionStorage по адресу С ФИЛЬТРАМИ (они в адресе) — и возвращаем, когда список дорисован.
//
// Ставится в конец страницы: компонент монтируется, когда пришло содержимое над ним.
import { useLayoutEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { parseSavedScroll, scrollReached, scrollStorageKey } from "@/lib/layout/scroll-keep";

/** Сколько кадров ждать догрузки (~2 с при 60 Гц): дальше человек уже листает сам. */
const MAX_FRAMES = 120;
/**
 * Сколько кадров держать место даже после того, как дошли (~0,6 с). При возврате «назад»
 * роутер уже после нашей подстановки сдвигает прокрутку к началу сегмента (проверено глазами
 * 06.10: 600 → 355), и единственная попытка проигрывала ему.
 */
const HOLD_FRAMES = 36;

/** Ближайший прокручиваемый предок; нет — прокрутка документа. */
function scrollParent(el: HTMLElement | null): HTMLElement {
  for (let node = el?.parentElement ?? null; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

function read(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null; // приватный режим Safari: без памяти места, но и без падения экрана
  }
}

function write(key: string, value: number): void {
  try {
    if (value > 0) sessionStorage.setItem(key, String(Math.round(value)));
    else sessionStorage.removeItem(key);
  } catch {
    /* хранилище недоступно — место просто не запомнится */
  }
}

export function ScrollKeeper() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const anchor = useRef<HTMLSpanElement>(null);

  // Layout-эффект, а не обычный: его уборка идёт ДО того, как новая страница сдвинет
  // прокрутку `<main>` (Next ставит её наверх в своём layout-эффекте). Обычный эффект
  // убирался бы позже и успел бы записать этот ноль как «место» списка.
  useLayoutEffect(() => {
    const key = scrollStorageKey(pathname, search);
    const box = scrollParent(anchor.current);
    const top = () => (box === document.scrollingElement ? window.scrollY : box.scrollTop);
    const setTop = (y: number) => (box === document.scrollingElement ? window.scrollTo(0, y) : (box.scrollTop = y));
    // Прокрутку, которую сделал НЕ человек (наша же подстановка), записывать незачем.
    let restoring = false;
    let frozen = false;

    const save = () => {
      if (!restoring && !frozen) write(key, top());
    };

    // Возврат места: пробуем каждый кадр, пока список не дорос до сохранённой высоты.
    // Человек начал листать сам — сразу отдаём ему прокрутку.
    const target = parseSavedScroll(read(key));
    let frame = 0;
    let raf = 0;
    const stop = () => {
      restoring = false;
      cancelAnimationFrame(raf);
      box.removeEventListener("wheel", stop);
      box.removeEventListener("touchstart", stop);
      document.removeEventListener("keydown", stop);
    };
    if (target !== null) {
      restoring = true;
      box.addEventListener("wheel", stop, { passive: true });
      box.addEventListener("touchstart", stop, { passive: true });
      document.addEventListener("keydown", stop);
      const step = () => {
        setTop(target);
        frame += 1;
        if ((frame >= HOLD_FRAMES && scrollReached(top(), target)) || frame >= MAX_FRAMES) {
          stop();
          return;
        }
        raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    }

    let pendingSave = 0;
    const onScroll = () => {
      if (pendingSave) return;
      pendingSave = window.setTimeout(() => {
        pendingSave = 0;
        save();
      }, 120);
    };
    // Уход со страницы ссылкой: место — сейчас, до перехода, и больше не перезаписываем
    // (переход сам двигает прокрутку, и этот сдвиг местом не является).
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest?.("a[href]");
      if (!link) return;
      save();
      frozen = true;
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") save();
    };
    box.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("click", onClick, true);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", save);
    return () => {
      // Место ещё не вернули — не записываем текущий ноль поверх сохранённого: иначе
      // двойной монтаж (StrictMode) или смена адреса до догрузки стирали бы его.
      const unsettled = restoring;
      stop();
      if (pendingSave) window.clearTimeout(pendingSave);
      if (!unsettled) save();
      box.removeEventListener("scroll", onScroll);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", save);
    };
  }, [pathname, search]);

  return <span ref={anchor} hidden aria-hidden="true" />;
}
