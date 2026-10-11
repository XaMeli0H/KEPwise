// src/lib/activity/stuck-watch.ts — сторож зависшей загрузки (10.10). ЧИСТАЯ логика.
//
// Симптом от клиентов: логотип загрузки или серые полоски крутятся бесконечно,
// пока человек не тапнет соседний раздел, а иногда помогает только перезагрузка.
// Сервер и база тут ни при чём (замер 10.10: база p95 ≤ 193 мс, ноль сбоев за 30
// дней) — застревает браузер: ответ на переход оборвался (мобильная сеть, iOS
// усыпила приложение в фоне), и Next ждёт его без таймаута.
//
// Почему именно так лечим (сверено с исходником Next 16.3,
// client/components/app-router-instance.js):
// • `router.refresh()` перезапрашивает ВСЁ дерево мимо кэша, включая колонку
//   списка на ПК (она живёт в layout и переходами не перерисовывается). Если
//   очередь роутера свободна — этого хватает.
// • Но refresh встаёт в очередь ЗА незавершённым действием, а переход его
//   вытесняет (`pending.discarded = true`) — вот почему человеку помогал тап в
//   соседний раздел. Если первый шаг не помог, значит очередь заперта, и
//   надёжный выход один — перезагрузка страницы.
// • Перезагружаем, только когда висит ВЕСЬ экран (логотип загрузки раздела):
//   под зависшей колонкой или блоком может быть форма с набранным текстом —
//   там только мягкий повтор, без потери ввода.

/** Сколько видимого ожидания считаем зависанием. */
export const STUCK_AFTER_MS = 8_000;
/** Перезагрузку одного и того же адреса не повторяем чаще — защита от петли. */
export const RELOAD_COOLDOWN_MS = 60_000;

/** `page` — экран загрузки раздела целиком, `part` — колонка, блок, доска. */
export type LoadingKind = "page" | "part";

export type StuckStep = "refresh" | "reload";

export interface StuckState {
  /** Видимое время ожидания на текущей ступени, мс. */
  waited: number;
  /** Сколько ступеней уже сделано: 0 — ничего, 1 — повтор, 2 — всё, ждём. */
  step: 0 | 1 | 2;
  /** Пока шло ожидание, приложение уходило в фон. */
  wasHidden: boolean;
  /** Всё ожидание целиком (для учёта), мс. */
  total: number;
}

export const IDLE: StuckState = { waited: 0, step: 0, wasHidden: false, total: 0 };

export interface StuckInput {
  /** Что сейчас на экране ждёт данных; null — ничего. */
  loading: LoadingKind | null;
  visible: boolean;
  /** Прошло с прошлого тика, мс. */
  dt: number;
  /** Перезагрузка этого адреса разрешена (не было её последнюю минуту). */
  reloadAllowed: boolean;
  /** Вернулись из фона или в сеть — ждать восемь секунд незачем. */
  resumed: boolean;
}

export type StuckOutput =
  | { do: null }
  | { do: StuckStep; resume: boolean }
  /** Загрузка закончилась после нашей ступени — запишем, что помогло. */
  | { do: "recovered"; by: StuckStep };

export interface StuckTick {
  state: StuckState;
  out: StuckOutput;
}

/**
 * Один тик сторожа. `lastStep` — последняя сделанная ступень (её держит
 * вызывающий: нужна, чтобы сказать «вылечил повтор» или «вылечила перезагрузка»).
 */
export function stuckTick(s: StuckState, input: StuckInput, lastStep: StuckStep | null): StuckTick {
  if (!input.loading) {
    // Экран готов. Если мы что-то делали — это и есть «помогло».
    if (s.step > 0 && lastStep) return { state: IDLE, out: { do: "recovered", by: lastStep } };
    return { state: IDLE, out: { do: null } };
  }
  if (!input.visible) {
    // В фоне время не считаем: iOS морозит таймеры, и минута в кармане — не зависание.
    return { state: { ...s, wasHidden: true }, out: { do: null } };
  }
  const total = s.total + input.dt;
  // Возврат из фона или в сеть посреди загрузки: оборванный запрос сам не оживёт.
  if (input.resumed && s.step === 0) {
    return { state: { waited: 0, step: 1, wasHidden: true, total }, out: { do: "refresh", resume: true } };
  }
  const waited = s.waited + input.dt;
  if (waited < STUCK_AFTER_MS || s.step === 2) return { state: { ...s, waited, total }, out: { do: null } };
  if (s.step === 0) {
    return { state: { ...s, waited: 0, step: 1, total }, out: { do: "refresh", resume: false } };
  }
  // Повтор не помог — очередь роутера заперта. Весь экран — перезагрузка;
  // кусок экрана — ещё один мягкий повтор и тишина (ввод в форме дороже).
  if (input.loading === "page" && input.reloadAllowed) {
    return { state: { ...s, waited: 0, step: 2, total }, out: { do: "reload", resume: false } };
  }
  return { state: { ...s, waited: 0, step: 2, total }, out: { do: "refresh", resume: false } };
}

/** Перезагрузка адреса разрешена: прошлой не было или она старше минуты. */
export function reloadAllowed(lastReload: { path: string; at: number } | null, path: string, now: number): boolean {
  if (!lastReload || lastReload.path !== path) return true;
  return now - lastReload.at >= RELOAD_COOLDOWN_MS;
}

/** Атрибут, которым помечены все экраны ожидания: значение — LoadingKind. */
export const LOADING_ATTR = "data-kw-loading";

/** Самое тяжёлое ожидание на экране: весь раздел важнее куска. */
export function loadingKindOf(values: readonly (string | null)[]): LoadingKind | null {
  if (values.includes("page")) return "page";
  return values.length ? "part" : null;
}
