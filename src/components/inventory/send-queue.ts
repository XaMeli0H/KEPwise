// Очередь неотправленных отметок экрана счёта (спек 6.3, п. 2).
//
// Считают в подвале и на складе — связь рвётся. Отметка показывается у
// человека сразу, а на сервер уходит отсюда: по порядку, по одной. Сбой
// оставляет её (и все следующие — поздняя отметка строки не должна обогнать
// раннюю) до повтора; плашка «N не отправлено» и предупреждение при уходе со
// страницы берут число отсюда же.
//
// Неотправленное лежит в sessionStorage под `inv-queue:<countId>`: случайная
// перезагрузка вкладки его не теряет. Хранилище может бросать (приватное окно,
// запрет сайта) — тогда очередь живёт в памяти, всё в try/catch. Повтор с тем
// же `entryId` база не дублирует (`duplicate: true`), и очередь не держит две
// копии одной отметки.
//
// Отказ сервера по существу (пересчёт закрыт, нет права) — не «нет связи»:
// повторять его бессмысленно. Это решает `send` вызывающего (`makeSender`
// ниже): обрыв связи он бросает, а любой другой исход показывает причиной и
// завершает без ошибки — запись уходит из очереди и не держит следующие.
import type { RecordEntryInput } from "@/lib/actions/inventory-counts";

export type PendingEntry = RecordEntryInput;

export interface SendQueue {
  /** Поставить отметку в очередь; тот же `entryId` второй раз не встаёт. */
  enqueue(e: PendingEntry): void;
  /** Неотправленные, по порядку постановки (копия). */
  pending(): PendingEntry[];
  /** То же без копии: ссылка меняется только при изменении — для useSyncExternalStore. */
  snapshot(): readonly PendingEntry[];
  /** Отправить всё по порядку; на первом сбое остановиться. Параллельный вызов ждёт текущий. */
  flush(): Promise<void>;
  /** Подписка на изменения списка; возвращает отписку. */
  subscribe(listener: () => void): () => void;
}

export function queueStorageKey(countId: string): string {
  return `inv-queue:${countId}`;
}

function defaultStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function isEntry(v: unknown): v is PendingEntry {
  if (!v || typeof v !== "object") return false;
  const e = v as Record<string, unknown>;
  return (
    typeof e.countId === "string" &&
    typeof e.entryId === "string" &&
    typeof e.lineId === "string" &&
    typeof e.qty === "number" &&
    typeof e.isRecount === "boolean"
  );
}

function restore(storage: Storage | null, countId: string | undefined): PendingEntry[] {
  if (!storage || !countId) return [];
  try {
    const raw = storage.getItem(queueStorageKey(countId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    return parsed.filter((e): e is PendingEntry => {
      if (!isEntry(e) || e.countId !== countId || seen.has(e.entryId)) return false;
      seen.add(e.entryId);
      return true;
    });
  } catch {
    return [];
  }
}

export function createSendQueue(
  send: (e: PendingEntry) => Promise<void>,
  storage: Storage | null = defaultStorage(),
  /** Пересчёт экрана: из его ключа очередь поднимает неотправленное прошлой загрузки. */
  countId?: string,
): SendQueue {
  let items: PendingEntry[] = restore(storage, countId);
  let running: Promise<void> | null = null;
  const listeners = new Set<() => void>();

  const persist = () => {
    if (!storage) return;
    const ids = new Set<string>(countId ? [countId] : []);
    for (const e of items) ids.add(e.countId);
    for (const id of ids) {
      const mine = items.filter((e) => e.countId === id);
      try {
        if (mine.length) storage.setItem(queueStorageKey(id), JSON.stringify(mine));
        else storage.removeItem(queueStorageKey(id));
      } catch {
        // Хранилище недоступно — очередь всё равно в памяти, до закрытия вкладки.
      }
    }
  };

  const changed = () => {
    persist();
    for (const l of listeners) {
      try {
        l();
      } catch (err) {
        console.error("[inventory queue] listener", err);
      }
    }
  };

  const drain = async () => {
    while (items.length > 0) {
      const head = items[0];
      try {
        await send(head);
      } catch {
        return; // нет связи — ждём повтора, порядок не ломаем
      }
      items = items.filter((e) => e.entryId !== head.entryId);
      changed();
    }
  };

  return {
    enqueue(e) {
      if (items.some((x) => x.entryId === e.entryId)) return;
      items = [...items, e];
      changed();
    },
    pending() {
      return items.slice();
    },
    snapshot() {
      return items;
    },
    flush() {
      if (!running) {
        running = drain().finally(() => {
          running = null;
        });
      }
      return running;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * Обрыв связи — единственное, что стоит повторять. Узнаём его положительно:
 * TypeError от fetch, тексты браузеров про сеть, браузер без сети. Всё прочее
 * (код отказа, хэш `digest`, которым прод-сборка заменяет текст неожиданной
 * ошибки сервера) — окончательный исход: повтор вернёт то же самое, а очередь,
 * которая останавливается на первом сбое, держала бы из-за одной отметки все
 * следующие, пока вкладку не закроют.
 */
export function isNetworkFailure(err: unknown, online: boolean): boolean {
  if (!online) return true;
  if (err instanceof TypeError) return true;
  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return /failed to fetch|fetch failed|networkerror|network request failed|load failed|network connection was lost/i.test(
    msg,
  );
}

/**
 * Отправитель для очереди: сеть — бросает (отметка ждёт повтора), отказ —
 * сообщает `onRejected` и завершается (отметка уходит из очереди).
 */
export function makeSender(
  record: (e: PendingEntry) => Promise<unknown>,
  hooks: {
    online: () => boolean;
    onSent: (e: PendingEntry) => void;
    onRejected: (e: PendingEntry, err: unknown) => void;
  },
): (e: PendingEntry) => Promise<void> {
  return async (e) => {
    try {
      await record(e);
    } catch (err) {
      if (isNetworkFailure(err, hooks.online())) throw err;
      hooks.onRejected(e, err);
      return;
    }
    hooks.onSent(e);
  };
}
