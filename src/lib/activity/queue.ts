// src/lib/activity/queue.ts — очередь событий трекера: копится между отправками
// (пачка раз в 10 с и при уходе со страницы), ограничена 50 событиями — столько
// принимает /api/track за запрос; лишнее отбрасывается молча.

import type { ActivityDevice } from "./names";

export type ActivityKind = "view" | "click" | "action";

export interface ActivityEvent {
  kind: ActivityKind;
  name: string;
  path: string;
  device: ActivityDevice;
  meta?: Record<string, unknown>;
}

export const QUEUE_LIMIT = 50;

export interface ActivityQueue<T> {
  push(ev: T): void;
  /** Забирает всё накопленное (не больше лимита) и очищает очередь. */
  drain(): T[];
  readonly size: number;
}

export function createQueue<T = ActivityEvent>(limit = QUEUE_LIMIT): ActivityQueue<T> {
  const items: T[] = [];
  return {
    push(ev) {
      if (items.length < limit) items.push(ev);
    },
    drain() {
      return items.splice(0, items.length);
    },
    get size() {
      return items.length;
    },
  };
}
