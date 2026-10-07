// src/lib/layout/split-origin.ts — откуда человек пришёл в раздел «список + карточка».
//
// На ПК «Назад» в «Автопарке» и «Сотрудниках» ведёт на уровень выше, а не по истории
// (владелец 04.10: иначе после десятка карточек стрелка листала их обратно). Но в карточку
// машины приходят и из других разделов — из аудита топлива, из групп расхода, — и тогда
// «на уровень выше» уводило в список автопарка вместо того места, откуда пришли (владелец
// 07.10). Правило: на ПЕРВОЙ странице раздела, куда вошли снаружи, «Назад» возвращает туда,
// откуда вошли (с фильтрами в адресе — место списка вернёт ScrollKeeper); дальше внутри
// раздела — как раньше, на уровень выше.
import { parentPath, splitSectionOf, type SplitSection } from "./desktop";

export type SplitOrigin = {
  section: SplitSection;
  /** Страница раздела, на которую вошли снаружи (без параметров). */
  entry: string;
  /** Откуда вошли — путь с параметрами. */
  url: string;
};

function pathOf(href: string): string {
  const q = href.indexOf("?");
  return q === -1 ? href : href.slice(0, q);
}

/**
 * Раздел адреса для памяти входа. Шире `splitSectionOf`: «Ведомость» (/fleet/usage) — широкая
 * страница без колонки, но это всё ещё автопарк; переход карточка → Ведомость → карточка —
 * не вход снаружи (ревью стыков 07.10: иначе «Назад» ходил по кругу между ними).
 */
function sectionOf(path: string): SplitSection | null {
  if (path === "/fleet" || path.startsWith("/fleet/")) return "fleet";
  if (path === "/employees" || path.startsWith("/employees/")) return "employees";
  return null;
}

/**
 * Переход `fromHref` → `toPath`. Вне раздела с колонкой памяти нет. Вход снаружи — новая
 * память; переход внутри раздела — прежняя (если она про этот раздел). Неизвестно, откуда
 * пришли (`fromHref` пуст), — прежняя память этого раздела, если она есть.
 *
 * Возврат туда, откуда вошли (с карточки входа на `url` памяти), память гасит, а не
 * заводит новую в обратную сторону: сотрудник → замена машины → «Назад» → сотрудник иначе
 * запоминал «пришли из замены», и «Назад» на сотруднике снова открывал замену.
 */
export function nextSplitOrigin(prev: SplitOrigin | null, fromHref: string | null, toPath: string): SplitOrigin | null {
  const to = sectionOf(toPath);
  if (!to || splitSectionOf(toPath) === null) return to && prev?.section === to ? prev : null;
  const keep = prev && prev.section === to ? prev : null;
  if (!fromHref) return keep;
  const fromPath = pathOf(fromHref);
  if (prev && fromPath === prev.entry && toPath === pathOf(prev.url)) return null;
  if (sectionOf(fromPath) === to) return keep;
  return { section: to, entry: toPath, url: fromHref };
}

/** Куда ведёт «Назад» на ПК в разделе с колонкой. */
export function splitBackHref(origin: SplitOrigin | null, pathname: string): string {
  return origin && origin.entry === pathname && splitSectionOf(pathname) === origin.section ? origin.url : parentPath(pathname);
}

/** Сохранённое значение → память; мусор — `null`. Адрес только внутренний (`/…`, не `//…`). */
export function parseSplitOrigin(raw: string | null): SplitOrigin | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Partial<SplitOrigin>;
    if ((o.section !== "fleet" && o.section !== "employees") || typeof o.entry !== "string" || typeof o.url !== "string") return null;
    if (!o.url.startsWith("/") || o.url.startsWith("//") || o.url.startsWith("/\\")) return null;
    return { section: o.section, entry: o.entry, url: o.url };
  } catch {
    return null;
  }
}
