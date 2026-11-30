"use client";

// Ссылки «в новой вкладке» внутри приложения KEPwise (оболочка Capacitor, `mobile/`).
//
// Зачем (25.10): оболочка ЛЮБУЮ ссылку с target="_blank" (и window.open) отдаёт
// в Safari — WKUIDelegate.createWebViewWith у Capacitor зовёт UIApplication.open
// и новое окно не создаёт. У Safari свои куки: там другая локация или вовсе нет
// сессии, и акт передачи, отчёт о ремонте, фото ДТП отвечали «not found» или
// просили войти. Переписывать 38 мест с target="_blank" не нужно — один
// перехватчик кликов на документе:
// - свой адрес (отчёт-HTML, Datenschutz, AVV) — открыть на месте: страницы
//   отчётов несут кнопку «←», плюс свайп от края;
// - свой ФАЙЛ (`/api/…`: PDF отчёта по кнопке «Открыть») — в меню «Поделиться», как файл из
//   Storage. На месте PDF занимал весь экран без единой кнопки: ни меню, ни «назад» —
//   выйти можно было только перезапуском приложения (прогон на iPad, 11.11);
// - файл из Storage (подписанная ссылка: фото, скан, PDF) — забрать и отдать в
//   меню «Поделиться», как делает DownloadLink; на месте открыть нельзя — чужой
//   хост оболочка тоже отдала бы в Safari;
// - чужой сайт (Karten, App Store, портал заказчика) — как раньше, снаружи.
// Вне приложения — только на телефоне и планшете (с 29.11): ссылка на файл, который умеет
// показать встроенный просмотр (PDF, jpg, png, webp, gif из Storage; свой `/api/…?view=1`),
// открывается в нём, остальное — как было. ПК не меняется совсем: перехватчик там даже не
// зовёт openFile.
//
// Решаем ДО скачивания, по адресу: после `await` новую вкладку iOS Safari не откроет
// (см. marktzugang/restricted-open.tsx), а просмотр без вкладки мы выбрали заранее.
// Поэтому тип берём из расширения пути ссылки, а не из ответа сервера.
import { useEffect } from "react";
import { openFile, sweepNativeDownloads } from "@/lib/download/client";
import { isOurStorageUrl } from "@/lib/storage/origin";
import { isNativeApp } from "@/lib/native/bridge";
import { isPhoneOrTablet } from "@/lib/viewer/where";
import { pageFromHash, viewerKindOfName } from "@/lib/viewer/kind";

/** Свой адрес, который отдаёт файл, а не страницу: выгрузки и отчёты живут под `/api/`. */
export function isOwnFile(url: URL): boolean {
  return url.pathname.startsWith("/api/");
}

export type InterceptPlan =
  | { action: "open"; href: string; name?: string; page: number | null }
  | { action: "assign"; href: string }
  | { action: "none" };

/** Что сделать с кликом по ссылке «в новой вкладке» (таблица § 6.3 спека). */
export function interceptPlan(input: {
  native: boolean;
  phone: boolean;
  url: URL;
  origin: string;
  fileName: string | null;
}): InterceptPlan {
  const { native, phone, url, origin, fileName } = input;
  if (!native && !phone) return { action: "none" };
  const open = (u: URL): InterceptPlan => ({
    action: "open",
    href: u.href,
    ...(fileName ? { name: fileName } : {}),
    page: pageFromHash(url.href),
  });
  if (url.origin === origin) {
    if (!isOwnFile(url)) return native ? { action: "assign", href: url.href } : { action: "none" };
    // На телефоне свой файл берём только если страница просила показ во вкладке.
    if (!native && url.searchParams.get("view") !== "1") return { action: "none" };
    // `view=1` просит PDF «для показа во вкладке» — просмотру нужен обычный файл с именем.
    const u = new URL(url.href);
    u.searchParams.delete("view");
    return open(u);
  }
  if (!isOurStorageUrl(url)) return { action: "none" };
  if (native) return open(url);
  // Имена в Storage честные: тип — по последнему сегменту пути, не по подписи ссылки.
  const last = url.pathname.slice(url.pathname.lastIndexOf("/") + 1);
  return viewerKindOfName(last) ? open(url) : { action: "none" };
}

const SWEPT_KEY = "kw-downloads-swept";

/** Чистка уже была в этом сеансе? Отмечаем сразу; сеанс недоступен — чистим как раньше. */
function sweptThisSession(): boolean {
  try {
    if (sessionStorage.getItem(SWEPT_KEY)) return true;
    sessionStorage.setItem(SWEPT_KEY, "1");
  } catch {
    /* хранилище закрыто — не мешаем чистке */
  }
  return false;
}

/** Расширение последнего сегмента пути ссылки: подсказка типа для файла без расширения в подписи. */
function pathExt(href: string): string | undefined {
  try {
    const last = new URL(href).pathname.split("/").pop() ?? "";
    return /\.([A-Za-z0-9]{1,5})$/.exec(last)?.[1].toLowerCase();
  } catch {
    return undefined;
  }
}

export function NativeLinks() {
  useEffect(() => {
    // Чистка недокачанного — только в приложении, там файлы лежат на устройстве.
    // Раз за сеанс приложения: перезагрузка страницы под открытым QuickLook или «Поделиться» не
    // должна стереть файл, который сейчас показан (при запуске оболочка чистит сама).
    if (isNativeApp() && !sweptThisSession()) void sweepNativeDownloads();
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const a = (e.target as Element | null)?.closest?.("a[target]");
      if (!(a instanceof HTMLAnchorElement) || a.target !== "_blank" || !a.href) return;
      // Телефон проверяем в момент клика: на этапе рендера navigator ещё не тот (SSR).
      const native = isNativeApp();
      const phone = !native && isPhoneOrTablet();
      if (!native && !phone) return;
      let url: URL;
      try {
        url = new URL(a.href, location.href);
      } catch {
        return;
      }
      if (url.protocol !== "https:" && url.protocol !== "http:") return;
      const p = interceptPlan({ native, phone, url, origin: location.origin, fileName: a.dataset.fileName ?? (a.getAttribute("download") || null) });
      if (p.action === "none") return;
      e.preventDefault();
      if (p.action === "assign") location.assign(p.href);
      else void openFile(p.href, { name: p.name, page: p.page, typeHint: pathExt(p.href) });
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  return null;
}
