// Первая порция плиток MapKit пришла — холст карты можно показывать.
//
// Зачем. Пока плиток нет, Apple рисует на их месте серую сетку. Выключателя у сетки нет,
// события «плитки загружены» у MapKit JS тоже нет (справочник Apple и сборка 5.81, 17.11.2026).
// Поэтому новую карту показываем не сразу: её холсты скрыты (`data-kw-tiles`, правила в
// globals.css), под ними цвет суши самой карты, а этот сторож решает, когда плитки дошли.
// Логотип Apple и «Rechtliches» — узлы DOM, они видны всегда.
//
// У MapKit 5.x два холста (проверено 17.11.2026 на 5.81): `syrup-canvas` — подложка,
// `rt-root` — круги зон и трек. Сетку рисует именно `rt-root`: и при открытии, пока грузится
// движок подложки, и при смене типа карты. Спрятать сетку, оставив круги зон, нельзя — прячем
// оба холста: на время ожидания круги и трек пропадают вместе с картой и возвращаются с ней
// (метки машин и подписи зон — узлы DOM, они на месте).
//
// Сигнал — Resource Timing: каждая плитка — отдельный запрос с адреса MapKit, запись о нём
// появляется по окончании загрузки, и из кэша браузера тоже (проверено в Chrome и в WebKit
// 17.11.2026). Незавершённых запросов браузер не показывает, а плитки из ПАМЯТИ самой карты
// запросов не делают вовсе.
//
// Ждём только плитки ОСНОВЫ — по ним сетка и исчезает (замер 18.11, экран 1440×900):
//  • `cdn…/ti/tile` — суша обычной карты: 20 штук за 0,5–0,7 с после создания карты;
//  • `sat-cdn…/tile` — снимок спутника: приходит ПОСЛЕ дорог и подписей, через ~1,5 с.
// Слои поверх основы (`vtile` — дороги и здания, `ttile` — подписи, значки, щитки) идут ещё
// до четырёх секунд. Ждать их нельзя: карта давно нарисована, а человек смотрел бы на ровное
// поле (первая версия сторожа так и делала — 4,9 с при открытии на компьютере).
//
// Три режима — по тому, откуда возьмутся плитки основы:
//  • `new` — карта создана, всё идёт по сети. Плитки основы пришли и затихли — показываем;
//    с адресов MapKit ничего не приходит 1,5 с подряд — показываем (сети нет или всё взято из
//    памяти); потолок 8 с.
//  • `swap` — та же карта первый раз показывает эту подложку или тему: основа запрашивается,
//    но у спутника не сразу. Ждём её, пока MapKit что-то получает; секунда тишины — показываем;
//    потолок 4 с.
//  • `back` — возврат к подложке, которую эта карта уже показывала: основа обычно в памяти
//    карты и запросов не будет. Плитка основы не пришла за 350 мс — показываем. Без этого
//    правила повторное «карта ↔ спутник» держало холст скрытым до потолка (замер 17.11: 8 с).
//
// Сторож не знает, что плитки ДОРИСОВАНЫ, — только что они пришли. Разбор и отрисовка идут
// следом, поэтому тишина меряется с запасом и растёт на медленной сети.

/** Тишина после последней плитки основы: плитки идут пачкой, с паузами между запросами. */
export const TILES_QUIET_MIN_MS = 250;
/** …и не больше: дальше человек ждёт уже нас, а не сеть. */
export const TILES_QUIET_MAX_MS = 800;
/** Новая карта: с адресов MapKit ничего не приходит столько подряд — показываем. */
export const TILES_IDLE_MS = 1_500;
/** Первая смена подложки: то же, но короче — движок уже загружен. */
export const TILES_SWAP_IDLE_MS = 1_000;
/** Возврат к показанной подложке: плитка основы не пришла за это время — она в памяти карты. */
export const TILES_BACK_FIRST_MS = 350;
/** Потолок ожидания новой карты. */
export const TILES_CAP_MS = 8_000;
/** Потолок ожидания при смене подложки. */
export const TILES_SWAP_CAP_MS = 4_000;
/** Браузер без Resource Timing: показываем через фиксированную паузу. */
export const TILES_BLIND_MS = 700;

/** Откуда возьмутся плитки основы: см. три режима в шапке файла. */
export type TilesWait = "new" | "swap" | "back";

const MAPKIT_URL = /^https:\/\/[a-z0-9.-]*apple-mapkit\.com\//;
// Основа: суша обычной карты (`/ti/tile`) и снимок спутника (`sat-cdn…/tile`). Путь — ровно
// `tile`: `/md/v1/vtile` и `/md/v1/ttile` сюда не попадают намеренно.
const TILE_URL = /^https:\/\/[a-z0-9.-]*apple-mapkit\.com\/(?:ti\/)?tile(?:[?#]|$)/;

/** Любой запрос к серверам MapKit: признак, что карта грузится и записи браузер даёт. */
export function isMapkitResource(url: string): boolean {
  return MAPKIT_URL.test(url);
}

/** Запрос плитки подложки. */
export function isMapTile(url: string): boolean {
  return TILE_URL.test(url);
}

/**
 * Сколько ждать тишины. На быстрой сети плитка идёт десятки миллисекунд и хватает минимума;
 * на медленной следующая плитка приходит позже — ждём дольше, по самой долгой из пришедших.
 */
export function tilesQuietMs(longestTileMs: number): number {
  return Math.round(Math.min(TILES_QUIET_MAX_MS, Math.max(TILES_QUIET_MIN_MS, longestTileMs * 0.6)));
}

/**
 * Зовёт `done` один раз, когда плитки основы пришли (или ждать больше нечего).
 * Возвращает отмену: после неё `done` не вызывается.
 */
export function whenTilesSettle(done: () => void, mode: TilesWait = "new"): () => void {
  let over = false;
  let observer: PerformanceObserver | null = null;
  let quiet: ReturnType<typeof setTimeout> | null = null;
  let idle: ReturnType<typeof setTimeout> | null = null;
  let first: ReturnType<typeof setTimeout> | null = null;
  let cap: ReturnType<typeof setTimeout> | null = null;

  const stop = () => {
    over = true;
    for (const t of [quiet, idle, first, cap]) if (t) clearTimeout(t);
    observer?.disconnect();
  };
  const finish = () => {
    if (over) return;
    stop();
    done();
  };

  // Тишина MapKit — правило режимов `new` и `swap`; у `back` своё, по первой плитке.
  const idleMs = mode === "new" ? TILES_IDLE_MS : mode === "swap" ? TILES_SWAP_IDLE_MS : 0;
  let longest = 0;
  let tiles = 0;
  try {
    observer = new PerformanceObserver((list) => {
      if (over) return;
      let tile = false;
      for (const e of list.getEntries()) {
        if (!isMapkitResource(e.name)) continue;
        // MapKit что-то получил — отсчёт «ничего не приходит» начинается заново.
        if (idle) {
          clearTimeout(idle);
          idle = setTimeout(finish, idleMs);
        }
        if (isMapTile(e.name)) {
          tile = true;
          tiles++;
          longest = Math.max(longest, e.duration);
        }
      }
      if (!tile) return;
      // Основа пошла: дальше решает тишина после последней её плитки.
      if (first) clearTimeout(first);
      first = null;
      if (idle) clearTimeout(idle);
      idle = null;
      if (quiet) clearTimeout(quiet);
      quiet = setTimeout(finish, tilesQuietMs(longest));
    });
    observer.observe({ type: "resource" });
    if (mode === "back") {
      first = setTimeout(() => {
        if (tiles === 0) finish();
      }, TILES_BACK_FIRST_MS);
    } else {
      idle = setTimeout(finish, idleMs);
    }
    cap = setTimeout(finish, mode === "new" ? TILES_CAP_MS : TILES_SWAP_CAP_MS);
  } catch {
    // Наблюдателя нет (старый браузер, тестовая среда) — короткая фиксированная пауза.
    observer = null;
    cap = setTimeout(finish, mode === "back" ? TILES_BACK_FIRST_MS : TILES_BLIND_MS);
  }
  return stop;
}

/**
 * Скрыть холсты карты в `box` до первой порции плиток. Отметка — на НАШЕМ узле, а не на
 * узле MapKit: карта, уехавшая из него (гараж между вкладками), остаётся видимой, и зависшей
 * «шторки» не бывает. Возвращает отмену — она же снимает отметку.
 *
 * `onShown` зовётся, когда ожидание кончилось само и холсты открыты; при отмене — нет. По нему
 * вызывающий запоминает, что карта эту подложку уже показала: оборванное ожидание (человек нажал
 * «спутник» и тут же обратно) этого не значит — плитки могли не дойти.
 */
export function coverUntilTiles(box: HTMLElement, mode: TilesWait = "new", onShown?: () => void): () => void {
  box.setAttribute("data-kw-tiles", "wait");
  const cancel = whenTilesSettle(() => {
    box.setAttribute("data-kw-tiles", "ok");
    onShown?.();
  }, mode);
  return () => {
    cancel();
    box.removeAttribute("data-kw-tiles");
  };
}
