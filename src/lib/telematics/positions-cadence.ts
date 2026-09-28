// Частота обновления точек KEPgeo (решения владельца 26.09 и 28.09).
//
// Пока хоть один человек фирмы держит KEPgeo открытым — точки подтягиваются
// раз в 30 секунд; никого — раз в 5 минут. Крон Vercel не бывает чаще раза в
// минуту, поэтому 30 с собраны из двух проходов одного вызова: первый — в
// начале минуты, второй — через 30 с, только по фирмам со зрителем.
//
// «Зритель» — строка `presence` моложе `VIEWER_WINDOW_MS` с путём `/kepgeo…`.
// Её освежает сам экран KEPgeo опросом `GET /api/kepgeo/live` раз в
// `SCREEN_POLL_MS`, пока вкладка видима. Общий пинг активности (раз в 10 минут)
// для этого слишком редок: по нему фирма ещё 10 минут считалась бы «в KEPgeo».
//
// Зритель — только тот, кто что-то делает (решение владельца 28.09: «10 минут
// без действий → медленно»). Экран считает ввод человека (касание, клик,
// клавиша, колесо — не прокрутку) и шлёт `active=1`, лишь пока последний ввод
// моложе окна «чистого онлайна» (`presenceIsActive`, 10 минут). Без ввода
// маршрут `presence` не трогает: фирма уходит на шаг 5 минут, а забытая на ночь
// вкладка KEPgeo не держит человека «сейчас онлайн» в /platform/stats. Первый
// же ввод возвращает шаг 30 с — экран опрашивает сразу, не дожидаясь таймера.
//
// Всё здесь — чистые правила, проверяются тестом, а не ожиданием крона.
import { presenceIsActive } from "@/lib/activity/idle";
//
// Свежесть на карте не может быть лучше, чем шлёт трекер: FMC150 в движении
// пишет точку раз в минуту и отправляет пачкой (см. Telematic
// docs/fmc150-config.md). 30 с здесь — задержка «KEPgeo → KEPwise», а не
// частота точек.

/** Пока кто-то фирмы в KEPgeo — синк не реже этого. */
export const LIVE_SYNC_MS = 30_000;
/** Никого в KEPgeo — синк раз в 5 минут. */
export const IDLE_SYNC_MS = 5 * 60_000;
/** Экран спрашивает свежесть (и отмечает зрителя) с этим шагом. */
export const SCREEN_POLL_MS = 30_000;
/**
 * Экран без ввода опрашивает реже: точки при таком шаге фирмы приходят раз в 5
 * минут, и минута задержки перерисовки на экране, на который никто не смотрит,
 * незаметна, а сервер отвечает вдвое реже (каждый опрос — сессия, флаг фирмы и
 * чтение статуса). Совсем не опрашивать нельзя: утром карта должна быть свежей
 * и без клика.
 */
export const IDLE_SCREEN_POLL_MS = 60_000;
/** Зритель жив, если отметка моложе: два пропущенных опроса экрана плюс запас. */
export const VIEWER_WINDOW_MS = 75_000;
/** Второй проход вызова крона — через столько от его начала. */
export const SECOND_PASS_AT_MS = 30_000;
/**
 * Допуск к «пора»: крон приходит с дрожью в секунды, и строгое «прошло 5
 * минут» съезжало бы в 6. Для 5 минут — полминуты (половина шага крона), для
 * 30 с — 5 с (кнопка «Обновить» 10 с назад второй проход не повторяет).
 */
export const IDLE_SLACK_MS = 30_000;
export const LIVE_SLACK_MS = 5_000;

/** Последняя попытка синка фирмы: успех или ошибка — что позже. */
export function lastAttempt(syncedAt: string | null | undefined, errorAt: string | null | undefined): number | null {
  const a = syncedAt ? Date.parse(syncedAt) : Number.NaN;
  const b = errorAt ? Date.parse(errorAt) : Number.NaN;
  const known = [a, b].filter((n) => Number.isFinite(n));
  return known.length ? Math.max(...known) : null;
}

/** Пора ли синкать фирму при этом шаге. Ни одной попытки — пора. */
export function isDue(last: number | null, intervalMs: number, now: number): boolean {
  if (last === null) return true;
  const slack = intervalMs === IDLE_SYNC_MS ? IDLE_SLACK_MS : LIVE_SLACK_MS;
  return now - last >= intervalMs - slack;
}

export interface SweepCandidate {
  organizationId: string;
  syncedAt: string | null;
  errorAt: string | null;
}

/**
 * Кого синкать в этом проходе: фирмы со зрителем — по шагу 30 с, остальные —
 * по шагу 5 минут. `targets` — уже отобранные (флаг платформы, не read_only).
 */
export function dueTargets(
  candidates: readonly SweepCandidate[],
  viewers: ReadonlySet<string>,
  now: number,
): { due: string[]; live: string[] } {
  const due: string[] = [];
  const live: string[] = [];
  for (const c of candidates) {
    const watched = viewers.has(c.organizationId);
    if (watched) live.push(c.organizationId);
    if (isDue(lastAttempt(c.syncedAt, c.errorAt), watched ? LIVE_SYNC_MS : IDLE_SYNC_MS, now)) due.push(c.organizationId);
  }
  return { due, live };
}

/** Сколько ждать второго прохода от начала вызова. */
export function secondPassWait(elapsedMs: number): number {
  return Math.max(0, SECOND_PASS_AT_MS - elapsedMs);
}

/** Граница «зритель жив» для запроса к `presence`. */
export function viewerSince(now: number): string {
  return new Date(now - VIEWER_WINDOW_MS).toISOString();
}

/** Путь экрана KEPgeo в `presence.path` (шаблон пути, как пишет трекер активности). */
export const KEPGEO_PRESENCE_PATH = "/kepgeo";

/**
 * Жёлтая «данные не обновлялись с …»: шаг без зрителя плюс запас. Человек,
 * открывший KEPgeo после паузы, застаёт точки до 5 минут давности — это
 * норма, а не сбой; при зрителе следующий синк придёт за полминуты.
 */
export const STALE_AFTER_MS = IDLE_SYNC_MS + 2 * 60_000;

/** Отпечаток свежести: меняется, когда крон что-то записал (успех или ошибку). */
export function freshnessStamp(s: { syncedAt: string | null; errorAt: string | null; status: string }): string {
  return `${s.syncedAt ?? ""}|${s.errorAt ?? ""}|${s.status}`;
}

/**
 * Что делать экрану KEPgeo на тике таймера (каждые `SCREEN_POLL_MS`): активен
 * ли человек (ввод моложе 10 минут — тогда он зритель) и пора ли спрашивать.
 * Активный — каждый тик; без ввода — не чаще `IDLE_SCREEN_POLL_MS` (допуск 5 с
 * на дрожь таймера). `lastInputAt` 0 — ввода не было: не зритель.
 */
export function screenPollPlan(lastInputAt: number, lastPollAt: number, now: number): { poll: boolean; active: boolean } {
  const active = presenceIsActive(lastInputAt, now);
  if (active || lastPollAt <= 0) return { poll: true, active };
  return { poll: now - lastPollAt >= IDLE_SCREEN_POLL_MS - LIVE_SLACK_MS, active };
}

/**
 * Считать ли опрос `/api/kepgeo/live` отметкой зрителя: только явное
 * `active=1`. Нет параметра (вкладка со старым кодом до перезагрузки) — не
 * зритель: лучше минута медленного шага, чем ночной «онлайн».
 */
export function liveRequestIsActive(params: URLSearchParams): boolean {
  return params.get("active") === "1";
}
