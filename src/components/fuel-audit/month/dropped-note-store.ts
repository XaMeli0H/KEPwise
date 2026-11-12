// Память о примечании, которое не сохранилось (коллега закрыл месяц или собрал итог раньше).
//
// Хранится в модуле, а не в состоянии формы: ответ «уже закрыто» сбрасывает кеш раздела
// (`revalidatePath` в действии), страница приходит уже с закрытым месяцем — и форма с
// кнопкой «Закрыть месяц» размонтируется вместе со своим состоянием. Сообщение и набранный
// текст пропадали в ту же секунду (браузерная проверка 12.11). Плашка `DroppedNoteNotice`
// стоит на странице всегда и читает отсюда.
//
// Живёт до «Понятно» или до перезагрузки вкладки: это подсказка человеку, не данные.

export type DroppedNote = {
  /** Месяц `YYYY-MM`: плашка показывается только на его странице. */
  month: string;
  /** Что человек делал: закрывал месяц или собирал итог — от этого зависит текст. */
  mode: "close" | "collect";
  /** Набранный текст — чтобы его можно было скопировать. */
  text: string;
};

let current: DroppedNote | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

export function rememberDroppedNote(note: DroppedNote): void {
  current = note;
  emit();
}

export function forgetDroppedNote(): void {
  if (current === null) return;
  current = null;
  emit();
}

export function subscribeDroppedNote(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function droppedNoteSnapshot(): DroppedNote | null {
  return current;
}
