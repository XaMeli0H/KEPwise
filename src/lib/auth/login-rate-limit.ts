// src/lib/auth/login-rate-limit.ts — лимит попыток входа на админском хосте.
//
// Спек 13.09: 10 попыток в минуту на IP, дальше 429 с текстом. Память
// функции: Fluid Compute держит инстанс между запросами, а между инстансами
// счётчик не общий — это замок от перебора, не учёт. Чистая логика отдельно,
// чтобы тест не зависел от времени.

const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 10;

interface Bucket {
  windowStart: number;
  count: number;
}

export function createLimiter(max = MAX_ATTEMPTS, windowMs = WINDOW_MS) {
  const buckets = new Map<string, Bucket>();
  return {
    /** true — попытка разрешена; false — лимит исчерпан в этом окне. */
    allow(key: string, now = Date.now()): boolean {
      const b = buckets.get(key);
      if (!b || now - b.windowStart >= windowMs) {
        buckets.set(key, { windowStart: now, count: 1 });
        return true;
      }
      b.count += 1;
      // Чтобы карта не росла без границ: старые ключи вычищаем по случаю.
      if (buckets.size > 5_000) {
        for (const [k, v] of buckets) if (now - v.windowStart >= windowMs) buckets.delete(k);
      }
      return b.count <= max;
    },
  };
}

const shared = createLimiter();

/** IP из заголовков Vercel/прокси; без него — общий ключ (лучше строгий общий лимит, чем никакого). */
export function clientKey(headers: { get(name: string): string | null }): string {
  const fwd = headers.get("x-forwarded-for");
  return (fwd ? fwd.split(",")[0].trim() : "") || headers.get("x-real-ip") || "unknown";
}

export function allowLoginAttempt(key: string): boolean {
  return shared.allow(key);
}
