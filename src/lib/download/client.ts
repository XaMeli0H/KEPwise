"use client";

// src/lib/download/client.ts — один путь скачивания файла для всего приложения.
//
// Зачем (заявка 02.10): KEPwise стоит у людей на экране «Домой» (manifest
// `display: standalone`). Переход по ссылке-вложению (`<a href="/api/…">`,
// `location.assign(url)`) iOS в таком режиме открывает просмотрщиком ПОВЕРХ
// приложения без кнопки «назад» — выйти можно, только убив приложение. Поэтому
// файл забираем сами (fetch → blob) и на iPhone/iPad отдаём системному меню
// «Поделиться» («Сохранить в Файлы», WhatsApp, почта): приложение остаётся на
// месте. На компьютере и Android — обычное сохранение через `a[download]`.
//
// Состояние (идёт загрузка, «файл готов», ошибка) живёт здесь, рисует его
// `DownloadHost` в оболочке. Спек: docs/superpowers/specs/2026-10-02-downloads-names-pdf-design.md § 1.

import { callNative, isNativeApp } from "@/lib/native/bridge";

export type DownloadState =
  | { kind: "idle" }
  /** `hidden` — человек скрыл плашку крестиком; запрос при этом идёт дальше. */
  | { kind: "busy"; url: string; hidden?: boolean }
  /** Файл собран, но жест для меню «Поделиться» протух — нужен ещё один тап. */
  | { kind: "ready"; file: File }
  /** Ключ словаря: компонент не тянет messages.ts в бандл, текст переводит хост. */
  | { kind: "error"; key: string };

let state: DownloadState = { kind: "idle" };
const listeners = new Set<() => void>();

function set(next: DownloadState) {
  state = next;
  for (const l of listeners) l();
}

export function subscribeDownload(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export const getDownloadState = (): DownloadState => state;
/**
 * Крестик. Во время сборки плашка только прячется (/qa 02.10): запрос идёт, и
 * его не отменить, не потеряв строку журнала выгрузок, — но и держать человека
 * перед «Готовлю файл…» минуты без выхода нельзя.
 */
export const dismissDownload = () => set(state.kind === "busy" ? { ...state, hidden: true } : { kind: "idle" });

/** iPhone/iPad. iPadOS представляется Mac'ом — его выдают сенсорные точки. */
function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/**
 * Запущено с экрана «Домой». Только там просмотрщик iOS запирает человека:
 * в Safari-вкладке скачивание через `a[download]` работает как надо.
 */
function isStandalone(): boolean {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** Расширение по типу содержимого — для имён, которые пришли без него. */
const EXT_BY_TYPE: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/gif": "gif",
  "text/csv": "csv",
  "text/html": "html",
  "text/plain": "txt",
  "application/zip": "zip",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
};

/**
 * Имя файла с расширением. Документ из хранилища приходил как «versicherungsschein» —
 * без «.pdf» телефон не знает, чем его открыть, и в «Файлах» он лежит безымянным типом
 * (прогон на iPad, 11.11). Есть расширение — имя не трогаем.
 */
export function withExtension(name: string, type: string | null | undefined): string {
  if (/\.[A-Za-z0-9]{1,5}$/.test(name)) return name;
  const ext = EXT_BY_TYPE[(type ?? "").split(";")[0].trim().toLowerCase()];
  return ext ? `${name}.${ext}` : name;
}

/** Имя из `filename*` (UTF-8) или `filename` заголовка ответа. */
export function fileNameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      /* битая кодировка — берём запасное имя ниже */
    }
  }
  const plain = /filename\s*=\s*"([^"]+)"/i.exec(header) ?? /filename\s*=\s*([^;]+)/i.exec(header);
  return plain ? plain[1].trim() : null;
}

/**
 * Запасное имя по адресу: ASCII-параметр `download` подписанной ссылки Storage,
 * иначе последний сегмент пути.
 */
function nameFromUrl(raw: string): string {
  try {
    const u = new URL(raw, location.href);
    const param = u.searchParams.get("download");
    if (param && param !== "true") return param;
    return decodeURIComponent(u.pathname.split("/").pop() || "") || "KEPwise";
  } catch {
    return "KEPwise";
  }
}

/** Код отказа → ключ словаря. Голое «Forbidden» человеку ничего не объясняет. */
async function errorKey(res: Response): Promise<string> {
  const header = res.headers.get("x-error-code");
  if (header) return header;
  if (res.headers.get("content-type")?.includes("application/json")) {
    const json = (await res.json().catch(() => null)) as { error?: string } | null;
    if (json?.error) return json.error;
  }
  if (res.status === 401) return "errSessionExpired";
  if (res.status === 403) return "dlErrNoRight";
  return "dlErrBuild";
}

function saveViaAnchor(file: File) {
  const href = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = href;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Сразу отзывать нельзя: Safari ещё читает blob после click().
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

// Внутри приложения KEPwise (оболочка Capacitor, мост — `@/lib/native/bridge`)
// `a[download]` не работает вовсе (WKWebView молча игнорирует), а
// `display-mode: standalone` не срабатывает — поэтому своя ветка.

/** Base64 без префикса data: — так Filesystem.writeFile принимает двоичные данные. */
async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/**
 * Файл → кэш приложения → системное меню «Поделиться» («Сохранить в Файлы»,
 * WhatsApp, почта). Жест пользователя нативному меню не нужен — плашка «Файл
 * готов» здесь не появляется.
 */
async function shareNative(file: File): Promise<void> {
  try {
    const written = await callNative<{ uri: string }>("Filesystem", "writeFile", {
      path: `downloads/${file.name.replace(/[/\\]/g, "-")}`,
      data: await toBase64(file),
      directory: "CACHE",
      recursive: true,
    });
    // Файл готов — плашку «готовится» убираем ДО меню: «Поделиться» ждёт человека сколько
    // угодно, и плашка висела под ним всё это время (прогон на iPad, 11.11).
    set({ kind: "idle" });
    await callNative("Share", "share", { files: [written.uri], title: file.name });
  } catch (e) {
    // Человек закрыл меню — это его выбор, не ошибка.
    const message = (e as { message?: string })?.message ?? "";
    set(/cancel/i.test(message) ? { kind: "idle" } : { kind: "error", key: "dlErrBuild" });
  }
}

/**
 * Отдать готовый файл человеку. В приложении KEPwise — нативное меню «Поделиться».
 * На iOS с экрана «Домой» — меню «Поделиться» браузера;
 * если жест протух (файл собирался дольше пары секунд) — плашка «Файл готов»,
 * тап по ней даёт свежий жест.
 */
export async function deliverFile(file: File, opts: { gestureFresh?: boolean } = {}): Promise<void> {
  if (isNativeApp()) return shareNative(file);
  if (isIos() && isStandalone() && navigator.canShare?.({ files: [file] })) {
    if (opts.gestureFresh === false) {
      set({ kind: "ready", file });
      return;
    }
    try {
      await navigator.share({ files: [file] });
      set({ kind: "idle" });
    } catch (e) {
      const name = (e as { name?: string })?.name;
      // Человек закрыл меню — это его выбор, не ошибка.
      if (name === "AbortError") set({ kind: "idle" });
      // NotAllowedError — жест протух; InvalidStateError — прошлое меню ещё открыто.
      else set({ kind: "ready", file });
    }
    return;
  }
  saveViaAnchor(file);
  set({ kind: "idle" });
}

/** Момент нажатия — от него downloadSigned считает, годен ли ещё жест. */
export const gestureStart = (): number => Date.now();

/**
 * Предел ожидания одного запроса: самый долгий маршрут (досье) живёт до 300 с
 * (maxDuration); сеть, оборвавшаяся посреди ответа, иначе держала бы «Готовлю
 * файл…» до таймаута браузера — минуты.
 */
const TIMEOUT_MS = 310_000;

/** Сколько ждать сборку файла, пока жест ещё годен для `share` (WebKit — около 5 с). */
const FRESH_MS = 3000;

/**
 * Скачать файл по адресу нашего маршрута. Ответ — сам файл вложением или JSON
 * `{ url, fileName }` (подписанная ссылка Storage: досье, анкета, Nachweis).
 *
 * `name` — имя, если сервер его не скажет (вложение чата, архив импорта).
 * UTF-8 имя у Storage кросс-доменно не прочесть, а параметр `download`
 * storage-js кодирует дважды — поэтому имя приходит в JSON (спек § 1, П1).
 */
export async function downloadFile(url: string, opts: { name?: string } = {}): Promise<boolean> {
  // Повторный тап, пока файл собирается, — не второй запрос: журнал выгрузок —
  // доказательство (HGB), двойная запись в нём не косметика.
  // Не молча (/qa 02.10): спрятанную плашку показываем снова — «файл ещё готовится».
  if (state.kind === "busy") {
    set({ ...state, hidden: false });
    return false;
  }
  set({ kind: "busy", url });
  const started = Date.now();
  try {
    let res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) {
      set({ kind: "error", key: await errorKey(res) });
      return false;
    }
    let name = opts.name ?? null;
    if (res.headers.get("content-type")?.includes("application/json")) {
      const json = (await res.json().catch(() => null)) as { url?: string; fileName?: string; error?: string } | null;
      if (!json?.url) {
        set({ kind: "error", key: json?.error ?? "dlErrBuild" });
        return false;
      }
      name = json.fileName ?? name;
      res = await fetch(json.url, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) {
        set({ kind: "error", key: "dlErrBuild" });
        return false;
      }
    } else {
      name = fileNameFromDisposition(res.headers.get("content-disposition")) ?? name;
    }
    const blob = await res.blob();
    const file = new File([blob], withExtension(name || nameFromUrl(res.url || url), blob.type), { type: blob.type || "application/octet-stream" });
    await deliverFile(file, { gestureFresh: Date.now() - started < FRESH_MS });
    return true;
  } catch {
    set({ kind: "error", key: "rptErrNetwork" });
    return false;
  }
}

/**
 * Скачать по подписанной ссылке Storage, которую экран уже получил сам (POST
 * Marktzugang, server action шаблона инструктажа, архив импорта, чат).
 * `startedAt` — момент нажатия: от него считается, годен ли ещё жест.
 */
export async function downloadSigned(url: string, name: string | undefined, startedAt = Date.now()): Promise<boolean> {
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) {
      set({ kind: "error", key: "dlErrBuild" });
      return false;
    }
    const blob = await res.blob();
    const file = new File([blob], withExtension(name || nameFromUrl(url), blob.type), { type: blob.type || "application/octet-stream" });
    await deliverFile(file, { gestureFresh: Date.now() - startedAt < FRESH_MS });
    return true;
  } catch {
    set({ kind: "error", key: "rptErrNetwork" });
    return false;
  }
}

/** Файл, собранный прямо в браузере (KEPgeo CSV, выгрузка данных сотрудника). */
export function downloadBlob(blob: Blob, name: string): Promise<void> {
  return deliverFile(new File([blob], name, { type: blob.type || "application/octet-stream" }));
}
