// Книга истории вкладки — для браузеров без Navigation API.
//
// Выход из формы (`useLeave`) решает, куда вести «назад», по записям истории под
// текущей: есть ли там наша страница или /login, лежит ли на один-два шага ниже
// карточка, которую надо вернуть с отметкой (?held=1) или перешагнуть (удалили).
// Navigation API (`navigation.entries()`) отдаёт это точно, но его нет в WebKit до
// iOS 26.2 — а это Safari и нативная оболочка на iPhone клиентов (18.10: «на старой
// iOS часть правок „назад“ работает по-старому»). Без него `history` знает только
// длину: ни адресов под текущей записью, ни того, что мы в ней стоим.
//
// Поэтому книгу ведём сами: каждой записи истории — ключ в `history.state.__kw`
// (ставится в обёртках pushState/replaceState), книга «ключ → адрес» лежит в
// sessionStorage этой вкладки и переживает перезагрузку. Чистые функции здесь,
// обёртки браузера — `src/components/layout/history-ledger.tsx`.
//
// Что книга знает честно, а чего нет:
//   • записи, сделанные приложением в этой вкладке, — все, с адресами;
//   • записи до книги (чужой сайт, вкладка открыта до выпуска) — не знает: под
//     первой известной записью для неё пусто, как `url: null` у Navigation API для
//     чужого сайта; «назад» тогда идёт заменой адреса на запасной экран;
//   • `history.length` — верхняя граница записей под текущей: книга, скопированная
//     в новую вкладку вместе с sessionStorage (window.open), не выдаёт себя за её
//     историю (`ledgerView`).

export interface LedgerEntry {
  /** Ключ записи — `history.state.__kw`. */
  key: string;
  /** Полный адрес записи (`location.href`). */
  url: string;
}

export interface Ledger {
  entries: readonly LedgerEntry[];
  /** Текущая запись; -1 — книга пуста. */
  index: number;
}

export const EMPTY_LEDGER: Ledger = { entries: [], index: -1 };

/** Сколько записей держим: «назад» смотрит на одну-две, запас — на перезагрузки. */
export const LEDGER_MAX = 60;

function trim(entries: LedgerEntry[], index: number): Ledger {
  const drop = Math.max(0, entries.length - LEDGER_MAX);
  return { entries: entries.slice(drop), index: index - drop };
}

/** Новая запись поверх текущей (`pushState`): записи впереди пропадают, как у браузера. */
export function ledgerPush(l: Ledger, key: string, url: string): Ledger {
  const entries = [...l.entries.slice(0, l.index + 1), { key, url }];
  return trim(entries, entries.length - 1);
}

/** Текущая запись меняет адрес (`replaceState`); пустая книга — первая запись. */
export function ledgerReplace(l: Ledger, key: string, url: string): Ledger {
  if (l.index < 0) return ledgerPush(l, key, url);
  const entries = l.entries.slice();
  entries[l.index] = { key, url };
  return { entries, index: l.index };
}

function stripHash(url: string): string {
  const i = url.indexOf("#");
  return i < 0 ? url : url.slice(0, i);
}

/**
 * Переход по истории (`popstate`) на запись с ключом `key` (null — записи без нашего
 * ключа). Известный ключ — встаём на неё. Неизвестная запись с тем же адресом, что у
 * текущей, без учёта `#` — переход по якорю, это новая запись поверх текущей. Иначе
 * запись старше книги (вкладка открыта до выпуска) — считаем её ниже всего, что
 * знаем: под ней для нас пусто, и «назад» оттуда пойдёт заменой адреса, а не шагом в
 * неизвестность.
 */
export function ledgerTraverse(
  l: Ledger,
  key: string | null,
  url: string,
  fresh: string,
): { ledger: Ledger; key: string } {
  if (key !== null) {
    const i = l.entries.findIndex((e) => e.key === key);
    if (i >= 0) return { ledger: { entries: l.entries, index: i }, key };
  }
  const k = key ?? fresh;
  const cur = l.entries[l.index];
  if (cur && stripHash(cur.url) === stripHash(url)) return { ledger: ledgerPush(l, k, url), key: k };
  return { ledger: trim([{ key: k, url }, ...l.entries], 0), key: k };
}

/**
 * Загрузка документа: первая отрисовка или полная перезагрузка. Ключ в `history.state`
 * пережил перезагрузку и известен — встаём на запись. Ключа нет или книга его не
 * знает — документ лёг поверх последней известной записи (выход на /login, ссылка с
 * перезагрузкой, новая вкладка — тогда книга пуста или её поправит `history.length`).
 */
export function ledgerStart(
  l: Ledger,
  key: string | null,
  url: string,
  fresh: string,
): { ledger: Ledger; key: string } {
  if (key !== null) {
    const i = l.entries.findIndex((e) => e.key === key);
    if (i >= 0) return { ledger: { entries: l.entries, index: i }, key };
  }
  const k = key ?? fresh;
  return { ledger: ledgerPush(l, k, url), key: k };
}

/**
 * Что отдаём логике «назад»: адреса от первой известной записи до текущей и индекс
 * текущей — в форме `navigation.entries()`. Записей под текущей не больше, чем
 * допускает `history.length` (книга из скопированного sessionStorage в новой вкладке).
 * `null` — книги нет.
 */
export function ledgerView(l: Ledger, historyLength: number): { entries: string[]; index: number } | null {
  if (l.index < 0 || l.index >= l.entries.length) return null;
  const below = Math.max(0, Math.min(l.index, historyLength - 1));
  const from = l.index - below;
  return { entries: l.entries.slice(from, l.index + 1).map((e) => e.url), index: below };
}

/** Книга из sessionStorage; мусор или не та форма — пустая. */
export function parseLedger(raw: string | null | undefined): Ledger {
  if (!raw) return EMPTY_LEDGER;
  try {
    const v = JSON.parse(raw) as { entries?: unknown; index?: unknown };
    if (!Array.isArray(v.entries) || typeof v.index !== "number") return EMPTY_LEDGER;
    const entries: LedgerEntry[] = [];
    for (const e of v.entries as unknown[]) {
      const o = e as { key?: unknown; url?: unknown };
      if (typeof o?.key !== "string" || typeof o?.url !== "string") return EMPTY_LEDGER;
      entries.push({ key: o.key, url: o.url });
    }
    if (v.index < -1 || v.index >= entries.length) return EMPTY_LEDGER;
    return { entries, index: v.index };
  } catch {
    return EMPTY_LEDGER;
  }
}

export function serializeLedger(l: Ledger): string {
  return JSON.stringify({ entries: l.entries, index: l.index });
}
