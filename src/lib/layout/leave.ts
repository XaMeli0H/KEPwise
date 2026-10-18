// Как уходить с экрана, открытого поверх другого: форма («Добавить ремонт»,
// «Править карточку»), шторка из меню «⋯» (?edit=1, ?status=1, ?move=1), мастер.
//
// Стрелка «назад» оболочки идёт по истории вкладки (`useGoBack`). Она верна ровно
// настолько, насколько верна история, а историю портят выходы из форм:
//   • сохранение с `router.push(карточка)` оставляет под карточкой заполненную
//     форму — «назад» с карточки открывает её снова (ремонт 17.10: «Добавить
//     ремонт» → «Сохранить» → «назад» — снова форма);
//   • закрытие шторки, открытой переходом, через `router.replace(экран)` кладёт в
//     историю два одинаковых экрана подряд — первое «назад» как будто не работает.
// Правило (17.10, владелец: «стрелку назад так и не поправили»):
//   • закрыть экран — шаг назад по истории, к тому, что было под ним (`back`);
//   • сохранение открывает новый экран (созданная запись) — замена адреса (`to`):
//     форма уходит из истории, «назад» с записи ведёт туда, откуда открыли форму;
//   • сохранение возвращает на прежний экран с отметкой в адресе (?held=1) —
//     шаг назад и замена адреса того экрана (`backTo`).
// Истории нет (форму открыли ссылкой из письма, QR, push) — замена адреса на
// запасной экран. Чистые функции здесь, хук — `src/components/layout/use-leave.ts`.
// Записи истории берутся из Navigation API, а где его нет (WebKit до iOS 26.2) — из
// книги истории, которую ведём сами: `src/lib/layout/history-ledger.ts`.

/** Что известно об истории вкладки. Navigation API или книга истории знают точно, без них — длина. */
export interface HistoryProbe {
  /** `history.length`. */
  length: number;
  /** `navigation.canGoBack`, если браузер его знает. */
  canGoBack?: boolean;
  /** Адрес записи под текущей (`navigation.entries()[i - 1].url`), если известен. */
  previousUrl?: string | null;
  /** `location.origin`. */
  origin: string;
}

/** Экраны входа: шаг назад на них — это выход из приложения на /login, а не возврат. */
const AUTH_PATH = /^\/(login|auth|logout|offline)(\/|$)/;

/**
 * Есть ли куда вернуться шагом назад, не уходя из приложения. Запись под текущей
 * известна — она должна быть нашей страницей и не экраном входа (вход по ссылке из
 * письма: /login → карточка; «назад» с карточки иначе вёл на /login, а тот — снова в
 * приложение). Неизвестна — верим `canGoBack`, затем длине истории (новая вкладка из
 * письма или push — одна запись).
 */
export function canStepBack(p: HistoryProbe): boolean {
  if (p.previousUrl !== undefined) {
    if (p.previousUrl === null) return false;
    let prev: URL;
    try {
      prev = new URL(p.previousUrl, p.origin);
    } catch {
      return false;
    }
    return prev.origin === p.origin && !AUTH_PATH.test(prev.pathname);
  }
  if (typeof p.canGoBack === "boolean") return p.canGoBack;
  return p.length > 1;
}

/** Как закрыть экран: шагом назад или (истории нет) заменой адреса на запасной. */
export function closeMove(canBack: boolean): "back" | "replace" {
  return canBack ? "back" : "replace";
}

/**
 * На сколько шагов назад лежит ближайшая запись с адресом `targetPath` (1 или 2).
 * `null` — история известна, такой записи рядом нет (форму открыли из другого места);
 * `undefined` — браузер не показывает записи (нет Navigation API), решать по-старому.
 * Нужна, когда под формой может лежать карточка, которой уже нет (удалили), или
 * экран, который надо вернуть с отметкой в адресе (?held=1), — но только если он там.
 */
export function stepsBackTo(
  entries: readonly (string | null)[] | undefined,
  index: number | undefined,
  origin: string,
  targetPath: string,
  maxSteps = 2,
): number | null | undefined {
  if (!entries || typeof index !== "number") return undefined;
  for (let d = 1; d <= maxSteps && index - d >= 0; d++) {
    const url = entries[index - d];
    if (!url) return null;
    let u: URL;
    try {
      u = new URL(url, origin);
    } catch {
      return null;
    }
    if (u.origin !== origin || AUTH_PATH.test(u.pathname)) return null;
    if (u.pathname === targetPath) return d;
  }
  return null;
}
