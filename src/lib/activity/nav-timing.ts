// Замер скорости перехода — ЧИСТАЯ часть решения «считать этот клик или нет».
//
// Замер устроен просто: засекли момент клика по внутренней ссылке, дождались
// смены пути, разница — время перехода. Ошибка была в том, что засечка ставилась
// на любой клик по ссылке со слэшем. Клик, после которого путь не меняется
// (ссылка на текущую страницу, Cmd+клик в новую вкладку, `target="_blank"`,
// скачивание файла), оставлял засечку висеть, и её закрывал СЛЕДУЮЩИЙ переход —
// хоть через час. Отсюда 15 538 мс на экране «Нагрузка» при живом приложении.
//
// Вторая половина той же ошибки — время в фоне: на телефоне человек уходит в
// другое приложение, браузер тормозит таймеры, возврат через полминуты
// записывался как «страница грузилась 30 секунд». Это решается видимостью
// вкладки (см. `activity-tracker.tsx`), здесь — только про клик.

export interface ClickTarget {
  /** Значение href как есть; нас интересуют только внутренние пути. */
  href: string;
  /** Атрибут target ссылки. */
  target?: string | null;
  /** У ссылки есть атрибут download. */
  download?: boolean;
}

export interface ClickModifiers {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Путь без строки запроса и якоря: сравнивать надо именно его. */
export function pathOfHref(href: string): string {
  return href.split(/[?#]/)[0];
}

/**
 * Уведёт ли этот клик на другой путь в этой же вкладке — то есть стоит ли
 * засекать время перехода.
 */
export function startsNavigation(
  link: ClickTarget | null,
  mods: ClickModifiers,
  currentPath: string,
): boolean {
  if (!link) return false;
  if (!link.href.startsWith("/")) return false;
  if (link.download) return false;
  if (link.target && link.target !== "_self") return false;
  // Средняя кнопка и модификаторы открывают ссылку рядом, а не здесь.
  if (mods.button !== 0 || mods.metaKey || mods.ctrlKey || mods.shiftKey || mods.altKey) {
    return false;
  }
  return pathOfHref(link.href) !== pathOfHref(currentPath);
}

/** Сколько живёт засечка: дольше — это уже не про скорость приложения. */
export const PENDING_NAV_MS = 15_000;

/** Замер годится, только если вкладка видима и уложился в окно. */
export function navSampleIsUsable(navMs: number, visible: boolean): boolean {
  return visible && navMs >= 0 && navMs < PENDING_NAV_MS;
}
