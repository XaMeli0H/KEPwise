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
//
// «Открыть» (`openFile`, `openSigned`, `openSignedAfter`) — второй путь: на телефоне, планшете
// и в приложении файл не скачивается, а показывается. Просмотр открывается сразу по нажатию
// («загрузка», ✕), запрос идёт с его сигналом отмены, готовый файл `presentFile` отдаёт системному
// просмотру оболочки (плагин `FilePreview`), просмотрщику сайта или — тип, который они не
// показывают, — «Поделиться» или сохранению (`handOver`). Загрузку, ошибки и запасной путь
// показывает сам просмотр: плашку выгрузок и её защиту от повторного нажатия «открыть» не
// трогает никогда — и на ярлыке iPhone, где для «Поделиться» протух жест: тогда файл остаётся в
// просмотре с кнопкой. На ПК `openFile`/`openSigned` — ровно `downloadFile`/`downloadSigned`.
// Спек: docs/superpowers/specs/2026-11-28-document-preview-design.md § 6.2.

import { FALLBACK_DOC_NAME, isReadableBase } from "@/lib/export/doc-file-name";
import { errorCode } from "@/lib/i18n/action-errors";
import { callNative, hasNativePlugin, isNativeApp } from "@/lib/native/bridge";
import { isOurStorageUrl } from "@/lib/storage/origin";
import { viewerKindOfType } from "@/lib/viewer/kind";
import {
  beginViewer,
  closeViewer,
  getViewerState,
  renameViewer,
  showError,
  showFile,
  subscribeViewer,
} from "@/lib/viewer/store";
import { wantsInPageViewer } from "@/lib/viewer/where";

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
 * Что в конце имени считается расширением. Подпись «Anhörungsbogen 12.03.2026» кончается
 * на «.2026» — это дата, и без «.pdf» системный просмотр файл бы не открыл (прогулка 29.11).
 */
const KNOWN_EXT = new Set([...Object.values(EXT_BY_TYPE), "jpeg", "htm", "heic", "heif", "doc", "ppt", "pptx", "xls"]);

/** Расширения общих типов: своё известное расширение файла они не заменяют. */
const GENERIC_EXT = new Set(["zip", "txt"]);

/**
 * Имя файла с расширением ЕГО типа. Документ из хранилища приходил как «versicherungsschein» —
 * без «.pdf» телефон не знает, чем его открыть, и в «Файлах» он лежит безымянным типом
 * (прогон на iPad, 11.11). Тип — по самому файлу, не по подписи: «IMG_0123.HEIC» у фото,
 * пережатого в JPEG, становится «IMG_0123.jpg» — системный просмотр судит по расширению.
 * Своё расширение (jpg и jpeg — одно) не трогаем; тип неизвестен — имя как есть. Замена чужого
 * расширения — только при «открыть» (`mode: "open"`); выгрузка (`"download"`) — как на main.
 */
export function withExtension(
  name: string,
  type: string | null | undefined,
  mode: "open" | "download" = "open",
): string {
  const ext = EXT_BY_TYPE[(type ?? "").split(";")[0].trim().toLowerCase()];
  if (!ext) return name;
  // Выгрузки (ПК и приложение) называются как до просмотра: есть любое расширение — имя не трогаем
  if (mode === "download") return /\.[A-Za-z0-9]{1,5}$/.test(name) ? name : `${name}.${ext}`;
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(name);
  if (!m || !KNOWN_EXT.has(m[1].toLowerCase())) return `${name}.${ext}`;
  const own = m[1].toLowerCase();
  if (own === ext || (own === "jpeg" && ext === "jpg")) return name;
  // Общий тип точнее не скажет: xlsx/docx внутри — zip, csv отдают как text/plain
  if (GENERIC_EXT.has(ext)) return name;
  return `${name.slice(0, m.index)}.${ext}`;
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
 * Технический префикс имени объекта хранилища `‹13 цифр›-‹8 знаков›-` — человеку он ни к чему.
 * Материалы инструктажа лежат как `‹13 цифр›-имя`, без 8 знаков (`material-upload.ts`).
 */
const STORAGE_PREFIX = /^\d{10,}-(?:[0-9a-f]{8}-)?/;

/**
 * Запасное имя по адресу: ASCII-параметр `download` подписанной ссылки Storage,
 * иначе последний сегмент пути без технического префикса.
 */
export function nameFromUrl(raw: string, mode: "open" | "download" = "open"): string {
  try {
    const u = new URL(raw, location.href);
    const param = u.searchParams.get("download");
    if (param && param !== "true") return param;
    const name = decodeURIComponent(u.pathname.split("/").pop() || "").replace(STORAGE_PREFIX, "");
    if (!name) return "KEPwise";
    // Выгрузки (ПК и приложение) называются как на main — подмена «Dokument» только при «открыть»
    if (mode === "download") return name;
    // Кириллица при загрузке стала «_» (решение владельца №196): нечитаемое имя — «Dokument».
    // Номер без «_» («2026-0412», «RE-4711») — читаемый, хоть букв в нём и меньше трёх
    const ext = /\.[A-Za-z0-9]{1,8}$/.exec(name)?.[0] ?? "";
    const base = name.slice(0, name.length - ext.length);
    const readable = isReadableBase(base, { keepWordSeparators: true }) || (!base.includes("_") && /\d/.test(base));
    return readable ? name : FALLBACK_DOC_NAME + ext;
  } catch {
    return "KEPwise";
  }
}

/** Код отказа → ключ словаря. Голое «Forbidden» человеку ничего не объясняет. */
async function errorKey(res: Response, url: string): Promise<string> {
  // Хранилище говорит своими кодами (`not_found`, …) — словарь их не знает; протухшую ссылку
  // (400/401/403) объясняет флаг expired, остальное — «файл не собрался»
  if (!isSameOrigin(res.url || url) && res.status !== 400 && res.status !== 401 && res.status !== 403) return "dlErrBuild";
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

/**
 * Подписанная ссылка хранилища живёт час: 400/401/403 от Storage — ссылка протухла, а не
 * «нет права». Просмотр скажет «обнови страницу» и даст кнопку; плашка выгрузок — по-старому.
 */
function linkExpired(res: Response, url: string): boolean {
  if (res.status !== 400 && res.status !== 401 && res.status !== 403) return false;
  try {
    return /\/storage\/v1\/object\//.test(new URL(res.url || url, location.href).pathname);
  } catch {
    return false;
  }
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

/** Номер попытки для папки копии там, где `crypto.randomUUID` нет (iOS до 15.4). */
let attemptSeq = 0;

/**
 * Путь копии в кэше приложения — своя папка на каждую попытку: `downloads/<id>/<имя>`. У двух
 * попыток имя бывает одно (✕, пока QuickLook встаёт на экран, и тут же новое «открыть»), а
 * оболочка стирает копию по пути, когда её показ кончился, — и с общим путём запоздавшая уборка
 * первой попытки стёрла бы файл, который уже предлагает «Поделиться» второй (ревью 29.11).
 * Копии живут только в `downloads/` — её целиком, с подпапками, чистит запуск.
 */
function cachePath(file: File): string {
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${++attemptSeq}`;
  return `downloads/${id}/${file.name.replace(/[/\\]/g, "-")}`;
}

/** Копия файла по пути попытки; её `file://`-адрес отдаём плагинам оболочки. */
async function writeCache(file: File, path: string): Promise<string> {
  const written = await callNative<{ uri: string }>("Filesystem", "writeFile", {
    path,
    data: await toBase64(file),
    directory: "CACHE",
    recursive: true,
  });
  return written.uri;
}

/** Убрать копию этой попытки — чужую с тем же именем не тронет. Её уже нет — не беда. */
async function dropCache(path: string): Promise<void> {
  await callNative("Filesystem", "deleteFile", { path, directory: "CACHE" }).catch(() => {});
}

/**
 * Кэш → нативное меню «Поделиться»; копия удаляется, когда меню закрылось: документы людей
 * не копятся на устройстве. Меню закрыл человек — промис решён (его выбор, не ошибка); сбой
 * записи или меню — отклонён. `beforeMenu` — файл записан; false — меню уже не нужно
 * (просмотр закрыли, пока файл писался), копия сразу уходит.
 */
async function shareViaShell(file: File, beforeMenu?: () => boolean): Promise<void> {
  const path = cachePath(file);
  const uri = await writeCache(file, path);
  try {
    if (beforeMenu && !beforeMenu()) return;
    await callNative("Share", "share", { files: [uri], title: file.name });
  } catch (e) {
    if (!/cancel/i.test((e as { message?: string })?.message ?? "")) throw e;
  } finally {
    await dropCache(path);
  }
}

/**
 * Файл → кэш приложения → системное меню «Поделиться» («Сохранить в Файлы»,
 * WhatsApp, почта). Жест пользователя нативному меню не нужен — плашка «Файл
 * готов» здесь не появляется. Путь выгрузок: «открыть» сюда не ходит (deliverQuiet).
 */
async function shareNative(file: File): Promise<void> {
  try {
    // Файл готов — плашку «готовится» убираем ДО меню: «Поделиться» ждёт человека сколько
    // угодно, и плашка висела под ним всё это время (прогон на iPad, 11.11).
    await shareViaShell(file, () => {
      set({ kind: "idle" });
      return true;
    });
  } catch {
    set({ kind: "error", key: "dlErrBuild" });
  }
}

/** Отказ плагина `FilePreview` из-за отмены показа (сайтом или замком оболочки). */
function previewCancelled(e: unknown): boolean {
  return (e as { code?: unknown } | null)?.code === "cancelled";
}

/**
 * Файл → кэш → системный просмотр (QuickLook, плагин оболочки `FilePreview`, приложение
 * 1.0.2+). `shown` — показан; свою копию плагин удалит сам, когда просмотр закроют.
 * `refused` — плагин отказал (`invalid` / `missing` / `unsupported`; `busy` — окно уже открыто,
 * поверх что-то показано или страница входа; `unavailable` — показ не удался): дальше запасной
 * путь. `cancelled` — нажатие перестало быть в силе (`wanted`) или показ отменил замок
 * оболочки: это конец, запасного пути нет, поверх чужой страницы ничего не всплывает.
 * QuickLook встаёт на экран не сразу (бывает — секунды): нажатие, переставшее быть в силе за
 * это время (✕, «назад», другая страница, новое «открыть»), отменяет и сам показ — метод
 * `cancel` плагина. Его нет (сборка до него) — отказ молча, окно покажется, как раньше.
 */
async function previewNative(file: File, wanted: () => boolean): Promise<"shown" | "refused" | "cancelled"> {
  const path = cachePath(file);
  let uri: string;
  try {
    uri = await writeCache(file, path);
  } catch {
    await dropCache(path);
    return "refused";
  }
  if (!wanted()) {
    await dropCache(path);
    return "cancelled";
  }
  let watching = true;
  const unsubscribe = subscribeViewer(() => {
    if (!watching || wanted()) return;
    watching = false;
    void callNative("FilePreview", "cancel").catch(() => {});
  });
  try {
    await callNative("FilePreview", "open", { uri, title: file.name });
    return "shown";
  } catch (e) {
    // Отменённый показ плагин уберёт сам (окно закроется, едва появится, и удалит копию).
    if (previewCancelled(e)) return "cancelled";
    // Отказ — копию убираем сразу: просмотрщику сайта она не нужна, а «Поделиться» следом
    // запишет файл заново (своей попыткой) и уберёт сам. Иначе документ лежал бы в кэше до запуска.
    await dropCache(path);
    return "refused";
  } finally {
    watching = false;
    unsubscribe();
  }
}

/**
 * Что отдаём системному просмотру (QuickLook): документы и фото, которые он показывает. Судим
 * по расширению имени — по нему QuickLook и выбирает, чем показать. Прочее — прежним путём
 * (просмотрщик сайта или «Поделиться», как до него): вложение чата лежит как octet-stream под
 * именем, которое выбрал отправитель, а HTML и SVG из чата не должны показываться никогда
 * (решение владельца В3, 28.09, src/lib/chat/attachments.ts); USDZ и прочее — тоже не сюда.
 * Тип со скриптами при знакомом расширении — тоже нет.
 */
const SYSTEM_PREVIEW_EXT = new Set([
  "pdf",
  "jpg",
  "jpeg",
  "png",
  "gif",
  "webp",
  "heic",
  "heif",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "pages",
  "numbers",
  "key",
  "rtf",
  "txt",
  "csv",
]);
const SCRIPTED_TYPE = /^(?:text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml)\b/i;

export function systemPreviewAllowed(file: { name: string; type?: string }): boolean {
  const ext = /\.([A-Za-z0-9]{1,8})$/.exec(file.name)?.[1].toLowerCase();
  return ext !== undefined && SYSTEM_PREVIEW_EXT.has(ext) && !SCRIPTED_TYPE.test((file.type ?? "").trim());
}

/**
 * Папка `downloads/` кэша приложения — целиком, с папками попыток, в корзину. Зовётся один раз при
 * запуске (`NativeLinks`): остатки прерванных отправок, в т.ч. закрытых документов Marktzugang, на
 * телефоне не живут. Папки нет, вне приложения — молча.
 */
export async function sweepNativeDownloads(): Promise<void> {
  if (!isNativeApp()) return;
  await callNative("Filesystem", "rmdir", { path: "downloads", directory: "CACHE", recursive: true }).catch(() => {});
}

/**
 * Отдать готовый файл человеку. В приложении KEPwise — нативное меню «Поделиться».
 * На iOS с экрана «Домой» — меню «Поделиться» браузера;
 * если жест протух (файл собирался дольше пары секунд) — плашка «Файл готов»,
 * тап по ней даёт свежий жест. Путь выгрузок: «открыть» отдаёт файл через deliverQuiet.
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

/**
 * Тихая доставка для «открыть» (handOver): та же развилка, что у deliverFile, но плашку выгрузок
 * не трогает никогда — у выгрузки, идущей в это время, «Готовлю файл…» и защита от повторного
 * нажатия свои (спек § 6.2). "gesture" — меню «Поделиться» без свежего тапа не откроется (ярлык
 * iPhone: жест протух или меню отказало): файл остаётся в просмотре с кнопкой. Сбой записи или
 * меню в приложении — отказом промиса. `wanted` — нажатие ещё в силе, когда файл записан.
 */
async function deliverQuiet(file: File, gestureFresh: boolean | undefined, wanted: () => boolean): Promise<"done" | "gesture"> {
  if (isNativeApp()) {
    await shareViaShell(file, wanted);
    return "done";
  }
  if (isIos() && isStandalone() && navigator.canShare?.({ files: [file] })) {
    if (gestureFresh === false) return "gesture";
    try {
      await navigator.share({ files: [file] });
    } catch (e) {
      // Человек закрыл меню — его выбор; NotAllowedError (жест протух), InvalidStateError
      // (прошлое меню ещё открыто) и прочее — нужен тап по «Поделиться» в просмотре
      if ((e as { name?: string })?.name !== "AbortError") return "gesture";
    }
    return "done";
  }
  saveViaAnchor(file);
  return "done";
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
 * Предел ожидания одного запроса и (у «открыть») отмена просмотра — на обычном AbortController
 * и setTimeout: AbortSignal.timeout есть только с Safari 16, AbortSignal.any — с 17.4, а
 * приложение ставится с iOS 15 (ревью 29.11). Предел свой у каждого запроса: у досье маршрут и
 * Storage — два запроса, и второй не доедает время первого. Он держит и чтение ответа (сеть рвётся
 * и посреди файла), поэтому `release` зовут, когда ответ прочитан или запрос сорвался.
 */
function requestLimit(cancel?: AbortSignal): { signal: AbortSignal; release: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const onCancel = () => {
    clearTimeout(timer);
    controller.abort();
  };
  if (cancel?.aborted) onCancel();
  else cancel?.addEventListener("abort", onCancel, { once: true });
  return {
    signal: controller.signal,
    release: () => {
      clearTimeout(timer);
      cancel?.removeEventListener("abort", onCancel);
    },
  };
}

/**
 * Итог запроса файла: сам файл или ключ словаря с причиной отказа. `expired` — протухла
 * подписанная ссылка Storage; его слушает только просмотр, плашка выгрузок — по-старому.
 */
type Fetched = { ok: true; file: File } | { ok: false; key: string; expired: boolean };

function fileFrom(blob: Blob, name: string, mode: "open" | "download"): File {
  return new File([blob], withExtension(name, blob.type, mode), { type: blob.type || "application/octet-stream" });
}

/** Адрес нашего сайта — только http(s): у `blob:` и подобных origin — страницы, что их создала. */
function isSameOrigin(href: string): boolean {
  try {
    const u = new URL(href, location.href);
    return (u.protocol === "https:" || u.protocol === "http:") && u.origin === location.origin;
  } catch {
    return false;
  }
}

/**
 * Файл по адресу нашего маршрута (или по ссылке хранилища, которую перехватил NativeLinks).
 * Ответ — сам файл вложением или JSON `{ url, fileName }` (подписанная ссылка Storage: досье,
 * анкета, Nachweis).
 *
 * `name` — имя, если сервер его не скажет (вложение чата, архив импорта).
 * UTF-8 имя у Storage кросс-доменно не прочесть, а параметр `download`
 * storage-js кодирует дважды — поэтому имя приходит в JSON (спек § 1, П1).
 */
async function fetchToFile(
  url: string,
  opts: { name?: string; signal?: AbortSignal; mode?: "open" | "download" },
): Promise<Fetched> {
  let limit = requestLimit(opts.signal);
  try {
    let res = await fetch(url, { cache: "no-store", signal: limit.signal });
    if (!res.ok) return { ok: false, key: await errorKey(res, url), expired: linkExpired(res, url) };
    let name = opts.name ?? null;
    if (res.headers.get("content-type")?.includes("application/json")) {
      const json = (await res.json().catch(() => null)) as { url?: string; fileName?: string; error?: string } | null;
      if (!json?.url) return { ok: false, key: json?.error ?? "dlErrBuild", expired: false };
      // Ответ маршрута не должен уводить нас на чужой адрес (подмена содержимого)
      if (!isOurStorageUrl(json.url) && !isSameOrigin(json.url)) return { ok: false, key: "dlErrBuild", expired: false };
      name = json.fileName ?? name;
      limit.release();
      limit = requestLimit(opts.signal);
      res = await fetch(json.url, { cache: "no-store", signal: limit.signal });
      if (!res.ok) return { ok: false, key: "dlErrBuild", expired: linkExpired(res, json.url) };
    } else {
      name = fileNameFromDisposition(res.headers.get("content-disposition")) ?? name;
    }
    const blob = await res.blob();
    return { ok: true, file: fileFrom(blob, name || nameFromUrl(res.url || url, opts.mode ?? "download"), opts.mode ?? "download") };
  } finally {
    limit.release();
  }
}

/** Файл по подписанной ссылке Storage. Без отмены (выгрузка) — как было, без сигнала и предела. */
async function fetchSigned(
  url: string,
  name: string | undefined,
  cancel?: AbortSignal,
  mode: "open" | "download" = "download",
): Promise<Fetched> {
  const limit = cancel ? requestLimit(cancel) : null;
  try {
    const res = await fetch(url, limit ? { cache: "no-store", signal: limit.signal } : { cache: "no-store" });
    if (!res.ok) return { ok: false, key: "dlErrBuild", expired: linkExpired(res, url) };
    return { ok: true, file: fileFrom(await res.blob(), name || nameFromUrl(url, mode), mode) };
  } finally {
    limit?.release();
  }
}

/**
 * Скачать файл по адресу нашего маршрута. Ответ — сам файл вложением или JSON
 * `{ url, fileName }` (подписанная ссылка Storage: досье, анкета, Nachweis) — см. fetchToFile.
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
    const got = await fetchToFile(url, { name: opts.name });
    if (!got.ok) {
      set({ kind: "error", key: got.key });
      return false;
    }
    await deliverFile(got.file, { gestureFresh: Date.now() - started < FRESH_MS });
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
    const got = await fetchSigned(url, name);
    if (!got.ok) {
      set({ kind: "error", key: got.key });
      return false;
    }
    await deliverFile(got.file, { gestureFresh: Date.now() - startedAt < FRESH_MS });
    return true;
  } catch {
    set({ kind: "error", key: "rptErrNetwork" });
    return false;
  }
}

/** Нажатие ещё в силе: его просмотр не закрыли, и новое «открыть» его не сменило. */
function isCurrent(seq: number): boolean {
  const s = getViewerState();
  return s.kind !== "closed" && s.seq === seq;
}

/**
 * Готовый файл «открыть» — тому, кто его покажет (спек 2026-11-28 § 6.2), по порядку:
 * 1. приложение с плагином `FilePreview`, это не ссылка на страницу N > 1 (на странице
 *    системный просмотр открыть не умеет) и тип ему по силам (`systemPreviewAllowed`) —
 *    системный просмотр; просмотр сайта закрывается, когда тот показал файл или показ
 *    отменили (сайт или замок оболочки — дальше ничего); отказ плагина — дальше по шагам;
 * 2. тип по силам просмотрщику сайта (PDF, JPEG, PNG, WebP, GIF) — показывает он;
 * 3. иначе «Поделиться» или сохранение, тихо (handOver).
 * Нажатие уже не в силе (✕, «назад», новое «открыть») — ничего не делаем. `gestureFresh` —
 * годен ли ещё жест нажатия (см. deliverFile).
 */
export async function presentFile(
  file: File,
  opts: { page?: number | null; seq: number; gestureFresh?: boolean },
): Promise<void> {
  const { seq } = opts;
  const page = opts.page ?? null;
  if (!isCurrent(seq)) return;
  const viewer = viewerKindOfType(file.type);
  const onPage = page !== null && page > 1;
  if (isNativeApp() && hasNativePlugin("FilePreview") && !onPage && systemPreviewAllowed(file)) {
    // Показан или отменён — конец (своя «загрузка», если она ещё наша, закрывается);
    // запасной путь — только после отказа плагина.
    if ((await previewNative(file, () => isCurrent(seq))) !== "refused") {
      closeViewer(seq);
      return;
    }
    if (!isCurrent(seq)) return;
  }
  if (viewer) {
    showFile(seq, file, viewer, page);
    return;
  }
  return handOver(seq, file, opts.gestureFresh);
}

/**
 * Запасной путь «открыть»: пока идёт «Поделиться» или сохранение, просмотр стоит в «загрузке»
 * (✕ ещё отменяет), плашку выгрузок не трогаем (deliverQuiet). Меню закрылось — закрываем и
 * просмотр; без свежего тапа меню не откроется — файл остаётся в просмотре с «Поделиться»
 * (тап по ней и есть свежий жест); не вышло — причина словами в нём же.
 */
async function handOver(seq: number, file: File, gestureFresh: boolean | undefined): Promise<void> {
  try {
    if ((await deliverQuiet(file, gestureFresh, () => isCurrent(seq))) === "gesture") showFile(seq, file, null, null);
    else closeViewer(seq);
  } catch {
    showError(seq, "dlErrBuild");
  }
}

/**
 * Тип по расширению имени, когда хранилище его не знает: вложения чата лежат как
 * `application/octet-stream`, и PDF из чата иначе не открылся бы в просмотре. `hint` — расширение
 * пути ссылки, когда в имени его нет (подписи штрафов и страховок). Только для
 * «открыть» — выгрузки отдают файл как есть.
 */
function typedByName(file: File, hint?: string): File {
  const type = file.type.split(";")[0].trim().toLowerCase();
  if (type && type !== "application/octet-stream") return file;
  const pick = (v: string | undefined) => /^(pdf|jpe?g|png|webp|gif)$/i.exec(v ?? "")?.[1].toLowerCase();
  // Расширение имени — прежде всего; нет его (подпись «Bußgeldbescheid») — подсказка перехватчика,
  // он судил по расширению пути в хранилище
  const ext = pick(/\.([A-Za-z0-9]{1,5})$/.exec(file.name)?.[1]) ?? pick(hint);
  if (!ext) return file;
  const mime = ext === "pdf" ? "application/pdf" : `image/${ext === "jpg" ? "jpeg" : ext}`;
  return new File([file], withExtension(file.name, mime), { type: mime });
}

/** Общая часть «открыть»: запрос с сигналом просмотра → отказ словами в нём же → presentFile. */
async function openInViewer(
  view: { seq: number; signal: AbortSignal },
  opts: { page?: number | null; startedAt: number; typeHint?: string },
  load: () => Promise<Fetched>,
): Promise<boolean> {
  try {
    const got = await load();
    // Отменили (✕, «назад», другая страница, новое нажатие) — молча: просмотр уже закрыт или
    // показывает другой файл. Смотрим после await, а не из обработчика abort: в момент отмены
    // прежнее нажатие ещё числится текущим.
    if (view.signal.aborted) return false;
    if (!got.ok) {
      showError(view.seq, got.expired ? "viewerLinkExpired" : got.key, got.expired);
      return false;
    }
    await presentFile(typedByName(got.file, opts.typeHint), {
      page: opts.page,
      seq: view.seq,
      gestureFresh: Date.now() - opts.startedAt < FRESH_MS,
    });
    return true;
  } catch {
    if (!view.signal.aborted) showError(view.seq, "rptErrNetwork");
    return false;
  }
}

/**
 * «Открыть» файл по адресу нашего маршрута или по ссылке хранилища (NativeLinks, ScanLink).
 * На ПК — ровно downloadFile; хоста просмотра на странице нет (вне оболочки) — тоже.
 * `page` — из `#page=N` ссылки на страницу пакета.
 */
export async function openFile(
  url: string,
  opts: { name?: string; page?: number | null; typeHint?: string } = {},
): Promise<boolean> {
  const startedAt = Date.now();
  if (!wantsInPageViewer()) return downloadFile(url, { name: opts.name });
  const view = beginViewer(opts.name || nameFromUrl(url));
  if (!view) return downloadFile(url, { name: opts.name });
  return openInViewer(view, { page: opts.page, startedAt, typeHint: opts.typeHint }, () =>
    fetchToFile(url, { name: opts.name, signal: view.signal, mode: "open" }),
  );
}

/** Файл по подписанной ссылке — в уже открытый просмотр нажатия (его seq и сигнал отмены). */
function showSigned(
  view: { seq: number; signal: AbortSignal },
  url: string,
  name: string | undefined,
  opts: { page?: number | null; startedAt: number },
): Promise<boolean> {
  return openInViewer(view, opts, () => fetchSigned(url, name, view.signal, "open"));
}

/**
 * «Открыть» по подписанной ссылке, которую экран получил сам (чат, мастерская, закрытый
 * документ Marktzugang). На ПК и без хоста просмотра — ровно downloadSigned.
 */
export async function openSigned(
  url: string,
  name: string | undefined,
  startedAt = Date.now(),
  opts: { page?: number | null } = {},
): Promise<boolean> {
  if (!wantsInPageViewer()) return downloadSigned(url, name, startedAt);
  const view = beginViewer(name || nameFromUrl(url));
  if (!view) return downloadSigned(url, name, startedAt);
  return showSigned(view, url, name, { page: opts.page, startedAt });
}

/**
 * Ссылка, которую экран берёт уже после нажатия: адрес или адрес с именем файла, если его знает
 * сервер. null (или адрес null) — ссылки нет.
 */
export type SignedLink = string | { url: string | null; name?: string | null } | null;

function linkOf(got: SignedLink): { url: string; name?: string } | null {
  if (!got) return null;
  if (typeof got === "string") return { url: got };
  return got.url ? { url: got.url, name: got.name || undefined } : null;
}

/**
 * Отказ того, кто выдаёт ссылку, — ключом для просмотра: код ActionError (tError переведёт и его,
 * и псевдонимы вроде Unauthorized); сырой текст («Load failed») или ничего — «Файл не собрался»,
 * а не общее «Ошибка».
 */
function refusalKey(e: unknown): string {
  const code = errorCode(e);
  return code && /^[A-Za-z]\w*(?::[\s\S]+)?$/.test(code) ? code : "dlErrBuild";
}

/**
 * «Открыть», когда ссылку ещё надо получить после нажатия: у сервера (закрытый документ
 * Marktzugang — выдача ссылки пишет журнал; счёт и файлы мастерской) или у хранилища (чат).
 * На телефоне и в приложении просмотр открывается сразу, с подписью `title`, а ссылка берётся
 * уже в нём: ✕, «назад», другая страница и новое «открыть» во время ожидания отменяют показ —
 * поздний ответ не всплывает ни поверх чужой страницы, ни вместо нового нажатия («побеждает
 * последнее», спек § 6.2). Отказ — словами в просмотре. `getUrl` зовётся ровно один раз: у
 * Marktzugang одно нажатие — одна строка журнала (решение владельца №109).
 * ПК или хоста просмотра нет (вне оболочки) — прежний путь: ссылка, затем downloadSigned; отказ
 * `getUrl` — отказом промиса, его, как раньше, покажет сам экран.
 */
export async function openSignedAfter(
  title: string,
  startedAt: number,
  getUrl: () => Promise<SignedLink>,
  opts: { page?: number | null } = {},
): Promise<boolean> {
  const view = wantsInPageViewer() ? beginViewer(title || "KEPwise") : null;
  if (!view) {
    const link = linkOf(await getUrl());
    return link ? downloadSigned(link.url, link.name, startedAt) : false;
  }
  let link: { url: string; name?: string } | null;
  try {
    link = linkOf(await getUrl());
  } catch (e) {
    if (!view.signal.aborted) showError(view.seq, refusalKey(e));
    return false;
  }
  // Ушли или нажали другое, пока ждали ссылку, — ответ никому не нужен: ни запроса, ни показа.
  // Смотрим после await: в момент отмены прежнее нажатие ещё числится текущим.
  if (view.signal.aborted || !isCurrent(view.seq)) return false;
  if (!link) {
    showError(view.seq, "dlErrBuild");
    return false;
  }
  // Подпись «загрузки» — имя файла, как у openSigned, когда ссылка известна сразу
  renameViewer(view.seq, link.name || nameFromUrl(link.url));
  return showSigned(view, link.url, link.name, { page: opts.page, startedAt });
}

// «Поделиться» и «Скачать» внутри просмотрщика сайта (спек 2026-11-28 § 6.4). Отказ — промисом:
// ошибку просмотр показывает сам, плашку выгрузок эти кнопки не трогают.

/**
 * «Поделиться»: в приложении — нативное меню, в браузере — `navigator.share`. `wanted` — в
 * приложении файл сначала пишется в кэш («готовлю»): просмотр за это время закрыли (✕, «назад») —
 * меню не открывается, копия уходит. В браузере меню открывается сразу, в том же нажатии.
 */
export async function shareFile(file: File, wanted?: () => boolean): Promise<void> {
  try {
    if (isNativeApp()) await shareViaShell(file, wanted);
    else await navigator.share({ files: [file] });
  } catch (e) {
    // Человек закрыл меню — это его выбор, не ошибка.
    if ((e as { name?: string })?.name === "AbortError") return;
    throw e instanceof Error ? e : new Error(String(e));
  }
}

/** Есть ли «Поделиться»: в приложении — всегда (плагин Share), в браузере — если умеет файлы. */
export function canShareFile(file: File): boolean {
  if (isNativeApp()) return true;
  return navigator.canShare?.({ files: [file] }) === true;
}

/** «Скачать» — обычное сохранение через `a[download]`. */
export function saveFile(file: File): void {
  saveViaAnchor(file);
}

/**
 * Есть ли «Скачать»: в приложении `a[download]` не работает (WKWebView молча игнорирует), а на
 * ярлыке iPhone «Домой» запирает человека в просмотрщике без «назад» (02.10).
 */
export function canSaveFile(): boolean {
  return !isNativeApp() && !(isIos() && isStandalone());
}

/** Файл, собранный прямо в браузере (KEPgeo CSV, выгрузка данных сотрудника). */
export function downloadBlob(blob: Blob, name: string): Promise<void> {
  return deliverFile(new File([blob], name, { type: blob.type || "application/octet-stream" }));
}
