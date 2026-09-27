// Бюджет времени ночного синка телематики (ночной аудит 27.09, INFRA M3).
//
// Роут крона живёт не дольше maxDuration = 300 с. Телематика идёт последней и
// проверяет бюджет перед каждой фирмой и каждой машиной: провайдер, который
// отвечает медленно, больше не может съесть время и оставить без записи прогон.

/** Сколько всего можно отдать роуту до того, как Vercel его убьёт (300 с минус запас). */
export const TELEMATICS_SWEEP_BUDGET_MS = 240_000;
/** Один HTTP-запрос к Reveal/Geotab: дольше ждать нельзя, иначе бюджет не спасёт. */
export const TELEMATICS_FETCH_TIMEOUT_MS = 15_000;

export interface Deadline {
  /** Время вышло — новую фирму или машину не начинаем. */
  expired(): boolean;
  remainingMs(): number;
}

/** Срок в абсолютном времени (мс эпохи). */
export function deadlineAt(at: number, now: () => number = Date.now): Deadline {
  return {
    expired: () => now() >= at,
    remainingMs: () => Math.max(0, at - now()),
  };
}

/** Срок через `ms` от текущего момента. */
export function deadlineIn(ms: number, now: () => number = Date.now): Deadline {
  return deadlineAt(now() + ms, now);
}
