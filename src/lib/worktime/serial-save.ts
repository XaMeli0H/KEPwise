// src/lib/worktime/serial-save.ts — записи по одной, последнее поданное не теряется.
//
// Ячейка «Брутто»: пока первая запись идёт, человек вернулся в ячейку и набрал другое.
// Раньше вторую подачу молча отбрасывали (запись занята) — набранное оставалось в поле
// без ошибки и без сохранения. Здесь подача во время записи ставится в очередь и
// сохраняется сразу после текущей; из нескольких поданных за это время — последняя.
// Неудачная запись очередь сбрасывает: ошибка видна в ячейке, человек подаст снова.

/** `save` возвращает true, если записано; false — отказ (ошибку показывает сам вызывающий). */
export function createSerialSave<T>(save: (value: T) => Promise<boolean>): (value: T) => Promise<void> {
  let running = false;
  let queued: { value: T } | null = null;

  return async function submit(value: T): Promise<void> {
    if (running) {
      queued = { value };
      return;
    }
    running = true;
    try {
      let next: { value: T } | null = { value };
      while (next) {
        queued = null;
        const ok = await save(next.value);
        next = ok ? queued : null;
      }
    } finally {
      queued = null;
      running = false;
    }
  };
}
