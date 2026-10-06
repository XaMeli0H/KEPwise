// Очередь неотправленных отметок экрана счёта (спек 6.3, п. 2): отметка
// показывается сразу, уходит на сервер в фоне, при обрыве связи ждёт повтора и
// переживает перезагрузку вкладки (sessionStorage). Повтор с тем же entryId
// база не дублирует — очередь тоже не держит две копии одной отметки.
import { describe, expect, it, vi } from "vitest";
import { createSendQueue, isNetworkFailure, makeSender, queueStorageKey, type PendingEntry } from "./send-queue";

const COUNT = "11111111-1111-4111-8111-111111111111";

function entry(n: number, over: Partial<PendingEntry> = {}): PendingEntry {
  return {
    countId: COUNT,
    entryId: `00000000-0000-4000-8000-00000000000${n}`,
    lineId: `22222222-2222-4222-8222-22222222222${n}`,
    qty: 1,
    foundPlaceId: null,
    condition: null,
    note: "",
    isRecount: false,
    deviceAt: "2026-10-06T10:00:00.000Z",
    ...over,
  };
}

/** Память вместо sessionStorage — тот же интерфейс, что нужен очереди. */
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

describe("createSendQueue", () => {
  it("падающая отправка оставляет запись в pending()", async () => {
    const send = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const q = createSendQueue(send, memoryStorage(), COUNT);
    q.enqueue(entry(1));
    await q.flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(q.pending().map((e) => e.entryId)).toEqual([entry(1).entryId]);
  });

  it("flush после восстановления отправляет ровно один раз", async () => {
    let online = false;
    const send = vi.fn(async () => {
      if (!online) throw new TypeError("Failed to fetch");
    });
    const q = createSendQueue(send, memoryStorage(), COUNT);
    q.enqueue(entry(1));
    await q.flush();
    expect(q.pending()).toHaveLength(1);

    online = true;
    send.mockClear();
    // Два повтора подряд (кнопка «Повторить» и событие online) — одна отправка.
    await Promise.all([q.flush(), q.flush()]);
    await q.flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(entry(1));
    expect(q.pending()).toEqual([]);
  });

  it("два enqueue одного entryId → одна запись", async () => {
    const send = vi.fn().mockRejectedValue(new TypeError("offline"));
    const q = createSendQueue(send, memoryStorage(), COUNT);
    q.enqueue(entry(1));
    q.enqueue(entry(1, { qty: 0 }));
    expect(q.pending()).toHaveLength(1);
    // Первая версия остаётся: тот же id — та же отметка, повтор её не меняет.
    expect(q.pending()[0].qty).toBe(1);
  });

  it("отправляет по порядку и останавливается на первом сбое", async () => {
    const sent: string[] = [];
    const send = vi.fn(async (e: PendingEntry) => {
      if (e.entryId === entry(2).entryId) throw new TypeError("offline");
      sent.push(e.entryId);
    });
    const q = createSendQueue(send, memoryStorage(), COUNT);
    q.enqueue(entry(1));
    q.enqueue(entry(2));
    q.enqueue(entry(3));
    await q.flush();
    // Третья не обгоняет вторую: поздняя отметка той же строки должна прийти последней.
    expect(sent).toEqual([entry(1).entryId]);
    expect(q.pending().map((e) => e.entryId)).toEqual([entry(2).entryId, entry(3).entryId]);
  });

  it("неотправленное лежит в sessionStorage под inv-queue:<countId> и переживает перезагрузку", async () => {
    const storage = memoryStorage();
    const failing = vi.fn().mockRejectedValue(new TypeError("offline"));
    const q1 = createSendQueue(failing, storage, COUNT);
    q1.enqueue(entry(1));
    q1.enqueue(entry(2));
    expect(queueStorageKey(COUNT)).toBe(`inv-queue:${COUNT}`);
    expect(JSON.parse(storage.getItem(`inv-queue:${COUNT}`)!)).toHaveLength(2);

    const ok = vi.fn().mockResolvedValue(undefined);
    const q2 = createSendQueue(ok, storage, COUNT);
    expect(q2.pending().map((e) => e.entryId)).toEqual([entry(1).entryId, entry(2).entryId]);
    await q2.flush();
    expect(ok).toHaveBeenCalledTimes(2);
    expect(storage.getItem(`inv-queue:${COUNT}`)).toBeNull();
  });

  it("сломанное или чужое содержимое хранилища не роняет очередь", () => {
    const storage = memoryStorage();
    storage.setItem(`inv-queue:${COUNT}`, "{not json");
    const q = createSendQueue(vi.fn(), storage, COUNT);
    expect(q.pending()).toEqual([]);

    storage.setItem(`inv-queue:${COUNT}`, JSON.stringify([{ foo: 1 }, entry(1)]));
    const q2 = createSendQueue(vi.fn(), storage, COUNT);
    expect(q2.pending().map((e) => e.entryId)).toEqual([entry(1).entryId]);
  });

  it("хранилище бросает (приватное окно) — очередь работает в памяти", async () => {
    const throwing = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
    } as unknown as Storage;
    const send = vi.fn().mockResolvedValue(undefined);
    const q = createSendQueue(send, throwing, COUNT);
    q.enqueue(entry(1));
    expect(q.pending()).toHaveLength(1);
    await q.flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(q.pending()).toEqual([]);
  });

  it("подписчики узнают о каждом изменении очереди", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const q = createSendQueue(send, memoryStorage(), COUNT);
    const seen: number[] = [];
    const off = q.subscribe(() => seen.push(q.pending().length));
    const before = q.snapshot();
    expect(q.snapshot()).toBe(before); // без изменений — та же ссылка
    q.enqueue(entry(1));
    expect(q.snapshot()).not.toBe(before);
    await q.flush();
    off();
    q.enqueue(entry(2));
    expect(seen).toEqual([1, 0]);
  });
});

describe("isNetworkFailure", () => {
  it("TypeError и тексты обрыва связи — сеть", () => {
    expect(isNetworkFailure(new TypeError("Failed to fetch"), true)).toBe(true);
    expect(isNetworkFailure(new Error("Load failed"), true)).toBe(true);
    expect(isNetworkFailure(new Error("NetworkError when attempting to fetch resource."), true)).toBe(true);
  });

  it("браузер без сети — сеть, что бы ни бросили", () => {
    expect(isNetworkFailure(new Error("x"), false)).toBe(true);
  });

  it("код действия или хэш digest прод-сборки — не сеть", () => {
    expect(isNetworkFailure(new Error("invErrCountNotOpen"), true)).toBe(false);
    const prod = Object.assign(new Error("An error occurred in the Server Components render. The specific message is omitted in production builds"), {
      digest: "1234567890",
    });
    expect(isNetworkFailure(prod, true)).toBe(false);
  });
});

describe("makeSender", () => {
  it("ошибка не сети не держит очередь: отметка уходит в отказы, следующие отправляются", async () => {
    const sent: string[] = [];
    const rejected: string[] = [];
    const record = vi.fn(async (e: PendingEntry) => {
      if (e.entryId === entry(2).entryId) {
        throw Object.assign(new Error("…omitted in production builds…"), { digest: "998877" });
      }
    });
    const q = createSendQueue(
      makeSender(record, {
        online: () => true,
        onSent: (e) => sent.push(e.entryId),
        onRejected: (e) => rejected.push(e.entryId),
      }),
      memoryStorage(),
      COUNT,
    );
    q.enqueue(entry(1));
    q.enqueue(entry(2));
    q.enqueue(entry(3));
    await q.flush();
    expect(sent).toEqual([entry(1).entryId, entry(3).entryId]);
    expect(rejected).toEqual([entry(2).entryId]);
    expect(q.pending()).toEqual([]);
  });

  it("обрыв связи оставляет отметку и всё после неё в очереди", async () => {
    const onRejected = vi.fn();
    const record = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const q = createSendQueue(
      makeSender(record, { online: () => true, onSent: vi.fn(), onRejected }),
      memoryStorage(),
      COUNT,
    );
    q.enqueue(entry(1));
    q.enqueue(entry(2));
    await q.flush();
    expect(onRejected).not.toHaveBeenCalled();
    expect(q.pending()).toHaveLength(2);
    expect(record).toHaveBeenCalledTimes(1);
  });
});
